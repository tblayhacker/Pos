import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { InsertUser, type User, users } from "../drizzle/schema";

export const APPROVED_INITIAL_ADMIN_EMAIL = "smroon.ar@gmail.com";

/** Pure allowlist check; call role-granting functions only after provider verification. */
export function isApprovedInitialAdminEmail(
  email: string | null | undefined
): boolean {
  return (
    typeof email === "string" &&
    email.trim().toLocaleLowerCase() === APPROVED_INITIAL_ADMIN_EMAIL
  );
}

let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch {
      console.warn("[Database] Connection setup failed");
      _db = null;
    }
  }
  return _db;
}

async function persistUser(
  user: InsertUser,
  grantApprovedInitialAdmin: boolean
): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    throw new Error("Database is not available");
  }

  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (grantApprovedInitialAdmin) {
      values.role = "admin";
      updateSet.role = "admin";
    }
    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }
    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db
      .insert(users)
      .values(values)
      .onDuplicateKeyUpdate({ set: updateSet });
  } catch (error) {
    console.error("[Database] User sync failed");
    throw error;
  }
}

/**
 * General user record update. Caller-provided roles are deliberately ignored;
 * this function never grants a role.
 */
export async function upsertUser(user: InsertUser): Promise<void> {
  await persistUser(user, false);
}

/**
 * Use only with a verified OAuth provider response. This is the sole path that
 * can grant the one approved initial administrator role during user persistence.
 */
export async function upsertTrustedOAuthUser(
  user: Omit<InsertUser, "role">
): Promise<void> {
  await persistUser(user, isApprovedInitialAdminEmail(user.email));
}

/**
 * Promotes a pre-existing trusted stored identity when it matches the approved
 * email. It never changes any existing administrator back to a user.
 */
export async function promoteStoredApprovedInitialAdmin(
  user: User
): Promise<User> {
  if (user.role === "admin" || !isApprovedInitialAdminEmail(user.email)) {
    return user;
  }

  const db = await getDb();
  if (!db) {
    throw new Error("Database is not available");
  }

  await db
    .update(users)
    .set({ role: "admin" })
    .where(and(eq(users.id, user.id), eq(users.role, "user")));
  return { ...user, role: "admin" };
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database unavailable");
    return undefined;
  }

  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}
