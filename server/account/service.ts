import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, ne, or } from "drizzle-orm";
import { parse as parseCookie } from "cookie";
import { COOKIE_NAME } from "@shared/const";
import type { Request } from "express";
import {
  accountChallenges,
  accountCredentials,
  accountSessions,
  branchUsers,
  branches,
  users,
} from "../../drizzle/schema";
import type { User } from "../../drizzle/schema";
import { sdk } from "../_core/sdk";
import {
  hashSecret,
  newChallengeCode,
  verifyOrDummy,
  verifySecret,
} from "./crypto";
import { requireMailer, reserveMailQuota, sendChallengeEmail } from "./mailer";
import {
  mayManageAccount,
  requireRoles,
  sanitizeUser,
  type AccountRole,
  type AppUser,
} from "./policy";
import { AccountError } from "./security";
import {
  IDLE_MS,
  issueSession,
  revokeUserSessions,
  sessionIsLocked,
  type LocalSession,
} from "./sessions";
import {
  accountDatabase,
  audit,
  refundLoginThrottle,
  type AccountTx,
  type ThrottleReceipt,
} from "./store";
import { normalizeIdentifier, OWNER_EMAIL, OWNER_USERNAME } from "./validation";

const INVALID_LOGIN =
  "البريد الإلكتروني أو اسم المستخدم أو كلمة المرور غير صحيحة";
const INVALID_CODE = "الرمز غير صحيح أو منتهي الصلاحية";
export const RECOVERY_MESSAGE =
  "لا نؤكد وجود الحساب لأسباب أمنية. إذا كان البريد موثقاً والإرسال متاحاً فسيصلك رمز التحقق؛ إذا لم يصل فتحقق من البريد غير المرغوب أو حاول لاحقاً";

function isDuplicate(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (
    (error as { code?: string }).code === "ER_DUP_ENTRY" ||
    isDuplicate((error as { cause?: unknown }).cause)
  );
}

