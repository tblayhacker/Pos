import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import {
  AccountError,
  assertExpectedPrincipal,
  assertSafeMutation,
} from "../account/security";

const t = initTRPC.context<TrpcContext>().create({ transformer: superjson });
export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;
  if (
    !ctx.user ||
    (ctx.localAuth &&
      (!ctx.localAuth.hasSession ||
        ctx.localAuth.locked ||
        ctx.localAuth.accountStatus !== "active"))
  ) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  if (ctx.localAuth) {
    try {
      assertExpectedPrincipal(ctx.req, ctx.user.id);
    } catch (error) {
      throw new TRPCError({
        // Inventory sync reserves CONFLICT for real domain collisions. A
        // switched principal must stop/revalidate without consuming its queue.
        code: "UNAUTHORIZED",
        message: error instanceof AccountError ? error.message : "تغير الحساب",
      });
    }
  }
  if (ctx.localAuth && !ctx.user.hasPin)
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "أكمل إعداد PIN الشخصي أولاً",
    });
  if (ctx.localAuth && opts.type === "mutation") {
    try {
      assertSafeMutation(ctx.req);
    } catch (error) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          error instanceof AccountError ? error.message : "طلب غير مسموح",
      });
    }
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});
export const protectedProcedure = t.procedure.use(requireUser);
export const adminProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  const allowed = ctx.localAuth
    ? ctx.user.accountRole === "owner" ||
      ctx.user.accountRole === "general_manager"
    : ctx.user.role === "admin";
  if (!allowed)
    throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
  return next({ ctx });
});
export const ownerProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.accountRole !== "owner")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "هذه العملية للمالك فقط",
    });
  return next({ ctx });
});
export { requireOwner, requireRoles } from "../account/policy";
