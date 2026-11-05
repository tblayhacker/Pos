import { beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { drizzle } from "drizzle-orm/mysql2";
import { accountThrottles } from "../../drizzle/schema";

vi.mock("../db", () => ({ getDb: vi.fn() }));
import { getDb } from "../db";
import { consumeThrottle, refundLoginThrottle, throttleKey } from "./store";
// Deterministic transactional database double, never connects to the shared DB.
// It serializes row-lock transactions and evaluates only the SQL epochs used by
// the real store. Separate SQL assertions guard the ORM assignment-order bug.
const dialect = new MySqlDialect();
const query = (value: SQL) => dialect.sqlToQuery(value);
let now: number;
let rows: Map<string, { windowStartSeconds: number; attempts: number }>;
let updates: number;
let db: any;
function fakeDatabase() {
  let queue = Promise.resolve();
  const tx: any = {
    execute: async () => [[{ seconds: now }], []],
    insert: () => ({
      values: (value: any) => ({
        onDuplicateKeyUpdate: async () => {
          if (!rows.has(value.keyHash))
            rows.set(value.keyHash, {
              windowStartSeconds: Number(query(value.windowStart).params[0]),
              attempts: value.attempts,
            });
        },
      }),
    }),
    select: () => {
      let key: string;
      const builder: any = {
        from: () => builder,
        where: (where: SQL) => {
          key = query(where).params[0] as string;
          return builder;
        },
        limit: () => builder,
        for: async () => (rows.has(key) ? [{ ...rows.get(key)! }] : []),
      };
      return builder;
    },
    update: () => ({
      set: (values: any) => ({
        where: async (where: SQL) => {
          const params = query(where).params;
          const key = params[0] as string;
          const row = rows.get(key);
          if (!row) return;
          if (values.windowStart) {
            row.windowStartSeconds = Number(
              query(values.windowStart).params[0]
            );
            row.attempts = values.attempts;
          } else {
            if (row.windowStartSeconds !== Number(params[1])) return;
            row.attempts = Math.max(
              0,
              row.attempts - Number(query(values.attempts).params[0])
            );
          }
          updates++;
        },
      }),
    }),
  };
  return {
    ...tx,
    transaction: (fn: (tx: any) => Promise<unknown>) => {
      const result = queue.then(async () => {
        const snapshot = new Map(
          [...rows].map(([key, row]) => [key, { ...row }])
        );
        try {
          return await fn(tx);
        } catch (error) {
          rows = snapshot;
          throw error;
        }
      });
      queue = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  };
}
const scope = (value = "test.employee", limit = 10) => ({
  scope: "identifier",
  value,
  limit,
});
const attempt = () => consumeThrottle("login", [scope()]);
beforeEach(() => {
  vi.clearAllMocks();
  now = 1_800_000_000;
  rows = new Map();
  updates = 0;
  db = fakeDatabase();
  vi.mocked(getDb).mockResolvedValue(db);
});

describe("fixed-window throttles", () => {
  it("expires at 15 minutes despite repeated rejections and returns decreasing Retry-After", async () => {
    const start = now;
    for (let i = 0; i < 10; i++) await attempt();
    const writes = updates;
    await expect(attempt()).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 900,
    });
    for (const elapsed of [1, 60, 350, 899]) {
      now = start + elapsed;
      await expect(attempt()).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: 900 - elapsed,
      });
      expect(
        rows.get(throttleKey("login", "identifier", "test.employee"))
      ).toEqual({ windowStartSeconds: start, attempts: 10 });
    }
    expect(updates).toBe(writes);
    now = start + 900;
    await expect(attempt()).resolves.toHaveLength(1);
    expect(
      rows.get(throttleKey("login", "identifier", "test.employee"))
    ).toEqual({ windowStartSeconds: now, attempts: 1 });
  });
  it("repairs an already over-budget expired bucket without DELETE or globally clearing protection", async () => {
    const key = throttleKey("login", "identifier", "test.employee");
    rows.set(key, { windowStartSeconds: now - 901, attempts: 23 });
    await expect(attempt()).resolves.toHaveLength(1);
    expect(rows.get(key)).toEqual({ windowStartSeconds: now, attempts: 1 });
  });
  it("admits exactly the configured count under concurrent requests", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, attempt)
    );
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(10);
    expect(
      rows.get(throttleKey("login", "identifier", "test.employee"))?.attempts
    ).toBe(10);
    for (const result of results)
      if (result.status === "rejected")
        expect(result.reason).toMatchObject({
          status: 429,
          retryAfterSeconds: 900,
        });
  });
  it("does not spend another scope on rejection and waits for the longest blocked window", async () => {
    const key = throttleKey("login", "identifier", "test.employee");
    rows.set(key, { windowStartSeconds: now - 100, attempts: 10 });
    const browserKey = throttleKey("login", "browser", "browser-A");
    rows.set(browserKey, { windowStartSeconds: now - 10, attempts: 60 });
    await expect(
      consumeThrottle("login", [
        scope(),
        { scope: "browser", value: "browser-A", limit: 60 },
      ])
    ).rejects.toMatchObject({ retryAfterSeconds: 890 });
    expect(updates).toBe(0);
    expect(rows.get(key)?.attempts).toBe(10);
    expect(rows.get(browserKey)?.attempts).toBe(60);
  });
  it("keeps distinct users behind one proxy independent while cookie rotation cannot bypass account protection", async () => {
    for (let i = 0; i < 10; i++)
      await consumeThrottle("login", [
        scope(),
        { scope: "browser", value: "browser-A", limit: 60 },
      ]);
    await expect(
      consumeThrottle("login", [
        scope(),
        { scope: "browser", value: "fresh-browser", limit: 60 },
      ])
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      consumeThrottle("login", [
        scope("test.other"),
        { scope: "browser", value: "browser-B", limit: 60 },
      ])
    ).resolves.toHaveLength(2);
    expect(
      rows.get(throttleKey("login", "browser", "browser-A"))?.attempts
    ).toBe(10);
    expect(
      rows.get(throttleKey("login", "browser", "browser-B"))?.attempts
    ).toBe(1);
  });
  it("resets only canonical success budget through its reservation, preserving later attempts and browser count", async () => {
    const scopes = [
      scope(),
      { scope: "browser", value: "browser-A", limit: 60 },
    ];
    for (let i = 0; i < 3; i++) await consumeThrottle("login", scopes);
    const receipts = await consumeThrottle("login", scopes);
    await consumeThrottle("login", scopes); // later concurrent reservation
    const receipt = receipts.find(receipt => receipt.scope === "identifier")!;
    await db.transaction((tx: any) =>
      refundLoginThrottle(tx, "test.employee", receipt)
    );
    expect(
      rows.get(throttleKey("login", "identifier", "test.employee"))?.attempts
    ).toBe(1);
    expect(
      rows.get(throttleKey("login", "browser", "browser-A"))?.attempts
    ).toBe(5);
    await db.transaction((tx: any) =>
      refundLoginThrottle(tx, "different.user", receipt)
    );
    expect(rows.get(receipt.keyHash)?.attempts).toBe(1);
    now += 900;
    await consumeThrottle("login", scopes);
    await db.transaction((tx: any) =>
      refundLoginThrottle(tx, "test.employee", receipt)
    );
    expect(rows.get(receipt.keyHash)?.attempts).toBe(1);
  });
  it("rolls back a success refund when the session transaction fails", async () => {
    const [receipt] = await attempt();
    await expect(
      db.transaction(async (tx: any) => {
        await refundLoginThrottle(tx, "test.employee", receipt);
        throw new Error("session insertion failed");
      })
    ).rejects.toThrow("session insertion failed");
    expect(rows.get(receipt.keyHash)?.attempts).toBe(1);
  });
});