/** This is the only bridge from verified Manus identity to a local account. */
export async function eligibleBootstrapIdentity(
  req: Request
): Promise<User | null> {
  // authenticateRequest can insert/promote users and update lastSignedIn,
  // making it unsafe for the existing-only bridge and GET /status.
  let identity: Awaited<ReturnType<typeof sdk.verifySession>>;
  try {
    const cookie = parseCookie(req.headers.cookie || "")[COOKIE_NAME];
    const authorization = req.get("Authorization");
    const token = cookie || authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) return null;
    identity = await sdk.verifySession(token);
    if (!identity || identity.openId.startsWith("cron_")) return null;
    const verified = await sdk.getUserInfoWithJwt(token);
    if (
      verified.openId !== identity.openId ||
      verified.projectId !== identity.appId ||
      verified.email !== OWNER_EMAIL ||
      verified.taskUid
    )
      return null;
  } catch {
    return null;
  }
  const db = await accountDatabase();
  // Refuse ambiguous legacy owners, including OAuth-created duplicates.
  // Never replace the original stored ID with the newly authenticated ID.
  const candidates = await db
    .select()
    .from(users)
    .where(eq(users.email, OWNER_EMAIL))
    .limit(2);
  if (candidates.length !== 1) return null;
  const legacy = candidates[0];
  if (
    !Number.isSafeInteger(legacy.id) ||
    legacy.id <= 0 ||
    legacy.openId !== identity.openId ||
    legacy.email !== OWNER_EMAIL ||
    legacy.role !== "admin"
  )
    return null;
  const [existingOrOwner] = await db
    .select({ userId: accountCredentials.userId })
    .from(accountCredentials)
    .where(
      or(
        eq(accountCredentials.userId, legacy.id),
        eq(accountCredentials.username, OWNER_USERNAME),
        eq(accountCredentials.email, OWNER_EMAIL),
        eq(accountCredentials.accountRole, "owner")
      )
    )
    .limit(1);
  return existingOrOwner ? null : legacy;
}
export async function bootstrapOwner(
  legacy: User,
  password: string,
  pin?: string
) {
  const db = await accountDatabase();
  const passwordHash = await hashSecret(password);
  const pinHash = pin ? await hashSecret(pin) : null;
  try {
    return await db.transaction(async tx => {
      // Recheck uniqueness under lock instead of trusting an earlier status.
      const candidates = await tx
        .select()
        .from(users)
        .where(eq(users.email, OWNER_EMAIL))
        .limit(2)
        .for("update");
      const user = candidates.length === 1 ? candidates[0] : null;
      if (
        !user ||
        !Number.isSafeInteger(user.id) ||
        user.id <= 0 ||
        user.id !== legacy.id ||
        user.openId !== legacy.openId ||
        user.email !== OWNER_EMAIL ||
        user.role !== "admin"
      )
        throw new AccountError(403, "لا يمكن تهيئة المالك بهذه الهوية");
      const [existing] = await tx
        .select()
        .from(accountCredentials)
        .where(
          or(
            eq(accountCredentials.userId, user.id),
            eq(accountCredentials.username, OWNER_USERNAME),
            eq(accountCredentials.email, OWNER_EMAIL),
            eq(accountCredentials.accountRole, "owner")
          )
        )
        .limit(1)
        .for("update");
      if (existing)
        throw new AccountError(
          409,
          "تم إعداد الحساب مسبقاً؛ استخدم تسجيل الدخول المحلي"
        );
      await tx.insert(accountCredentials).values({
        userId: user.id,
        username: OWNER_USERNAME,
        email: OWNER_EMAIL,
        passwordHash,
        pinHash,
        accountRole: "owner",
        accountStatus: "active",
        emailVerifiedAt: new Date(),
      });
      const [credentials] = await tx
        .select()
        .from(accountCredentials)
        .where(eq(accountCredentials.userId, user.id))
        .limit(1);
      const session = await issueSession(tx, user.id);
      await audit(tx, user.id, user.id, "owner_bootstrapped");
      return { user: sanitizeUser(user, credentials), ...session };
    });
  } catch (error) {
    if (isDuplicate(error))
      throw new AccountError(409, "تم إعداد حساب المالك مسبقاً");
    throw error;
  }
}
export async function registerAccount(input: {
  name: string;
  username: string;
  email: string;
  password: string;
}) {
  if (input.username === OWNER_USERNAME || input.email === OWNER_EMAIL)
    throw new AccountError(409, "اسم المستخدم أو البريد محجوز");
  const passwordHash = await hashSecret(input.password);
  const db = await accountDatabase();
  try {
    await db.transaction(async tx => {
      const [result] = await tx.insert(users).values({
        openId: `local:${randomUUID()}`,
        name: input.name,
        email: input.email,
        loginMethod: "local",
        role: "user",
      });
      await tx.insert(accountCredentials).values({
        userId: result.insertId,
        username: input.username,
        email: input.email,
        passwordHash,
        accountRole: "employee",
        accountStatus: "pending",
      });
      await audit(tx, result.insertId, result.insertId, "account_registered");
    });
  } catch (error) {
    if (isDuplicate(error))
      throw new AccountError(409, "اسم المستخدم أو البريد مستخدم بالفعل");
    throw error;
  }
  return { success: true, status: "pending" as const };
}
function loginMatch(identifier: string) {
  const normalized = normalizeIdentifier(identifier);
  return eq(
    normalized.includes("@")
      ? accountCredentials.email
      : accountCredentials.username,
    normalized
  );
}
/** Internal-only lookup; the canonical stored username keeps existing account
 * protection and collapses email/username/case aliases into the SAME bucket. */
