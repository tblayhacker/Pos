import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import type { ZodType } from "zod";
import {
  accountResponseHeaders,
  AccountError,
  assertExpectedPrincipal,
  assertSafeMutation,
  isNativeClient,
  requestBrowser,
} from "./security";
import { accountSchemas } from "./validation";
import { mailConfigured } from "./mailer";
import { requireRoles } from "./policy";
import {
  clearSessionCookie,
  readLocalSession,
  requireLocalSession,
  setSessionCookie,
} from "./sessions";
import { consumeThrottle } from "./store";
import * as service from "./service";

function parse<T>(schema: ZodType<T>, req: Request): T {
  const result = schema.safeParse(req.body);
  if (!result.success)
    throw new AccountError(
      400,
      result.error.issues[0]?.message || "بيانات الطلب غير صالحة"
    );
  return result.data;
}
function endpoint(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };
}
async function authenticatedLocal(
  req: Request,
  options: Parameters<typeof requireLocalSession>[1] = {}
) {
  const session = requireLocalSession(await readLocalSession(req), options);
  assertExpectedPrincipal(req, session.user.id);
  return session;
}
async function throttle(
  req: Request,
  res: Response,
  action: string,
  identifier: string,
  identifierLimit: number,
  browserLimit: number
) {
  return consumeThrottle(action, [
    { scope: "identifier", value: identifier, limit: identifierLimit },
    { scope: "browser", value: requestBrowser(req, res), limit: browserLimit },
  ]);
}
export function createAccountRouter() {
  const router = express.Router();
  router.use(accountResponseHeaders);
  // This router MUST mount before the legacy 50mb JSON parser.
  router.use(
    express.json({ limit: "8kb", strict: true, type: "application/json" })
  );
  router.use((req, _res, next) => {
    try {
      if (Object.keys(req.query).length)
        throw new AccountError(400, "معاملات عنوان URL غير مدعومة");
      if (
        req.method !== "GET" &&
        req.method !== "HEAD" &&
        req.method !== "OPTIONS"
      )
        assertSafeMutation(req);
      next();
    } catch (error) {
      next(error);
    }
  });
  router.get(
    "/status",
    endpoint(async (req, res) => {
      requestBrowser(req, res);
      const local = await readLocalSession(req);
      const canBootstrapOwner = local
        ? false
        : Boolean(await service.eligibleBootstrapIdentity(req));
      res.json({
        user: local?.user ?? null,
        locked: local?.locked ?? false,
        hasSession: Boolean(local),
        canBootstrapOwner,
        mailConfigured: mailConfigured(),
        pinLength: 4,
        idleMinutes: 5,
      });
    })
  );
  router.post(
    "/login",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.login, req);
      const identifier = await service.canonicalLoginIdentifier(input.username);
      const receipts = await throttle(req, res, "login", identifier, 10, 60);
      const result = await service.loginAccount(
        input.username,
        input.password,
        receipts?.find(receipt => receipt.scope === "identifier")
      );
      setSessionCookie(res, result.token);
      const returnToken =
        isNativeClient(req) && req.get("X-ATPOS-Return-Token") === "1";
      res.json({
        user: result.user,
        locked: false,
        ...(returnToken ? { token: result.token } : {}),
      });
    })
  );
  router.post(
    "/register",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.register, req);
      await consumeThrottle("register", [
        { scope: "username", value: input.username, limit: 3 },
        { scope: "email", value: input.email, limit: 3 },
        { scope: "browser", value: requestBrowser(req, res), limit: 10 },
      ]);
      res.json(await service.registerAccount(input));
    })
  );
  router.post(
    "/bootstrap",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.bootstrap, req);
      await throttle(req, res, "bootstrap", "owner", 5, 10);
      const legacy = await service.eligibleBootstrapIdentity(req);
      if (!legacy)
        throw new AccountError(
          403,
          "تتطلب التهيئة هوية المالك السابقة الموثقة وغير المهيأة محلياً"
        );
      const result = await service.bootstrapOwner(
        legacy,
        input.password,
        input.pin
      );
      setSessionCookie(res, result.token);
      res.json({ user: result.user });
    })
  );
  router.post(
    "/logout",
    endpoint(async (req, res) => {
      parse(accountSchemas.empty, req);
      const session = await readLocalSession(req);
      if (session) assertExpectedPrincipal(req, session.user.id);
      await service.logoutSession(session);
      clearSessionCookie(res);
      res.json({ success: true });
    })
  );
  router.post(
    "/recovery",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.recovery, req);
      await throttle(req, res, "recovery", input.email, 3, 20);
      res.json(await service.requestRecovery(input.email, input.purpose));
    })
  );
  router.post(
    "/reset",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.reset, req);
      await throttle(req, res, "recovery-confirm", input.email, 10, 40);
      res.json(
        await service.completeRecovery(
          input.email,
          input.code,
          "password",
          input.password
        )
      );
    })
  );
  router.post(
    "/recover-username",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.recoverUsername, req);
      await throttle(req, res, "recovery-confirm", input.email, 10, 40);
      res.json(
        await service.completeRecovery(input.email, input.code, "username")
      );
    })
  );
  router.post(
    "/verify-email/request",
    endpoint(async (req, res) => {
      parse(accountSchemas.empty, req);
      const local = await authenticatedLocal(req, {
        allowPending: true,
      });
      await throttle(req, res, "verify-email", String(local.user.id), 3, 20);
      res.json(await service.requestEmailVerification(local));
    })
  );
  router.post(
    "/verify-email/confirm",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.confirmEmail, req);
      const local = await authenticatedLocal(req, {
        allowPending: true,
      });
      await throttle(
        req,
        res,
        "verify-email-confirm",
        String(local.user.id),
        10,
        40
      );
      res.json(await service.confirmEmail(local, input.code));
    })
  );
  router.post(
    "/lock",
    endpoint(async (req, res) => {
      parse(accountSchemas.empty, req);
      const local = await authenticatedLocal(req, {
        allowLocked: true,
        allowPending: true,
      });
      res.json(await service.lockSession(local));
    })
  );
  router.post(
    "/activity",
    endpoint(async (req, res) => {
      parse(accountSchemas.empty, req);
      const local = await authenticatedLocal(req, {
        allowPending: true,
      });
      res.json(await service.touchActivity(local));
    })
  );
  router.post(
    "/unlock",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.unlock, req);
      const local = await authenticatedLocal(req, {
        allowLocked: true,
        allowPending: true,
      });
      await throttle(req, res, "unlock", String(local.session.id), 20, 100);
      const result = await service.unlockSession(local, input.pin);
      if (result.reauthRequired) clearSessionCookie(res);
      res.json(result);
    })
  );
  router.post(
    "/pin",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.pin, req);
      const local = await authenticatedLocal(req, {
        allowPending: true,
      });
      await throttle(
        req,
        res,
        "credential-check",
        String(local.user.id),
        10,
        40
      );
      res.json(await service.setPin(local, input.password, input.pin));
    })
  );
  router.post(
    "/password",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.password, req);
      const local = await authenticatedLocal(req, {
        allowPending: true,
      });
      await throttle(
        req,
        res,
        "credential-check",
        String(local.user.id),
        10,
        40
      );
      const result = await service.changePassword(
        local,
        input.currentPassword,
        input.newPassword
      );
      setSessionCookie(res, result.token);
      // Opaque tokens are returned ONLY by explicitly opted-in native login.
      res.json({ success: true, user: result.user });
    })
  );
  router.get(
    "/team",
    endpoint(async (req, res) => {
      const local = await authenticatedLocal(req);
      const actor = requireRoles(local.user, ["owner", "general_manager"]);
      if (!actor.hasPin) throw new AccountError(403, "أكمل إعداد PIN أولاً");
      res.json(await service.listTeam(actor));
    })
  );
  router.post(
    "/team/approve",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.approve, req);
      const local = await authenticatedLocal(req);
      requireRoles(local.user, ["owner", "general_manager"]);
      res.json(
        await service.manageTeam(
          local,
          input.userId,
          "approve",
          input.role,
          input.branchId
        )
      );
    })
  );
  router.post(
    "/team/suspend",
    endpoint(async (req, res) => {
      const input = parse(accountSchemas.suspend, req);
      const local = await authenticatedLocal(req);
      requireRoles(local.user, ["owner", "general_manager"]);
      res.json(await service.manageTeam(local, input.userId, "suspend"));
    })
  );
  router.use((_req, res) => {
    res.status(404).json({ error: "مسار الحساب غير موجود" });
  });
  router.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (error instanceof AccountError) {
        if (error.status === 429 && error.retryAfterSeconds)
          res.set("Retry-After", String(error.retryAfterSeconds));
        res
          .status(error.status)
          .json({
            error: error.message,
            ...(error.status === 429 && error.retryAfterSeconds
              ? { retryAfterSeconds: error.retryAfterSeconds }
              : {}),
          });
        return;
      }
      const type = (error as { type?: string })?.type;
      if (type === "entity.too.large") {
        res.status(413).json({ error: "حجم الطلب أكبر من المسموح" });
        return;
      }
      if (type === "entity.parse.failed") {
        res.status(400).json({ error: "صيغة JSON غير صالحة" });
        return;
      }
      // Never serialize database/provider exceptions or raw request content.
      res.status(503).json({
        error:
          "خدمة الحسابات غير متاحة؛ تحقق من إعداد قاعدة البيانات وترحيل الحسابات أو حاول لاحقاً",
      });
    }
  );
  return router;
}