describe("actual Drizzle MySQL SQL regression", () => {
  it("proves the old upsert emits windowStart FIRST even when attempts is first in the set object", () => {
    const mock = drizzle.mock();
    const start = new Date("2026-11-03T15:00:00Z");
    const cutoff = new Date(start.getTime() - 900_000);
    const generated = mock
      .insert(accountThrottles)
      .values({ keyHash: "synthetic", windowStart: start, attempts: 1 })
      .onDuplicateKeyUpdate({
        set: {
          attempts: sql`IF(${accountThrottles.windowStart} <= ${cutoff}, 1, ${accountThrottles.attempts} + 1)`,
          windowStart: sql`IF(${accountThrottles.windowStart} <= ${cutoff}, ${start}, ${accountThrottles.windowStart})`,
        },
      })
      .toSQL();
    const update = generated.sql.split("on duplicate key update")[1];
    expect(update.indexOf("`windowStart` =")).toBeLessThan(
      update.indexOf("`attempts` =")
    );
    // Left-to-right evaluation of that actual assignment order: an expired
    // over-budget row gets a NEW start but OLD attempts+1, hence stays locked.
    let windowStart = 0;
    let attempts = 23;
    windowStart = windowStart <= 100 ? 1000 : windowStart;
    attempts = windowStart <= 100 ? 1 : attempts + 1;
    expect({ windowStart, attempts }).toEqual({
      windowStart: 1000,
      attempts: 24,
    });
  });
  it("new upsert changes no timestamp or count; subsequent locked update uses epoch literals, not dependent IFs or Date params", () => {
    const mock = drizzle.mock();
    const insert = mock
      .insert(accountThrottles)
      .values({
        keyHash: "synthetic",
        windowStart: sql`FROM_UNIXTIME(${now})`,
        attempts: 0,
      })
      .onDuplicateKeyUpdate({
        set: { keyHash: sql`${accountThrottles.keyHash}` },
      })
      .toSQL();
    const updatePart = insert.sql.split("on duplicate key update")[1];
    expect(updatePart).not.toContain("windowStart");
    expect(updatePart).not.toContain("attempts");
    const update = mock
      .update(accountThrottles)
      .set({ windowStart: sql`FROM_UNIXTIME(${now})`, attempts: 1 })
      .where(sql`${accountThrottles.keyHash} = ${"synthetic"}`)
      .toSQL();
    expect(update.sql).not.toContain("IF(");
    expect(
      [...insert.params, ...update.params].some(param => param instanceof Date)
    ).toBe(false);
  });
});
