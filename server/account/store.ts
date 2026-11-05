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
  return tx.insert(accountAudit).values({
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
export type ThrottleReceipt = {
  keyHash: string;
  scope: string;
  windowStartSeconds: number;
  attempts: number;
};
export const throttleKey = (action: string, scope: string, value: string) =>
  sha256(`${action}\0${scope}\0${value}`);

/** Pure fixed-window transition. A rejected request never renews its window. */
export function throttleWindow(
  row: { windowStartSeconds: number; attempts: number },
  nowSeconds: number,
  windowSeconds: number
) {
  return row.windowStartSeconds + windowSeconds <= nowSeconds
    ? { windowStartSeconds: nowSeconds, attempts: 0 }
    : row;
}

/** Reserve an attempt atomically across all scopes, committing before password
 * verification. Database epoch seconds avoid driver/server time-zone mismatch.
 * Do not put dependent IF expressions into onDuplicateKeyUpdate: Drizzle orders
 * assignments by TABLE columns (windowStart before attempts), not the set object. */
export async function consumeThrottle(
  action: string,
  scopes: ThrottleScope[],
  windowMs = 15 * 60_000
): Promise<ThrottleReceipt[]> {
  if (
    !Number.isFinite(windowMs) ||
    windowMs <= 0 ||
    scopes.some(
      scope =>
        !Number.isSafeInteger(scope.limit) ||
        scope.limit < 1 ||
        scope.limit > 2_147_483_646
    )
  )
    throw new Error("Invalid throttle policy");
  const windowSeconds = Math.ceil(windowMs / 1000);
  const keyed = [
    ...new Map(
      scopes.map(scope => {
        const key = throttleKey(action, scope.scope, scope.value);
        return [key, { ...scope, key }] as const;
      })
    ).values(),
  ].sort((a, b) => a.key.localeCompare(b.key));
  const db = await accountDatabase();
  const result = await db.transaction(async tx => {
    // Timestamp column has second precision. Use the same database clock for
    // writes, expiry comparisons and Retry-After, independent of Node's TZ.
    const [clockRows] = await tx.execute(
      sql`SELECT UNIX_TIMESTAMP() AS seconds`
    );
    const nowSeconds = Number(
      (clockRows as unknown as { seconds: number }[])[0]?.seconds
    );
    if (!Number.isSafeInteger(nowSeconds))
      throw new Error("Invalid database clock");
    const locked = [];
    for (const scope of keyed) {
      // Insert first also locks a previously absent unique key. Existing rows
      // remain entirely unchanged; sorted keys prevent inverse-order deadlocks.
      await tx
        .insert(accountThrottles)
        .values({
          keyHash: scope.key,
          windowStart: sql`FROM_UNIXTIME(${nowSeconds})`,
          attempts: 0,
        })
        .onDuplicateKeyUpdate({
          set: { keyHash: sql`${accountThrottles.keyHash}` },
        });
      const [row] = await tx
        .select({
          windowStartSeconds: sql<number>`UNIX_TIMESTAMP(${accountThrottles.windowStart})`,
          attempts: accountThrottles.attempts,
        })
        .from(accountThrottles)
        .where(eq(accountThrottles.keyHash, scope.key))
        .limit(1)
        .for("update");
      if (!row) throw new Error("Missing throttle row");
      const current = throttleWindow(
        {
          windowStartSeconds: Number(row.windowStartSeconds),
          attempts: row.attempts,
        },
        nowSeconds,
        windowSeconds
      );
      if (
        !Number.isSafeInteger(current.windowStartSeconds) ||
        current.attempts < 0
      )
        throw new Error("Invalid throttle row");
      locked.push({ scope, current });
    }
    const retryAfterSeconds = Math.max(
      0,
      ...locked.map(({ scope, current }) =>
        throttleAllowed(current.attempts + 1, scope.limit)
          ? 0
          : Math.max(1, current.windowStartSeconds + windowSeconds - nowSeconds)
      )
    );
    // Do not spend other clients' budgets (or extend any timestamp) on rejection.
    if (retryAfterSeconds) return { retryAfterSeconds, receipts: [] };
    const receipts: ThrottleReceipt[] = [];
    for (const { scope, current } of locked) {
      const attempts = current.attempts + 1;
      await tx
        .update(accountThrottles)
        .set({
          windowStart: sql`FROM_UNIXTIME(${current.windowStartSeconds})`,
          attempts,
        })
        .where(eq(accountThrottles.keyHash, scope.key));
      receipts.push({
        keyHash: scope.key,
        scope: scope.scope,
        windowStartSeconds: current.windowStartSeconds,
        attempts,
      });
    }
    return { retryAfterSeconds: 0, receipts };
  });
  if (result.retryAfterSeconds)
    throw new AccountError(
      429,
      "محاولات كثيرة؛ انتظر انتهاء العد التنازلي ثم أعد المحاولة",
      result.retryAfterSeconds
    );
  return result.receipts;
}

/** Successful local login forgives only its canonical account budget through
 * this reservation, never the browser budget or subsequent concurrent attempts.
 * Run inside the session transaction: failure/rollback cannot clear protection. */
export async function refundLoginThrottle(
  tx: AccountTx,
  username: string,
  receipt?: ThrottleReceipt
) {
  if (
    !receipt ||
    receipt.scope !== "identifier" ||
    receipt.keyHash !== throttleKey("login", "identifier", username)
  )
    return;
  await tx
    .update(accountThrottles)
    .set({
      attempts: sql`GREATEST(${accountThrottles.attempts} - ${receipt.attempts}, 0)`,
    })
    .where(
      and(
        eq(accountThrottles.keyHash, receipt.keyHash),
        sql`UNIX_TIMESTAMP(${accountThrottles.windowStart}) = ${receipt.windowStartSeconds}`
      )
    );
}
