import { beforeEach, describe, expect, it, vi } from "vitest";
import { Column, getTableName, is, SQL, Table } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getDb } from "./db";
import { stockAdditionsRouter } from "./inventory/router";
import { stockAdditionInput } from "../shared/stockAddition";
import { stockAdditionHash } from "./inventory/stockAddition";
import { calculateCashTotals, type CashSources } from "./operations/domain";
import { previewCashDay } from "./operations/cash";
import { buildReport } from "./reporting/calculations";
import { resolveReportRange } from "./reporting/dates";
import {
  exportStockBackup,
  validateStockBackupRelations,
  hasStockData,
} from "./inventory/backup";
import type { TrpcContext } from "./_core/context";
import { appRouter } from "./routers";
vi.mock("./db", () => ({ getDb: vi.fn() }));
vi.mock("./_core/identityCrypto", () => ({ encryptIdentityNumber: vi.fn() }));
const now = new Date("2026-11-03T09:00:00Z");
const input = {
  transactionId: "stock-fixture-001",
  branchId: 1,
  imei: "352099001234567",
  company: "Fixture",
  model: "Phone",
  capacity: "128GB",
  color: "Black",
  condition: "new" as const,
  costHalala: 180000,
  addedAt: now,
  reason: "Fixture paid inventory",
  payments: [
    { method: "cash" as const, amountHalala: 100000 },
    { method: "bank_transfer" as const, amountHalala: 80000 },
  ],
  status: "completed" as const,
};
const ctx: TrpcContext = {
  user: {
    id: 7,
    openId: "fixture",
    name: "Fixture",
    email: null,
    loginMethod: "fixture",
    role: "admin",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  },
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
};
const employee = {
  ...ctx,
  user: {
    ...ctx.user!,
    role: "user" as const,
    accountRole: "employee" as const,
  },
};
type Row = Record<string, any>;
const dialect = new MySqlDialect();
/** In-memory SQL/transaction fixture, replaces getDb completely; no connections. */
function fixture() {
  const tables: Record<string, Row[]> = {
    branches: [
      { id: 1, name: "One", code: "ONE", active: 1 },
      { id: 2, name: "Two", code: "TWO", active: 1 },
      { id: 3, name: "Off", active: 0 },
    ],
    branchUsers: [{ userId: 7, branchId: 1, role: "employee", active: 1 }],
    users: [{ id: 7, name: "Fixture" }],
    inventoryDevices: [],
    stockAdditions: [],
    stockAdditionPayments: [],
    auditEvents: [],
    sales: [],
    payments: [],
    purchases: [],
    saleItems: [],
    returns: [],
    cashDays: [],
    cashClosings: [],
    cashEntries: [],
    deviceMovements: [],
    movementPayments: [],
    operationReceipts: [],
    syncConflicts: [],
    customers: [],
  };
  const writes: string[] = [];
  let rejectTable = "";
  let rejection: unknown = new Error("fixture rollback");
  let afterRollback: (() => void) | undefined;
  const norm = (v: any) =>
    v instanceof Date
      ? v.getTime()
      : typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:/.test(v)
        ? Date.parse(`${v.replace(" ", "T")}Z`)
        : v;
  function predicate(
    condition: SQL | undefined,
    rows: Record<string, Row | null>
  ) {
    if (!condition) return true;
    const query = dialect.sqlToQuery(condition);
    let param = 0;
    let expression = query.sql
      .replace(/not exists\s*\(select[\s\S]*?\)/gi, "true")
      .replace(
        /`([^`]+)`\.`([^`]+)`/g,
        (_, t, c) => `field(${JSON.stringify(t)},${JSON.stringify(c)})`
      )
      .replace(/\?/g, () => `v[${param++}]`);
    expression = expression
      .replace(/(field\([^)]*\)) in \(([^)]*)\)/gi, "[$2].includes($1)")
      .replace(/ = /g, " === ")
      .replace(/ <> /g, " !== ")
      .replace(/\band\b/gi, "&&")
      .replace(/\bor\b/gi, "||");
    return Boolean(
      new Function("field", "v", `return (${expression})`)(
        (t: string, c: string) => norm(rows[t]?.[c]),
        query.params.map(norm)
      )
    );
  }
  function select(selection?: Row) {
    let name = "",
      filter: SQL | undefined,
      cap = Infinity;
    const joins: { name: string; condition: SQL; left: boolean }[] = [];
    const q: any = {
      from: (table: Table) => {
        name = getTableName(table);
        return q;
      },
      where: (condition: SQL) => {
        filter = condition;
        return q;
      },
      limit: (n: number) => {
        cap = n;
        return q;
      },
      orderBy: () => q,
      for: () => q,
      innerJoin: (table: Table, condition: SQL) => {
        joins.push({ name: getTableName(table), condition, left: false });
        return q;
      },
      leftJoin: (table: Table, condition: SQL) => {
        joins.push({ name: getTableName(table), condition, left: true });
        return q;
      },
      then: (resolve: any, reject: any) =>
        Promise.resolve()
          .then(() => {
            let rows: Record<string, Row | null>[] = (tables[name] ?? []).map(
              row => ({ [name]: row })
            );
            for (const join of joins)
              rows = rows.flatMap(row => {
                const matches = (tables[join.name] ?? [])
                  .map(other => ({ ...row, [join.name]: other }))
                  .filter(row => predicate(join.condition, row));
                return matches.length
                  ? matches
                  : join.left
                    ? [{ ...row, [join.name]: null }]
                    : [];
              });
            return rows
              .filter(row => predicate(filter, row))
              .slice(0, cap)
              .map(row =>
                selection
                  ? Object.fromEntries(
                      Object.entries(selection).map(([key, value]) => [
                        key,
                        is(value, Column)
                          ? (row[getTableName(value.table)]?.[value.name] ??
                            null)
                          : null,
                      ])
                    )
                  : { ...row[name] }
              );
          })
          .then(resolve, reject),
    };
    return q;
  }
  const tx = {
    select,
    delete: (table: Table) => {
      tables[getTableName(table)] = [];
      return Promise.resolve();
    },
    insert: (table: Table) => ({
      values: (value: Row | Row[]) => {
        const name = getTableName(table);
        if (rejectTable === name) throw rejection;
        const ids: { id: number }[] = [];
        for (const v of Array.isArray(value) ? value : [value]) {
          const id = tables[name].length + 1;
          if (
            tables[name].some(
              row =>
                (v.transactionId && row.transactionId === v.transactionId) ||
                (name === "inventoryDevices" && row.imei === v.imei)
            )
          )
            throw new Error("fixture unique");
          tables[name].push({
            id,
            ...(name === "stockAdditions"
              ? {
                  source: "stockAddition",
                  suggestedPriceHalala: null,
                  createdAt: now,
                }
              : {}),
            ...Object.fromEntries(
              Object.entries(v).filter(([, value]) => value !== undefined)
            ),
          });
          writes.push(name);
          ids.push({ id });
        }
        return Object.assign(Promise.resolve(), {
          $returningId: async () => ids,
        });
      },
    }),
  };
  const db = {
    select,
    transaction: vi.fn(async (callback: any) => {
      const snapshot = Object.fromEntries(
        Object.entries(tables).map(([name, values]) => [
          name,
          values.map(row => ({ ...row })),
        ])
      );
      try {
        return await callback(tx);
      } catch (error) {
        Object.assign(tables, snapshot);
        afterRollback?.();
        throw error;
      }
    }),
  };
  vi.mocked(getDb).mockResolvedValue(db as any);
  return {
    db: db as any,
    tx: tx as any,
    tables,
    writes,
    reject: (name: string, error: unknown = new Error("fixture rollback")) => {
      rejectTable = name;
      rejection = error;
    },
    afterRollback: (callback: () => void) => {
      afterRollback = callback;
    },
  };
}
beforeEach(() => vi.clearAllMocks());
describe("stock addition validation and atomic domain", () => {
  it.each([179999, 180001])(
    "rejects split sum %i not exactly cost in HALALA",
    async total => {
      const f = fixture();
      await expect(
        stockAdditionsRouter.createCaller(ctx).create({
          ...input,
          payments: [{ method: "cash", amountHalala: total }],
        })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(f.writes).toEqual([]);
    }
  );
  it.each([0, 1.5, -1, 2147483648])("rejects invalid cost %i", costHalala =>
    expect(stockAdditionInput.safeParse({ ...input, costHalala }).success).toBe(
      false
    )
  );
  it.each(["company", "model", "capacity", "color", "reason", "imei"])(
    "requires %s",
    key =>
      expect(
        stockAdditionInput.safeParse({ ...input, [key]: "" }).success
      ).toBe(false)
  );
  it("rejects seller/customer extras and unsupported payment methods", () => {
    expect(
      stockAdditionInput.safeParse({ ...input, personName: "not-a-purchase" })
        .success
    ).toBe(false);
    expect(
      stockAdditionInput.safeParse({
        ...input,
        payments: [{ method: "card", amountHalala: 180000 }],
      }).success
    ).toBe(false);
  });
  it("active employee adds immediately in assigned branch without manager approval", async () => {
    const f = fixture();
    const result = await stockAdditionsRouter
      .createCaller(employee)
      .create(input);
    expect(result).toMatchObject({ stockAdditionId: 1, duplicate: false });
    expect(f.tables.inventoryDevices[0]).toMatchObject({
      status: "available",
      costHalala: 180000,
      priceHalala: 0,
    });
    expect(f.tables.stockAdditions[0]).toMatchObject({
      source: "stockAddition",
      createdBy: 7,
      branchId: 1,
    });
    expect(f.tables.stockAdditionPayments).toHaveLength(2);
    expect(f.tables.auditEvents[0].entityType).toBe("stockAddition");
    expect(f.tables.purchases).toEqual([]);
    expect(f.tables.cashEntries).toEqual([]);
    expect(f.tables.sales).toEqual([]);
  });
  it("denies unassigned and inactive branches before any writes", async () => {
    const f = fixture();
    await expect(
      stockAdditionsRouter
        .createCaller(employee)
        .create({ ...input, branchId: 2 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      stockAdditionsRouter.createCaller(ctx).create({ ...input, branchId: 3 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.writes).toEqual([]);
  });
  it("replays matching user/branch/hash with no duplicate payments even after sync status changes", async () => {
    const f = fixture();
    const caller = stockAdditionsRouter.createCaller(ctx);
    await caller.create({ ...input, status: "pending_sync" });
    await expect(caller.create(input)).resolves.toMatchObject({
      duplicate: true,
    });
    expect(f.tables.stockAdditions).toHaveLength(1);
    expect(f.tables.stockAdditionPayments).toHaveLength(2);
  });
  it("rejects changed payload, user and source branch on replay", async () => {
    fixture();
    const caller = stockAdditionsRouter.createCaller(ctx);
    await caller.create(input);
    await expect(
      caller.create({ ...input, reason: "changed" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      stockAdditionsRouter
        .createCaller({ ...ctx, user: { ...ctx.user!, id: 8 } })
        .create(input)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      caller.create({ ...input, branchId: 2 })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("rejects duplicate IMEI under a different transaction without inserting a purchase", async () => {
    const f = fixture();
    const caller = stockAdditionsRouter.createCaller(ctx);
    await caller.create(input);
    await expect(
      caller.create({ ...input, transactionId: "stock-fixture-002" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.tables.inventoryDevices).toHaveLength(1);
    expect(f.tables.purchases).toEqual([]);
  });
  it("rolls back device/source/payments if audit fails", async () => {
    const f = fixture();
    f.reject("auditEvents");
    await expect(
      stockAdditionsRouter.createCaller(ctx).create(input)
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(f.tables.inventoryDevices).toEqual([]);
    expect(f.tables.stockAdditions).toEqual([]);
    expect(f.tables.stockAdditionPayments).toEqual([]);
  });
  it("binds full timestamp precision, optional price, order and actor to hash", () => {
    const parsed = stockAdditionInput.parse(input);
    const hash = stockAdditionHash(parsed, 7);
    expect(stockAdditionHash({ ...parsed, status: "pending_sync" }, 7)).toBe(
      hash
    );
    expect(
      stockAdditionHash({ ...parsed, suggestedPriceHalala: 200000 }, 7)
    ).not.toBe(hash);
    expect(
      stockAdditionHash({ ...parsed, addedAt: new Date(now.getTime() + 1) }, 7)
    ).not.toBe(hash);
    expect(
      stockAdditionHash(
        { ...parsed, payments: [...parsed.payments].reverse() },
        7
      )
    ).not.toBe(hash);
    expect(stockAdditionHash(parsed, 8)).not.toBe(hash);
  });
  it("employee list/detail expose only own costs; management report remains forbidden", async () => {
    const f = fixture();
    await stockAdditionsRouter.createCaller(ctx).create(input);
    f.tables.stockAdditions.push({
      ...f.tables.stockAdditions[0],
      id: 2,
      createdBy: 8,
      imei: "352099001234568",
    });
    const caller = stockAdditionsRouter.createCaller(employee);
    expect(
      await caller.list({ branchId: 1, from: "2026-11-03", to: "2026-11-03" })
    ).toHaveLength(1);
    await expect(caller.detail({ stockAdditionId: 2 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await caller.detail({ stockAdditionId: 1 })).not.toHaveProperty(
      "requestHash"
    );
    await expect(
      appRouter
        .createCaller(employee)
        .reports.report({ from: "2026-11-03", to: "2026-11-03" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
function commitConcurrentStock(
  f: ReturnType<typeof fixture>,
  overrides: Row = {}
) {
  const parsed = stockAdditionInput.parse(input);
  if (!f.tables.inventoryDevices.length)
    f.tables.inventoryDevices.push({
      id: 1,
      imei: input.imei,
      branchId: 1,
      status: "available",
    });
  f.tables.stockAdditions.push({
    ...parsed,
    id: 1,
    source: "stockAddition",
    deviceId: 1,
    createdBy: ctx.user!.id,
    requestHash: stockAdditionHash(parsed, ctx.user!.id),
    suggestedPriceHalala: null,
    createdAt: now,
    ...overrides,
  });
  f.tables.stockAdditionPayments.push(
    ...input.payments.map((payment, i) => ({
      ...payment,
      id: i + 1,
      stockAdditionId: 1,
    }))
  );
  f.tables.auditEvents.push({
    id: 1,
    entityType: "stockAddition",
    entityId: 1,
  });
}
function wrappedDriverFailure(code: string) {
  return new Error("fixture query failure", {
    cause: Object.assign(new Error("fixture driver failure"), { code }),
  });
}
describe("stock transient failures and committed receipt races", () => {
  it.each([
    ["ER_LOCK_DEADLOCK", "INTERNAL_SERVER_ERROR"],
    ["ER_LOCK_WAIT_TIMEOUT", "TIMEOUT"],
  ])(
    "rolls back %s without quarantine semantics, then retries exactly once",
    async (driverCode, expectedCode) => {
      const f = fixture();
      const caller = stockAdditionsRouter.createCaller(ctx);
      f.reject("auditEvents", wrappedDriverFailure(driverCode));
      await expect(caller.create(input)).rejects.toMatchObject({
        code: expectedCode,
      });
      expect(f.tables.inventoryDevices).toEqual([]);
      expect(f.tables.stockAdditions).toEqual([]);
      expect(f.tables.stockAdditionPayments).toEqual([]);
      f.reject("");
      await expect(caller.create(input)).resolves.toMatchObject({
        duplicate: false,
      });
      await expect(caller.create(input)).resolves.toMatchObject({
        duplicate: true,
      });
      expect(f.tables.inventoryDevices).toHaveLength(1);
      expect(f.tables.stockAdditions).toHaveLength(1);
      expect(f.tables.stockAdditionPayments).toHaveLength(2);
      expect(f.tables.auditEvents).toHaveLength(1);
    }
  );
  it.each(["inventoryDevices", "stockAdditions"])(
    "reconciles a matching committed receipt after %s ER_DUP_ENTRY without double effects",
    async table => {
      const f = fixture();
      f.reject(table, wrappedDriverFailure("ER_DUP_ENTRY"));
      f.afterRollback(() => commitConcurrentStock(f));
      const caller = stockAdditionsRouter.createCaller(ctx);
      await expect(caller.create(input)).resolves.toMatchObject({
        stockAdditionId: 1,
        deviceId: 1,
        duplicate: true,
      });
      await expect(caller.create(input)).resolves.toMatchObject({
        duplicate: true,
      });
      expect(f.tables.inventoryDevices).toHaveLength(1);
      expect(f.tables.stockAdditions).toHaveLength(1);
      expect(f.tables.stockAdditionPayments).toHaveLength(2);
      expect(f.tables.auditEvents).toHaveLength(1);
    }
  );
  it("reconciles an IMEI check race using a fresh receipt read after rollback", async () => {
    const f = fixture();
    f.tables.inventoryDevices.push({ id: 1, imei: input.imei });
    f.afterRollback(() => commitConcurrentStock(f));
    await expect(
      stockAdditionsRouter.createCaller(ctx).create(input)
    ).resolves.toMatchObject({ duplicate: true });
    expect(f.writes).toEqual([]);
    expect(f.tables.stockAdditionPayments).toHaveLength(2);
  });
  it.each([
    ["actor", { createdBy: 8 }],
    ["branch", { branchId: 2 }],
    ["hash", { requestHash: "mismatch" }],
    ["source", { source: "purchase" }],
    ["IMEI", { imei: "352099001234568" }],
    ["transaction", { transactionId: "stock-fixture-unrelated" }],
  ])(
    "never accepts a %s-mismatching committed receipt after a duplicate race",
    async (_label, overrides) => {
      const f = fixture();
      f.reject("stockAdditions", wrappedDriverFailure("ER_DUP_ENTRY"));
      f.afterRollback(() => commitConcurrentStock(f, overrides as Row));
      await expect(
        stockAdditionsRouter.createCaller(ctx).create(input)
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(f.tables.inventoryDevices).toHaveLength(1);
      expect(f.tables.stockAdditionPayments).toHaveLength(2);
    }
  );
  it("never treats a matching transaction but changed request content as a successful race replay", async () => {
    const f = fixture();
    f.reject("stockAdditions", wrappedDriverFailure("ER_DUP_ENTRY"));
    f.afterRollback(() => commitConcurrentStock(f));
    await expect(
      stockAdditionsRouter
        .createCaller(ctx)
        .create({ ...input, reason: "different content" })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("keeps a duplicate IMEI/unique-key error with no matching committed receipt as a genuine conflict", async () => {
    const f = fixture();
    f.reject("stockAdditions", wrappedDriverFailure("ER_DUP_ENTRY"));
    await expect(
      stockAdditionsRouter.createCaller(ctx).create(input)
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.tables.inventoryDevices).toEqual([]);
    expect(f.tables.stockAdditions).toEqual([]);
    expect(f.tables.stockAdditionPayments).toEqual([]);
  });
});
const sources = (): CashSources => ({
  salesPayments: [],
  purchases: [],
  movementPayments: [],
  entries: [],
  stockAdditionPayments: [],
});
describe("cash accounting and dashboard report isolation", () => {
  it("1800 cash decreases expected cash by 1800 exactly once; never income or doubled purchase/expense", async () => {
    const f = fixture();
    await stockAdditionsRouter.createCaller(ctx).create({
      ...input,
      payments: [{ method: "cash", amountHalala: 180000 }],
    });
    f.tables.cashDays.push({
      id: 1,
      branchId: 1,
      date: "2026-11-03",
      openingHalala: 300000,
      status: "open",
    });
    const preview = await previewCashDay(f.tx, 1, "2026-11-03");
    expect(preview).toMatchObject({
      expectedHalala: 120000,
      cashStockAdditionsHalala: 180000,
      cashSalesHalala: 0,
      cashPurchasesHalala: 0,
      cashExpensesHalala: 0,
      cashDepositsHalala: 0,
      sourceCounts: { stockAdditions: 1 },
    });
    expect(f.tables.cashEntries).toEqual([]);
  });
  it("split cash reduces drawer only by cash; transfer is separate banking inventory outflow", async () => {
    const f = fixture();
    await stockAdditionsRouter.createCaller(ctx).create(input);
    f.tables.cashDays.push({
      id: 1,
      branchId: 1,
      date: "2026-11-03",
      openingHalala: 300000,
      status: "open",
    });
    const p = await previewCashDay(f.tx, 1, "2026-11-03");
    expect(p.expectedHalala).toBe(200000);
    expect(p.sourceCounts.stockAdditions).toBe(2);
    expect(p.methods.find(m => m.method === "bank_transfer")).toMatchObject({
      stockAdditionsHalala: 80000,
      purchasesHalala: 0,
      expensesHalala: 0,
      salesRecordedHalala: 0,
    });
  });
  it("missing opening stays unknown and late addition changes closing fingerprint", () => {
    const base = sources();
    const prior = calculateCashTotals(0, base);
    base.stockAdditionPayments = [
      {
        id: 1,
        stockAdditionId: 1,
        method: "cash",
        amountHalala: 180000,
        addedAt: now,
      },
    ];
    expect(calculateCashTotals(null, base).expectedHalala).toBeNull();
    expect(calculateCashTotals(0, base).sourceFingerprint).not.toBe(
      prior.sourceFingerprint
    );
  });
  it("addition never increases sales, purchase cost, payment revenue or gross profit in dashboard report", () => {
    const report = buildReport(
      {
        branches: [{ id: 1, name: "One", code: "ONE" }],
        sales: [],
        purchases: [],
        returns: [],
        currentOpen: [],
        movementHistory: [],
        periodReceipts: [],
        inventoryCurrent: [
          {
            branchId: 1,
            availableDevices: 1,
            availableCostHalala: 180000,
            reservedDevices: 0,
            reservedCostHalala: 0,
          },
        ],
        cash: [],
        stockAdditions: [
          {
            ...input,
            id: 1,
            deviceId: 1,
            source: "stockAddition",
            branchName: "One",
            employeeName: "Fixture",
            createdBy: 7,
            addedAt: now.toISOString(),
            date: "2026-11-03",
            suggestedPriceHalala: null,
            payments: input.payments.map((p, i) => ({ ...p, id: i + 1 })),
          },
        ],
      },
      { from: "2026-11-03", to: "2026-11-03" },
      resolveReportRange("2026-11-03", "2026-11-03"),
      now
    );
    expect(report.stockAdditions).toHaveLength(1);
    expect(report.inventoryCurrent[0].availableCostHalala).toBe(180000);
    expect(report.summary).toMatchObject({
      purchaseCostHalala: 0,
      grossSalesHalala: 0,
      adjustedGrossProfitHalala: 0,
    });
    expect(report.paymentBreakdown.every(p => p.recordedHalala === 0)).toBe(
      true
    );
  });
});
describe("backup stock relationships", () => {
  it("exports both tables and detects existing data", async () => {
    const f = fixture();
    await stockAdditionsRouter.createCaller(ctx).create(input);
    const data = await exportStockBackup(f.tx);
    expect(data.stockAdditions).toHaveLength(1);
    expect(data.stockAdditionPayments).toHaveLength(2);
    expect(await hasStockData(f.tx)).toBe(true);
    validateStockBackupRelations(
      data,
      {
        branches: f.tables.branches,
        inventoryDevices: f.tables.inventoryDevices,
        sales: [],
        saleItems: [],
        purchases: [],
      } as any,
      new Set([7])
    );
  });
  it("rejects missing parent/device/actor and incomplete or duplicated payments", async () => {
    const f = fixture();
    await stockAdditionsRouter.createCaller(ctx).create(input);
    const data = await exportStockBackup(f.tx);
    const legacy = {
      branches: f.tables.branches,
      inventoryDevices: f.tables.inventoryDevices,
      sales: [],
      saleItems: [],
      purchases: [],
    } as any;
    expect(() =>
      validateStockBackupRelations(
        { ...data, stockAdditions: [] },
        legacy,
        new Set([7])
      )
    ).toThrow();
    expect(() =>
      validateStockBackupRelations(
        data,
        { ...legacy, inventoryDevices: [] },
        new Set([7])
      )
    ).toThrow();
    expect(() =>
      validateStockBackupRelations(data, legacy, new Set())
    ).toThrow();
    expect(() =>
      validateStockBackupRelations(
        {
          ...data,
          stockAdditionPayments: data.stockAdditionPayments.slice(0, 1),
        },
        legacy,
        new Set([7])
      )
    ).toThrow();
    expect(() =>
      validateStockBackupRelations(
        {
          ...data,
          stockAdditionPayments: [
            ...data.stockAdditionPayments,
            data.stockAdditionPayments[0],
          ],
        },
        legacy,
        new Set([7])
      )
    ).toThrow();
  });
});
