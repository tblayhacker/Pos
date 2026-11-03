import { and, eq, gt, isNull, lte } from "drizzle-orm";
import { parse as parseCookie } from "cookie";
import type { Request, Response } from "express";
import {
  accountCredentials,
  accountSessions,
  branchUsers,
  branches,
  users,
} from "../../drizzle/schema";
import { newSessionToken, sha256 } from "./crypto";
import { sanitizeUser, type AppUser, type Credentials } from "./policy";
import { AccountError, isNativeClient } from "./security";
import { accountDatabase, type AccountStore } from "./store";

export const SESSION_COOKIE = "atpos_session";
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60_000;
export const IDLE_MS = 5 * 60_000;
export type LocalSession = {
  session: typeof accountSessions.$inferSelect;
  credentials: Credentials;
  user: AppUser;
  locked: boolean;
};
export function sessionIsLocked(
  session: Pick<LocalSession["session"], "pinLocked" | "lastActivity">,
  now = Date.now()
): boolean {
  return (
    Boolean(session.pinLocked) ||
    now - session.lastActivity.getTime() >= IDLE_MS
  );
}
export function localToken(req: Request): string | null {
  let cookie: string | undefined;
  try {
    cookie = parseCookie(req.headers.cookie || "")[SESSION_COOKIE];
  } catch {
    return null;
  }
  if (cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie)) return cookie;
  // Preview's injected Manus Bearer is never a local identity.
  if (isNativeClient(req)) {
    const auth = req.get("Authorization");
    const match = auth?.match(/^Bearer ([A-Za-z0-9_-]{43})$/);
    if (match) return match[1];
  }
  return null;
}
export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: SESSION_LIFETIME_MS,
  });
}
export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
  });
}
export async function issueSession(tx: AccountStore, userId: number) {
  const token = newSessionToken();
  const now = new Date();
  const [insert] = await tx.insert(accountSessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
    lastActivity: now,
    pinLocked: 0,
    pinAttempts: 0,
  });
  return { token, id: insert.insertId };
}
export function revokeUserSessions(tx: AccountStore, userId: number) {
  return tx
    .update(accountSessions)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(accountSessions.userId, userId), isNull(accountSessions.revokedAt))
    );
}
export async function readLocalSession(
  req: Request
): Promise<LocalSession | null> {
  const token = localToken(req);
  if (!token) return null;
  const db = await accountDatabase();
  const now = new Date();
  const [row] = await db
    .select({
      session: accountSessions,
      credentials: accountCredentials,
      legacyUser: users,
    })
    .from(accountSessions)
    .innerJoin(
      accountCredentials,
      eq(accountCredentials.userId, accountSessions.userId)
    )
    .innerJoin(users, eq(users.id, accountSessions.userId))
    .where(
      and(
        eq(accountSessions.tokenHash, sha256(token)),
        isNull(accountSessions.revokedAt),
        gt(accountSessions.expiresAt, now)
      )
    )
    .limit(1);
  if (!row || row.credentials.accountStatus === "suspended") return null;
  const locked = sessionIsLocked(row.session, now.getTime());
  if (locked && !row.session.pinLocked) {
    await db
      .update(accountSessions)
      .set({ pinLocked: 1 })
      .where(
        and(
          eq(accountSessions.id, row.session.id),
          lte(accountSessions.lastActivity, new Date(now.getTime() - IDLE_MS)),
          eq(accountSessions.pinLocked, 0)
        )
      );
    row.session.pinLocked = 1;
  }
  let branch: { branchId: number; branchName: string } | undefined;
  if (
    row.credentials.accountRole === "employee" ||
    row.credentials.accountRole === "branch_manager"
  ) {
    [branch] = await db
      .select({ branchId: branches.id, branchName: branches.name })
      .from(branchUsers)
      .innerJoin(branches, eq(branches.id, branchUsers.branchId))
      .where(
        and(
          eq(branchUsers.userId, row.legacyUser.id),
          eq(branchUsers.active, 1),
          eq(branches.active, 1)
        )
      )
      .orderBy(branchUsers.id)
      .limit(1);
  }
  return {
    session: row.session,
    credentials: row.credentials,
    user: sanitizeUser(row.legacyUser, row.credentials, branch),
    locked,
  };
}
export function requireLocalSession(
  local: LocalSession | null,
  options: { allowLocked?: boolean; allowPending?: boolean } = {}
): LocalSession {
  if (!local) throw new AccountError(401, "يلزم تسجيل الدخول");
  if (local.locked && !options.allowLocked)
    throw new AccountError(
      423,
      "الجلسة مقفلة؛ افتحها بالرمز الشخصي أو سجل الدخول مجدداً"
    );
  if (local.user.accountStatus !== "active" && !options.allowPending)
    throw new AccountError(403, "الحساب بانتظار موافقة الإدارة");
  return local;
}
