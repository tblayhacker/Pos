import { and, eq, sql } from "drizzle-orm";
import { accountAudit, accountThrottles } from "../../drizzle/schema";
import { getDb } from "../db";
import { sha256 } from "./crypto";
import { AccountError } from "./security";

export type AccountDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type AccountTx = Parameters<Parameters<AccountDb["transaction"]>[0]>[0];
export type AccountStore = AccountDb | AccountTx;
export async function accountDatabase(): Promise<AccountDb> {
  const db = await getDb();
  if (!db)
    throw new AccountError(
      503,
      "قاعدة البيانات غير مهيأة؛ يلزم إعدادها وتطبيق ترحيل الحسابات المراجع"
    );
  return db;
}
export function audit(
  tx: AccountTx,
  actorId: number,
  targetId: number,
  action: string,
  details?: Record<string, string | number | null>
) {
  return tx
    .insert(accountAudit)
    .values({
      actorId,
      targetId,
      action,
      details: details ? JSON.stringify(details) : null,
    });
}
export function throttleAllowed(count: number, limit: number): boolean {
  return count <= limit;
}
export type ThrottleScope = { scope: string; value: string; limit: number };
/** Both successful and failed attempts count. Counters commit before rejection. */
export async function consumeThrottle(
  action: string,
  scopes: ThrottleScope[],
  windowMs = 15 * 60_000
): Promise<void> {
  const db = await accountDatabase();
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  const keyed = scopes
    .map(scope => ({
      ...scope,
      key: sha256(`${action}\0${scope.scope}\0${scope.value}`),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const allowed = await db.transaction(async tx => {
    let allowed = true;
    for (const scope of keyed) {
      await tx
        .insert(accountThrottles)
        .values({ keyHash: scope.key, windowStart: now, attempts: 1 })
        .onDuplicateKeyUpdate({
          set: {
            // Assignment order matters in MySQL: compute attempts using OLD windowStart.
            attempts: sql`IF(${accountThrottles.windowStart} <= ${cutoff}, 1, LEAST(${accountThrottles.attempts} + 1, 2147483647))`,
            windowStart: sql`IF(${accountThrottles.windowStart} <= ${cutoff}, ${now}, ${accountThrottles.windowStart})`,
          },
        });
      const [row] = await tx
        .select()
        .from(accountThrottles)
        .where(eq(accountThrottles.keyHash, scope.key))
        .limit(1)
        .for("update");
      if (!row || !throttleAllowed(row.attempts, scope.limit)) allowed = false;
    }
    return allowed;
  });
  if (!allowed)
    throw new AccountError(
      429,
      "محاولات كثيرة؛ انتظر 15 دقيقة ثم أعد المحاولة"
    );
}