export async function canonicalLoginIdentifier(
  identifier: string
): Promise<string> {
  const db = await accountDatabase();
  const [credentials] = await db
    .select({ username: accountCredentials.username })
    .from(accountCredentials)
    .where(loginMatch(identifier))
    .limit(1);
  return credentials?.username ?? normalizeIdentifier(identifier);
}
export async function loginAccount(
  identifier: string,
  password: string,
  receipt?: ThrottleReceipt
) {
  const db = await accountDatabase();
  const result = await db.transaction(async tx => {
    const [credentials] = await tx
      .select()
      .from(accountCredentials)
      .where(loginMatch(identifier))
      .limit(1)
      .for("update");
    const valid = await verifyOrDummy(password, credentials?.passwordHash);
    if (!credentials || !valid || credentials.accountStatus === "suspended")
      return null;
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, credentials.userId))
      .limit(1);
    if (!user) return null;
    const session = await issueSession(tx, user.id);
    await tx
      .update(users)
      .set({ lastSignedIn: new Date() })
      .where(eq(users.id, user.id));
    await audit(tx, user.id, user.id, "session_logged_in");
    await refundLoginThrottle(tx, credentials.username, receipt);
    return { user: sanitizeUser(user, credentials), ...session };
  });
  if (!result) throw new AccountError(401, INVALID_LOGIN);
  return result;
}

/** Rechecks a session under lock for all sensitive account mutations. */
async function freshSession(
  tx: AccountTx,
  local: LocalSession,
  allowLocked = false
) {
  const [credentials] = await tx
    .select()
    .from(accountCredentials)
    .where(eq(accountCredentials.userId, local.user.id))
    .limit(1)
    .for("update");
  const [session] = await tx
    .select()
    .from(accountSessions)
    .where(eq(accountSessions.id, local.session.id))
    .limit(1)
    .for("update");
  if (
    !credentials ||
    credentials.accountStatus === "suspended" ||
    !session ||
    session.userId !== credentials.userId ||
    session.revokedAt ||
    session.expiresAt.getTime() <= Date.now()
  )
    throw new AccountError(401, "الجلسة غير صالحة؛ سجل الدخول مجدداً");
  if (!allowLocked && sessionIsLocked(session))
    throw new AccountError(423, "الجلسة مقفلة");
  return { credentials, session };
}
export async function logoutSession(local: LocalSession | null) {
  if (!local) return;
  const db = await accountDatabase();
  await db.transaction(async tx => {
    await tx
      .update(accountSessions)
      .set({ revokedAt: new Date() })
      .where(eq(accountSessions.id, local.session.id));
    await audit(tx, local.user.id, local.user.id, "session_logged_out");
  });
}
export async function lockSession(local: LocalSession) {
  const db = await accountDatabase();
  await db.transaction(async tx => {
    await freshSession(tx, local, true);
    await tx
      .update(accountSessions)
      .set({ pinLocked: 1 })
      .where(eq(accountSessions.id, local.session.id));
    await audit(tx, local.user.id, local.user.id, "session_locked");
  });
  return { success: true };
}
export async function touchActivity(local: LocalSession) {
  const db = await accountDatabase();
  await db.transaction(async tx => {
    const { session } = await freshSession(tx, local);
    if (Date.now() - session.lastActivity.getTime() >= 15_000)
      await tx
        .update(accountSessions)
        .set({ lastActivity: new Date() })
        .where(eq(accountSessions.id, local.session.id));
  });
  return { success: true };
}
export async function unlockSession(local: LocalSession, pin: string) {
  const db = await accountDatabase();
  const result = await db.transaction(async tx => {
    const { credentials, session } = await freshSession(tx, local, true);
    // Always verify PIN: a local fail-closed cover can outlive a canonical
    // server lock when another tab has already unlocked the same session.
    const valid = await verifyOrDummy(pin, credentials.pinHash);
    if (!credentials.pinHash || (!valid && session.pinAttempts + 1 >= 5)) {
      await tx
        .update(accountSessions)
        .set({
          revokedAt: new Date(),
          pinAttempts: Math.min(session.pinAttempts + 1, 5),
        })
        .where(eq(accountSessions.id, session.id));
      await audit(
        tx,
        local.user.id,
        local.user.id,
        "pin_reauthentication_required"
      );
      return { success: false, reauthRequired: true };
    }
    if (!valid) {
      await tx
        .update(accountSessions)
        .set({ pinAttempts: session.pinAttempts + 1, pinLocked: 1 })
        .where(eq(accountSessions.id, session.id));
      return { success: false, reauthRequired: false };
    }
    await tx
      .update(accountSessions)
      .set({ pinLocked: 0, pinAttempts: 0, lastActivity: new Date() })
      .where(eq(accountSessions.id, session.id));
    await audit(tx, local.user.id, local.user.id, "session_unlocked");
    return { success: true, reauthRequired: false };
  });
  if (!result.success && !result.reauthRequired)
    throw new AccountError(401, "رمز PIN غير صحيح");
  return result;
}
export async function setPin(
  local: LocalSession,
  password: string,
  pin: string
) {
  const pinHash = await hashSecret(pin);
  const db = await accountDatabase();
  await db.transaction(async tx => {
    const { credentials } = await freshSession(tx, local);
    if (!(await verifySecret(password, credentials.passwordHash)))
      throw new AccountError(401, "كلمة المرور غير صحيحة");
    await tx
      .update(accountCredentials)
      .set({ pinHash })
      .where(eq(accountCredentials.userId, local.user.id));
    await tx
      .update(accountSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(accountSessions.userId, local.user.id),
          ne(accountSessions.id, local.session.id),
          isNull(accountSessions.revokedAt)
        )
      );
    await tx
      .update(accountSessions)
      .set({ pinAttempts: 0, pinLocked: 0, lastActivity: new Date() })
      .where(eq(accountSessions.id, local.session.id));
    await audit(
      tx,
      local.user.id,
      local.user.id,
      "pin_changed_other_sessions_revoked"
    );
  });
  return { success: true };
}
export async function changePassword(
  local: LocalSession,
  currentPassword: string,
  newPassword: string
) {
  const passwordHash = await hashSecret(newPassword);
  const db = await accountDatabase();
  return db.transaction(async tx => {
    const { credentials } = await freshSession(tx, local);
    if (!(await verifySecret(currentPassword, credentials.passwordHash)))
      throw new AccountError(401, "كلمة المرور الحالية غير صحيحة");
    await tx
      .update(accountCredentials)
      .set({ passwordHash })
      .where(eq(accountCredentials.userId, local.user.id));
    await revokeUserSessions(tx, local.user.id);
    await tx
      .update(accountChallenges)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(accountChallenges.userId, local.user.id),
          isNull(accountChallenges.consumedAt)
        )
      );
    const session = await issueSession(tx, local.user.id);
    await audit(
      tx,
      local.user.id,
      local.user.id,
      "password_changed_all_sessions_revoked"
    );
    return { user: local.user, ...session };
  });
}

