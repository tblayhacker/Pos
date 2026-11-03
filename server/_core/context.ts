import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import type { AppUser } from "../account/policy";
import { readLocalSession } from "../account/sessions";

// Account fields are optional only for historical unit-test fixtures. Real
// createContext ALWAYS projects a complete AppUser from local credentials.
export type ContextUser = User &
  Partial<
    Pick<
      AppUser,
      | "username"
      | "accountRole"
      | "accountStatus"
      | "emailVerified"
      | "hasPin"
      | "branchId"
      | "branchName"
    >
  >;
export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: ContextUser | null;
  localAuth?: {
    hasSession: boolean;
    locked: boolean;
    accountStatus: AppUser["accountStatus"] | null;
    sessionId: number | null;
  };
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  // Fail closed on unavailable DB, expired/revoked sessions, and Manus Preview
  // identity. Ordinary API/status polling never touches lastActivity.
  let local: Awaited<ReturnType<typeof readLocalSession>> = null;
  try {
    local = await readLocalSession(opts.req);
  } catch {
    local = null;
  }
  opts.res.setHeader?.("Cache-Control", "no-store, private");
  return {
    req: opts.req,
    res: opts.res,
    user:
      local && !local.locked && local.user.accountStatus === "active"
        ? local.user
        : null,
    localAuth: {
      hasSession: Boolean(local),
      locked: local?.locked ?? false,
      accountStatus: local?.user.accountStatus ?? null,
      sessionId: local?.session.id ?? null,
    },
  };
}
