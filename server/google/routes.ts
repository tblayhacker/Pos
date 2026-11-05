import express, { type Request, type Response } from "express";
import { parse as parseCookies } from "cookie";
import { z } from "zod";
import {
  accountResponseHeaders,
  AccountError,
  assertSafeMutation,
} from "../account/security";
import { consumeThrottle } from "../account/store";
import { sha256 } from "../account/crypto";
import { setSessionCookie } from "../account/sessions";
import {
  consumeGoogleFlow,
  createGoogleFlow,
  loginExistingGoogleAccount,
} from "./store";
import {
  DEFAULT_GOOGLE_REDIRECT,
  GOOGLE_FLOW_MS,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  googleConfig,
  randomFlowSecret,
} from "./provider";

const FLOW_COOKIE = "__Host-atpos_google_flow";
const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
};
function browserToken(req: Request): string | null {
  try {
    const token = parseCookies(req.headers.cookie || "")[FLOW_COOKIE];
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}
const callbackSchema = z
  .object({
    state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code: z.string().min(1).max(4096).optional(),
    error: z.string().max(200).optional(),
    scope: z.string().max(2000).optional(),
    authuser: z.string().max(20).optional(),
    prompt: z.string().max(100).optional(),
  })
  .strict();
export function createGoogleRouter() {
  const router = express.Router();
  router.use(accountResponseHeaders);
  router.get("/status", (_req, res) => {
    const config = googleConfig();
    res.json({
      configured: Boolean(config),
      authOrigin: config?.authOrigin || new URL(DEFAULT_GOOGLE_REDIRECT).origin,
    });
  });
  router.post(
    "/start",
    express.json({ limit: "1kb", strict: true }),
    async (req, res) => {
      try {
        assertSafeMutation(req);
        if (
          !z.strictObject({}).safeParse(req.body).success ||
          Object.keys(req.query).length
        )
          throw new AccountError(400, "طلب بدء Google غير صالح");
        const config = googleConfig();
        if (!config)
          throw new AccountError(
            503,
            "دخول Google غير مهيأ بعد؛ استخدم البريد وكلمة مرور A.T POS"
          );
        // A cookie from Preview cannot authenticate the callback on another origin.
        if (req.get("Origin") !== config.authOrigin)
          throw new AccountError(
            403,
            "افتح الدخول باستخدام Google من الموقع المنشور في نافذة مستقلة"
          );
        const token = browserToken(req) || randomFlowSecret();
        res.cookie(FLOW_COOKIE, token, {
          ...cookieOptions,
          maxAge: GOOGLE_FLOW_MS,
        });
        await consumeThrottle("google-start", [
          { scope: "browser", value: sha256(token), limit: 20 },
        ]);
        const flow = await createGoogleFlow(token);
        res.json({ authorizationUrl: googleAuthorizationUrl(config, flow) });
      } catch (error) {
        sendGoogleError(res, error);
      }
    }
  );
  router.get("/callback", async (req, res) => {
    try {
      const config = googleConfig();
      if (!config)
        return void res.redirect(303, "/login?google_error=not_configured");
      const query = callbackSchema.safeParse(req.query);
      const token = browserToken(req);
      res.clearCookie(FLOW_COOKIE, cookieOptions);
      if (!query.success || !token)
        return void res.redirect(303, "/login?google_error=expired");
      const flow = await consumeGoogleFlow(query.data.state, token);
      if (query.data.error || !query.data.code)
        return void res.redirect(303, "/login?google_error=denied");
      const identity = await exchangeGoogleCode(
        config,
        query.data.code,
        flow.codeVerifier,
        flow.nonce
      );
      const local = await loginExistingGoogleAccount(identity);
      setSessionCookie(res, local.token);
      res.redirect(303, "/");
    } catch (error) {
      // No code, state, cookie, provider message, or token is serialized or logged.
      const failure =
        error instanceof AccountError && error.status === 403
          ? "denied"
          : "unavailable";
      res.redirect(303, `/login?google_error=${failure}`);
    }
  });
  router.use((_req, res) =>
    res.status(404).json({ error: "مسار Google غير موجود" })
  );
  router.use(
    (
      error: unknown,
      _req: Request,
      res: Response,
      _next: express.NextFunction
    ) => sendGoogleError(res, error)
  );
  return router;
}
function sendGoogleError(res: Response, error: unknown) {
  if (error instanceof AccountError)
    return void res.status(error.status).json({ error: error.message });
  const type = (error as { type?: string })?.type;
  res
    .status(
      type === "entity.too.large"
        ? 413
        : type === "entity.parse.failed"
          ? 400
          : 503
    )
    .json({
      error:
        "تعذر بدء Google. استخدم الدخول بالبريد وكلمة المرور أو حاول لاحقاً",
    });
}