export async function issueChallenge(
  userId: number,
  purpose: "password" | "username" | "verify_email",
  quotaReserved = false
) {
  const code = newChallengeCode();
  const codeHash = await hashSecret(code);
  const db = await accountDatabase();
  const challenge = await db.transaction(async tx => {
    const [credentials] = await tx
      .select()
      .from(accountCredentials)
      .where(eq(accountCredentials.userId, userId))
      .limit(1)
      .for("update");
    if (
      !credentials ||
      credentials.accountStatus === "suspended" ||
      (purpose !== "verify_email" && !credentials.emailVerifiedAt)
    )
      return null;
    await tx
      .update(accountChallenges)
      .set({ consumedAt: new Date() })
      .where(
        and(
          eq(accountChallenges.userId, userId),
          eq(accountChallenges.purpose, purpose),
          isNull(accountChallenges.consumedAt)
        )
      );
    const [result] = await tx.insert(accountChallenges).values({
      userId,
      purpose,
      codeHash,
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    await audit(tx, userId, userId, "email_challenge_requested", { purpose });
    return { id: result.insertId, email: credentials.email };
  });
  if (!challenge) return;
  try {
    await sendChallengeEmail(challenge.email, code, purpose, quotaReserved);
  } catch (error) {
    await db
      .update(accountChallenges)
      .set({ consumedAt: new Date() })
      .where(eq(accountChallenges.id, challenge.id));
    throw error;
  }
}
export async function requestRecovery(
  email: string,
  purpose: "password" | "username"
) {
  requireMailer();
  // Reserve for every well-formed request, including unknown addresses, so the
  // quota/error behavior cannot disclose whether a local account exists.
  await reserveMailQuota();
  const db = await accountDatabase();
  const [credentials] = await db
    .select()
    .from(accountCredentials)
    .where(eq(accountCredentials.email, email))
    .limit(1);
  if (
    credentials?.emailVerifiedAt &&
    credentials.accountStatus !== "suspended"
  ) {
    try {
      await issueChallenge(credentials.userId, purpose, true);
    } catch (error) {
      // Sending failures do not identify this address. The mailer opens a
      // global circuit breaker, so subsequent requests all receive 503.
      if (!(error instanceof AccountError) || error.status !== 503) throw error;
    }
  }
  return { message: RECOVERY_MESSAGE };
}
/** Return false (rather than throw in the transaction) so incorrect attempt counts persist. */
async function consumeChallenge(
  tx: AccountTx,
  userId: number,
  purpose: "password" | "username" | "verify_email",
  code: string
): Promise<boolean> {
  const now = new Date();
  const [challenge] = await tx
    .select()
    .from(accountChallenges)
    .where(
      and(
        eq(accountChallenges.userId, userId),
        eq(accountChallenges.purpose, purpose),
        isNull(accountChallenges.consumedAt)
      )
    )
    .orderBy(desc(accountChallenges.id))
    .limit(1)
    .for("update");
  if (!challenge || challenge.expiresAt <= now || challenge.attempts >= 5) {
    await verifyOrDummy(code);
    return false;
  }
  const valid = await verifySecret(code, challenge.codeHash);
  const attempts = challenge.attempts + 1;
  await tx
    .update(accountChallenges)
    .set({ attempts, consumedAt: valid || attempts >= 5 ? now : null })
    .where(eq(accountChallenges.id, challenge.id));
  return valid;
}
export async function completeRecovery(
  email: string,
  code: string,
  purpose: "password" | "username",
  password?: string
) {
  const db = await accountDatabase();
  const passwordHash = password ? await hashSecret(password) : undefined;
  const result = await db.transaction(async tx => {
    const [credentials] = await tx
      .select()
      .from(accountCredentials)
      .where(eq(accountCredentials.email, email))
      .limit(1)
      .for("update");
    if (
      !credentials ||
      !credentials.emailVerifiedAt ||
      credentials.accountStatus === "suspended"
    ) {
      await verifyOrDummy(code);
      return null;
    }
    if (!(await consumeChallenge(tx, credentials.userId, purpose, code)))
      return null;
    if (purpose === "password") {
      if (!passwordHash) throw new AccountError(400, "كلمة المرور مطلوبة");
      await tx
        .update(accountCredentials)
        .set({ passwordHash })
        .where(eq(accountCredentials.userId, credentials.userId));
      await revokeUserSessions(tx, credentials.userId);
      // No older outstanding recovery or verification code survives a reset.
      await tx
        .update(accountChallenges)
        .set({ consumedAt: new Date() })
        .where(
          and(
            eq(accountChallenges.userId, credentials.userId),
            isNull(accountChallenges.consumedAt)
          )
        );
    }
    await audit(
      tx,
      credentials.userId,
      credentials.userId,
      purpose === "password"
        ? "password_reset_all_sessions_revoked"
        : "username_recovered"
    );
    return { username: credentials.username };
  });
  if (!result) throw new AccountError(400, INVALID_CODE);
  return purpose === "username" ? result : { success: true };
}
export async function requestEmailVerification(local: LocalSession) {
  requireMailer();
  if (!local.credentials.emailVerifiedAt)
    await issueChallenge(local.user.id, "verify_email");
  return {
    message: "إذا كان بريد الحساب بحاجة للتوثيق فستصلك رسالة برمز التحقق",
  };
}
export async function confirmEmail(local: LocalSession, code: string) {
  const db = await accountDatabase();
  const success = await db.transaction(async tx => {
    await freshSession(tx, local);
    if (!(await consumeChallenge(tx, local.user.id, "verify_email", code)))
      return false;
    await tx
      .update(accountCredentials)
      .set({ emailVerifiedAt: new Date() })
      .where(eq(accountCredentials.userId, local.user.id));
    await audit(tx, local.user.id, local.user.id, "email_verified");
    return true;
  });
  if (!success) throw new AccountError(400, INVALID_CODE);
  return { success: true };
}

export async function listTeam(actor: AppUser) {
  requireRoles(actor, ["owner", "general_manager"]);
  const db = await accountDatabase();
  const rows = await db
    .select({ user: users, credentials: accountCredentials })
    .from(accountCredentials)
    .innerJoin(users, eq(users.id, accountCredentials.userId));
  const memberships = await db
    .select()
    .from(branchUsers)
    .where(eq(branchUsers.active, 1));
  return rows.map(row => ({
    ...sanitizeUser(row.user, row.credentials),
    branches: memberships
      .filter(membership => membership.userId === row.user.id)
      .map(membership => ({
        branchId: membership.branchId,
        role: membership.role,
      })),
  }));
}
export async function manageTeam(
  local: LocalSession,
  userId: number,
  action: "approve" | "suspend",
  role?: Exclude<AccountRole, "owner">,
  branchId?: number
) {
  const db = await accountDatabase();
  return db.transaction(async tx => {
    const { credentials: actor } = await freshSession(tx, local);
    if (
      actor.accountStatus !== "active" ||
      !actor.pinHash ||
      (actor.accountRole !== "owner" && actor.accountRole !== "general_manager")
    )
      throw new AccountError(403, "ليست لديك الصلاحية");
    const [target] = await tx
      .select()
      .from(accountCredentials)
      .where(eq(accountCredentials.userId, userId))
      .limit(1)
      .for("update");
    if (!target) throw new AccountError(404, "الحساب غير موجود");
    if (
      !mayManageAccount(
        { id: actor.userId, accountRole: actor.accountRole },
        { id: target.userId, accountRole: target.accountRole },
        role
      )
    )
      throw new AccountError(
        403,
        "لا يمكن تعديل هذا الحساب أو منح هذه الصلاحية"
      );
    if (action === "approve") {
      if (!role) throw new AccountError(400, "الدور مطلوب");
      if (role !== "general_manager") {
        const [branch] = branchId
          ? await tx
              .select()
              .from(branches)
              .where(and(eq(branches.id, branchId), eq(branches.active, 1)))
              .limit(1)
              .for("update")
          : [];
        if (!branch) throw new AccountError(400, "يجب اختيار فرع نشط");
      }
      await tx
        .update(accountCredentials)
        .set({ accountStatus: "active", accountRole: role })
        .where(eq(accountCredentials.userId, userId));
      await tx
        .update(users)
        .set({ role: role === "general_manager" ? "admin" : "user" })
        .where(eq(users.id, userId));
      await tx
        .update(branchUsers)
        .set({ active: 0 })
        .where(eq(branchUsers.userId, userId));
      if (role !== "general_manager" && branchId)
        await tx
          .insert(branchUsers)
          .values({
            userId,
            branchId,
            role: role === "branch_manager" ? "manager" : "employee",
            active: 1,
          })
          .onDuplicateKeyUpdate({
            set: {
              active: 1,
              role: role === "branch_manager" ? "manager" : "employee",
            },
          });
    } else {
      await tx
        .update(accountCredentials)
        .set({ accountStatus: "suspended" })
        .where(eq(accountCredentials.userId, userId));
      await tx
        .update(branchUsers)
        .set({ active: 0 })
        .where(eq(branchUsers.userId, userId));
    }
    await revokeUserSessions(tx, userId);
    await audit(
      tx,
      actor.userId,
      userId,
      action === "approve" ? "account_approved" : "account_suspended",
      action === "approve"
        ? {
            role: role!,
            branchId: role === "general_manager" ? null : branchId!,
          }
        : undefined
    );
    return { success: true };
  });
}
