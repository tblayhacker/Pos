import type { accountCredentials, User } from "../../drizzle/schema";
import { AccountError } from "./security";

export type Credentials = typeof accountCredentials.$inferSelect;
export type AccountRole = Credentials["accountRole"];
export type AppUser = User & {
  username: string;
  accountRole: AccountRole;
  accountStatus: Credentials["accountStatus"];
  emailVerified: boolean;
  hasPin: boolean;
  branchId?: number;
  branchName?: string;
};
/** Explicit projection: never spread credentials or sessions into public responses. */
export function sanitizeUser(
  user: User,
  credentials: Credentials,
  branch?: { branchId: number; branchName: string }
): AppUser {
  return {
    id: user.id,
    openId: user.openId,
    name: user.name,
    email: credentials.email,
    loginMethod: user.loginMethod,
    role:
      credentials.accountRole === "owner" ||
      credentials.accountRole === "general_manager"
        ? "admin"
        : "user",
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastSignedIn: user.lastSignedIn,
    username: credentials.username,
    accountRole: credentials.accountRole,
    accountStatus: credentials.accountStatus,
    emailVerified: Boolean(credentials.emailVerifiedAt),
    hasPin: Boolean(credentials.pinHash),
    ...((credentials.accountRole === "employee" ||
      credentials.accountRole === "branch_manager") &&
    branch
      ? { branchId: branch.branchId, branchName: branch.branchName }
      : {}),
  };
}
export function requireRoles(
  user: AppUser | null,
  roles: readonly AccountRole[]
): AppUser {
  if (!user || user.accountStatus !== "active")
    throw new AccountError(401, "يلزم تسجيل الدخول بحساب نشط");
  if (!roles.includes(user.accountRole))
    throw new AccountError(403, "ليست لديك الصلاحية");
  return user;
}
export const requireOwner = (user: AppUser | null) =>
  requireRoles(user, ["owner"]);
export function mayManageAccount(
  actor: Pick<AppUser, "id" | "accountRole">,
  target: Pick<AppUser, "id" | "accountRole">,
  grant?: AccountRole
): boolean {
  if (
    actor.id === target.id ||
    target.accountRole === "owner" ||
    grant === "owner"
  )
    return false;
  if (actor.accountRole === "owner") return true;
  return (
    actor.accountRole === "general_manager" &&
    target.accountRole !== "general_manager" &&
    grant !== "general_manager"
  );
}
