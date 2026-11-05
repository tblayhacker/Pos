import { beforeEach, describe, expect, it, vi } from "vitest";
import { Column, getTableName, is, sql, SQL, Table } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getDb } from "./db";
import { operationsRouter, cashDeskRouter } from "./operations";
import { fingerprint } from "./operations/domain";
import type { TrpcContext } from "./_core/context";

// Complete replacement: this test module cannot create a real database connection.
vi.mock("./db", () => ({ getDb: vi.fn() }));
const imei = "352099001234567";
const date = "2026-11-03";
const now = new Date("2026-11-03T09:00:00Z");
type Row = Record<string, any>;
const dialect = new MySqlDialect();
const ctx: TrpcContext = {
  user: { id: 7, openId: "operations-fixture", name: "Fixture Manager", email: null, loginMethod: "fixture", role: "admin", createdAt: now, updatedAt: now, lastSignedIn: now },
  req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
};
const manager = (branchId: number): TrpcContext => ({ ...ctx, user: { ...ctx.user!, role: "user", accountRole: "branch_manager", id: branchId + 10 } });

/** Minimal SQL evaluator over fixture rows, never used by production code. */
function fixture() {
  const tables: Record<string, Row[]> = {
    branches: [{ id: 1, name: "One", code: "ONE", active: 1 }, { id: 2, name: "Two", code: "TWO", active: 1 }, { id: 3, name: "Inactive", code: "OFF", active: 0 }],
    branchUsers: [{ id: 1, userId: 11, branchId: 1, role: "manager", active: 1 }, { id: 2, userId: 12, branchId: 2, role: "manager", active: 1 }],
    users: [{ id: 7, name: "Fixture Manager", identityNumber: "must-not-leak" }],
    inventoryDevices: [{ id: 30, imei, company: "Fixture", model: "Phone", color: "Black", capacity: "128GB", condition: "used", branchId: 1, costHalala: 500, priceHalala: 1000, status: "available", createdAt: now }],
    deviceMovements: [], movementPayments: [], sales: [], saleItems: [], payments: [], purchases: [], cashDays: [], cashEntries: [], cashClosings: [], auditEvents: [],
  };
  const writes: { table: string; kind: string; value: Row }[] = [];
  const locks: string[] = [];
  let rejectTable: string | undefined;
  const canonicalTable = (name: string) => name.endsWith("Destination") ? "branches" : name;
  const normal = (v: any) => v instanceof Date ? v.getTime() : typeof v === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:/.test(v) ? Date.parse(`${v.replace(" ", "T")}Z`) : v;
  function predicate(condition: SQL | undefined, row: Record<string, Row | null>): boolean {
    if (!condition) return true;
    const { sql, params } = dialect.sqlToQuery(condition);
    let expression = sql.replace(/not exists\s*\(select[\s\S]*?\)/gi, "(!linked)");
    expression = expression.replace(/`([^`]+)`\.`([^`]+)`/g, (_, t, c) => `field(${JSON.stringify(t)},${JSON.stringify(c)})`);
    let p = 0; expression = expression.replace(/\?/g, () => `v[${p++}]`);
    expression = expression.replace(/(field\([^)]*\)) in \(([^)]*)\)/gi, "[$2].includes($1)");
    expression = expression.replace(/ = /g, " === ").replace(/ <> /g, " !== ").replace(/\band\b/gi, "&&").replace(/\bor\b/gi, "||");
    const field = (t: string, c: string) => normal(row[t]?.[c]);
    const linked = tables.deviceMovements.some(m => row.sales && m.saleId === row.sales.id);
    return Boolean(new Function("field", "v", "linked", `return (${expression})`)(field, params.map(normal), linked));
  }
  function select(selection?: Row) {
    let tableName = "", condition: SQL | undefined, cap = Infinity, offset = 0;
    const joins: { name: string; condition: SQL; left: boolean }[] = [];
    const ordering: SQL[] = [];
    const q: any = {
      getSQL: () => sql`select 1 from ${sql.identifier(tableName)} where ${condition}`,
      from: (table: Table) => { tableName = getTableName(table); return q; },
      where: (value: SQL) => { condition = value; return q; },
      innerJoin: (table: Table, condition: SQL) => { joins.push({ name: getTableName(table), condition, left: false }); return q; },
      leftJoin: (table: Table, condition: SQL) => { joins.push({ name: getTableName(table), condition, left: true }); return q; },
      orderBy: (...value: SQL[]) => { ordering.push(...value); return q; },
      limit: (value: number) => { cap = value; return q; }, offset: (value: number) => { offset = value; return q; },
      for: (_mode: string) => { locks.push(tableName); return q; },
      then: (resolve: any, reject: any) => Promise.resolve().then(() => {
        let rows: Record<string, Row | null>[] = (tables[canonicalTable(tableName)] ?? []).map(r => ({ [tableName]: r }));
        for (const join of joins) rows = rows.flatMap(r => {
          const matches = (tables[canonicalTable(join.name)] ?? []).map(j => ({ ...r, [join.name]: j })).filter(j => predicate(join.condition, j));
          return matches.length ? matches : join.left ? [{ ...r, [join.name]: null }] : [];
        });
        rows = rows.filter(r => predicate(condition, r));
        if (selection?.value instanceof SQL && dialect.sqlToQuery(selection.value).sql.toLowerCase().includes("count(")) return [{ value: rows.length }];
        for (const order of [...ordering].reverse()) {
          const text = order instanceof SQL ? dialect.sqlToQuery(order).sql : "";
          const match = text.match(/`([^`]+)`\.`([^`]+)`/);
          if (match) rows.sort((a,b) => { const av = normal(a[match[1]]?.[match[2]]), bv = normal(b[match[1]]?.[match[2]]); return (av < bv ? -1 : av > bv ? 1 : 0) * (text.endsWith("desc") ? -1 : 1); });
        }
        return rows.slice(offset, offset + cap).map(r => {
          if (!selection) return { ...r[tableName] };
          return Object.fromEntries(Object.entries(selection).map(([key, value]) => [key, is(value, Column) ? r[getTableName(value.table)]?.[value.name] ?? null : is(value, Table) ? { ...r[getTableName(value)] } : null]));
        });
      }).then(resolve, reject),
    };
    return q;
  }
  const tx = {
    select,
    insert: (table: Table) => ({ values: (input: Row) => {
      const name = getTableName(table);
      if (rejectTable === name) throw new Error("fixture forced write failure");
      const id = Math.max(0, ...tables[name].map(r => r.id)) + 1;
      if (tables[name].some(r => (input.requestId && r.requestId === input.requestId) || (input.transactionId && r.transactionId === input.transactionId))) throw new Error("fixture duplicate key");
      const defaults: Row = name === "deviceMovements" ? { status: "open", destinationBranchId: null, dueAt: null, dispatchedAt: now, closedAt: null, closedBy: null, saleId: null, expectedAmountHalala: null } : name === "movementPayments" ? { status: "recorded", paidAt: now, confirmedBy: null, reference: null } : name === "cashDays" ? { status: "open", revision: 0, currentClosingId: null, openedAt: now, reopenedBy: null, reopenedAt: null, reopenReason: null } : name === "cashEntries" ? { movementId: null, createdAt: now } : name === "cashClosings" ? { closedAt: now, note: null } : name === "sales" ? { soldAt: now } : {};
      tables[name].push({ id, ...defaults, ...input }); writes.push({ table: name, kind: "insert", value: input });
      return Object.assign(Promise.resolve(), { $returningId: async () => [{ id }] });
    }}),
    update: (table: Table) => ({ set: (patch: Row) => ({ where: async (condition: SQL) => {
      const name = getTableName(table); writes.push({ table: name, kind: "update", value: patch });
      tables[name] = tables[name].map(row => predicate(condition, { [name]: row }) ? { ...row, ...patch } : row);
    }}) }),
  };
  const db = {
    select,
    insert: () => { throw new Error("write outside transaction"); },
    transaction: vi.fn(async (callback: any) => {
      const snapshot = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.map(r => ({ ...r }))]));
      try { return await callback(tx); } catch (error) { Object.assign(tables, snapshot); throw error; }
    }),
  };
  vi.mocked(getDb).mockResolvedValue(db as any);
  return { tables, writes, locks, db, reject: (name: string) => { rejectTable = name; } };
}
const createInput = { requestId: "movement-fixture-001", branchId: 1, imei, kind: "pending_sale" as const, expectedAmountHalala: 1000, recipientName: "Fixture Recipient", reason: "Fixture dispatch" };
function openMovement(f: ReturnType<typeof fixture>, patch: Row = {}) {
  f.tables.deviceMovements = [{ id: 1, ...createInput, requestHash: fingerprint({ ...createInput, actorId: 7 }), deviceId: 30, destinationBranchId: null, status: "open", dueAt: null, dispatchedAt: now, createdBy: 7, closedAt: null, closedBy: null, saleId: null, costHalala: 500, ...patch }];
  f.tables.inventoryDevices[0].status = "reserved";
}
function collected(f: ReturnType<typeof fixture>, amount = 1000, status = "manual_confirmed", method = "cash") {
  f.tables.movementPayments.push({ id: f.tables.movementPayments.length + 1, requestId: `payment-fixture-${f.tables.movementPayments.length}`, requestHash: "fixture", movementId: 1, method, amountHalala: amount, status, paidAt: now, createdBy: 7, confirmedBy: status === "manual_confirmed" ? 7 : null, reference: "fixture-reference" });
}
beforeEach(() => vi.clearAllMocks());

describe("operations authorization and device movement lifecycle", () => {
  it("reserves on dispatch, snapshots cost, and replays only identical requests without a sale", async () => {
    const f = fixture(); const caller = operationsRouter.createCaller(ctx);
    await expect(caller.create(createInput)).resolves.toMatchObject({ movementId: 1, duplicate: false });
    expect(f.tables.inventoryDevices[0].status).toBe("reserved"); expect(f.tables.deviceMovements[0].costHalala).toBe(500);
    expect(f.tables.sales).toHaveLength(0);
    await expect(caller.create(createInput)).resolves.toMatchObject({ movementId: 1, duplicate: true });
    await expect(caller.create({ ...createInput, expectedAmountHalala: 1100 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.tables.deviceMovements).toHaveLength(1);
  });
  it("rejects inactive/unauthorized branches and explicitly registered employees", async () => {
    const f = fixture();
    await expect(operationsRouter.createCaller(ctx).create({ ...createInput, branchId: 3 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(operationsRouter.createCaller(manager(2)).create(createInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const employee = { ...manager(1), user: { ...manager(1).user!, accountRole: "employee" as const } };
    await expect(operationsRouter.createCaller(employee).destinations()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(f.writes).toHaveLength(0);
  });
  it("only destination manager receives a transfer, with no new purchase or sale", async () => {
    const f = fixture(); openMovement(f, { kind: "transfer", destinationBranchId: 2, expectedAmountHalala: null });
    await expect(operationsRouter.createCaller(manager(1)).receive({ movementId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(operationsRouter.createCaller(manager(2)).receive({ movementId: 1, reason: "received" })).resolves.toMatchObject({ status: "received", duplicate: false });
    expect(f.tables.inventoryDevices[0]).toMatchObject({ branchId: 2, status: "available" });
    expect(f.tables.sales).toHaveLength(0); expect(f.tables.purchases).toHaveLength(0);
    await expect(operationsRouter.createCaller(manager(2)).receive({ movementId: 1 })).resolves.toMatchObject({ duplicate: true });
  });
  it("allows destinations without source-branch management, but exposes no inactive branches", async () => {
    fixture();
    await expect(operationsRouter.createCaller(manager(1)).destinations()).resolves.toEqual([{ id: 1, name: "One", code: "ONE" }, { id: 2, name: "Two", code: "TWO" }]);
  });
  it("restricts detail to the source or destination manager and omits identity numbers/hashes", async () => {
    const f = fixture(); openMovement(f, { destinationBranchId: 2, kind: "transfer", expectedAmountHalala: null });
    const result = await operationsRouter.createCaller(manager(2)).detail({ movementId: 1 });
    expect(result).toMatchObject({ id: 1, company: "Fixture", employeeName: "Fixture Manager", destinationBranchName: "Two" });
    expect(result).not.toHaveProperty("requestHash"); expect(JSON.stringify(result)).not.toContain("must-not-leak");
    f.tables.deviceMovements[0].destinationBranchId = null;
    await expect(operationsRouter.createCaller(manager(2)).detail({ movementId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("returns an exact total and explicit pagination, with payment evidence but no request hashes", async () => {
    const f = fixture(); openMovement(f); collected(f, 400, "recorded");
    f.tables.deviceMovements.push({ ...f.tables.deviceMovements[0], id: 2, requestId: "movement-fixture-002" });
    const page = await operationsRouter.createCaller(ctx).list({ branchId: 1, limit: 1, offset: 1 });
    expect(page).toMatchObject({ total: 2, limit: 1, offset: 1 });
    expect(page.items).toHaveLength(1); expect(page.items[0].id).toBe(1);
    expect(page.items[0]).toMatchObject({ collectedHalala: 400, confirmedHalala: 0, remainingHalala: 600 });
    expect(page.items[0].payments[0]).not.toHaveProperty("requestHash");
    expect((await operationsRouter.createCaller(manager(2)).list({})).total).toBe(0);
  });
});

describe("collection, manual confirmation and atomic sale finalization", () => {
  it("records partial cash now, rejects overpayment and deduplicates request IDs", async () => {
    const f = fixture(); openMovement(f); const caller = operationsRouter.createCaller(ctx);
    const input = { requestId: "fixture-payment-001", movementId: 1, method: "cash" as const, amountHalala: 400 };
    await expect(caller.recordPayment(input)).resolves.toMatchObject({ paymentId: 1, status: "recorded", duplicate: false });
    await expect(caller.recordPayment(input)).resolves.toMatchObject({ paymentId: 1, duplicate: true });
    await expect(caller.recordPayment({ ...input, requestId: "fixture-payment-002", amountHalala: 601 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(f.tables.movementPayments).toHaveLength(1); expect(f.tables.sales).toHaveLength(0);
    const preview = await cashDeskRouter.createCaller(ctx).preview({ branchId: 1, date });
    expect(preview).toMatchObject({ openingHalala: null, expectedHalala: null, cashMovementCollectionsHalala: 400 });
  });
  it("does not permit provider claims, and requires a separate manual action before finalizing", async () => {
    const f = fixture(); openMovement(f); collected(f, 1000, "recorded"); const caller = operationsRouter.createCaller(ctx);
    await expect(caller.recordPayment({ requestId: "fixture-provider", movementId: 1, method: "card", amountHalala: 1, status: "provider_confirmed" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.finalizeSale({ movementId: 1, reason: "finalize" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(caller.confirmPayment({ paymentId: 1, reference: "manual-proof", reason: "manager reviewed" })).resolves.toMatchObject({ status: "manual_confirmed" });
    expect(f.tables.movementPayments[0]).toMatchObject({ status: "manual_confirmed", confirmedBy: 7, reference: "manual-proof" });
    expect(f.tables.auditEvents.some(r => r.action === "manual_confirmed")).toBe(true);
  });
  it("creates exactly one sale/item/payment transaction, with historical cost and stable retry", async () => {
    const f = fixture(); openMovement(f); collected(f); f.tables.inventoryDevices[0].costHalala = 999;
    const caller = operationsRouter.createCaller(ctx);
    await expect(caller.finalizeSale({ movementId: 1, reason: "manager approval" })).resolves.toMatchObject({ saleId: 1, duplicate: false });
    await expect(caller.finalizeSale({ movementId: 1, reason: "retry" })).resolves.toMatchObject({ saleId: 1, duplicate: true });
    expect(f.tables.sales).toHaveLength(1); expect(f.tables.saleItems).toHaveLength(1); expect(f.tables.payments).toHaveLength(1);
    expect(f.tables.saleItems[0].costHalala).toBe(500); expect(f.tables.inventoryDevices[0].status).toBe("sold");
    expect(f.tables.deviceMovements[0]).toMatchObject({ status: "sold", saleId: 1 });
    expect(f.locks).toContain("deviceMovements"); expect(f.locks).toContain("inventoryDevices");
    await expect(operationsRouter.createCaller(manager(2)).finalizeSale({ movementId: 1, reason: "unauthorized retry" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const preview = await cashDeskRouter.createCaller(ctx).preview({ branchId: 1, date });
    expect(preview).toMatchObject({ cashSalesHalala: 0, cashMovementCollectionsHalala: 1000 });
  });
  it("rejects unpaid and below-cost sales unless the authorized manager supplies a reason", async () => {
    const f = fixture(); openMovement(f, { expectedAmountHalala: 400 }); const caller = operationsRouter.createCaller(ctx);
    await expect(caller.finalizeSale({ movementId: 1, reason: "unpaid" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    collected(f, 400);
    await expect(caller.finalizeSale({ movementId: 1, reason: "discount" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.finalizeSale({ movementId: 1, reason: "approved", belowCostReason: "damaged packaging" })).resolves.toMatchObject({ saleId: 1 });
  });
  it("rolls back all domain writes if the sale payment write fails", async () => {
    const f = fixture(); openMovement(f); collected(f); f.reject("payments");
    await expect(operationsRouter.createCaller(ctx).finalizeSale({ movementId: 1, reason: "fixture" })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(f.tables.sales).toHaveLength(0); expect(f.tables.saleItems).toHaveLength(0);
    expect(f.tables.inventoryDevices[0].status).toBe("reserved"); expect(f.tables.deviceMovements[0].saleId).toBeNull();
    f.reject("");
    await expect(operationsRouter.createCaller(ctx).finalizeSale({ movementId: 1, reason: "fixture" })).resolves.toMatchObject({ saleId: 1, duplicate: false });
    expect(f.tables.sales).toHaveLength(1); expect(f.tables.saleItems).toHaveLength(1); expect(f.tables.payments).toHaveLength(1);
  });
});

describe("refund reconciliation and immutable daily closings", () => {
  it("does not drop collections on return; requires exact confirmed, linked refunds", async () => {
    const f = fixture(); openMovement(f); collected(f, 400, "recorded");
    const caller = operationsRouter.createCaller(ctx), cash = cashDeskRouter.createCaller(ctx);
    await expect(caller.returnDevice({ movementId: 1, reason: "physical return" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await cash.open({ branchId: 1, date, openingHalala: 0 });
    const input = { requestId: "fixture-refund-001", branchId: 1, date, category: "refund" as const, method: "cash" as const, amountHalala: 400, movementId: 1, reason: "actual refund" };
    await expect(cash.entry(input)).rejects.toMatchObject({ code: "CONFLICT" });
    await caller.confirmPayment({ paymentId: 1, reference: "reviewed", reason: "receipt verified" });
    await expect(cash.entry({ ...input, amountHalala: 401 })).rejects.toMatchObject({ code: "CONFLICT" });
    await cash.entry(input); await expect(cash.entry(input)).resolves.toMatchObject({ duplicate: true });
    await expect(caller.returnDevice({ movementId: 1, reason: "refunded and returned" })).resolves.toMatchObject({ status: "returned" });
    expect(f.tables.movementPayments).toHaveLength(1); expect(f.tables.inventoryDevices[0].status).toBe("available");
    expect(await cash.preview({ branchId: 1, date })).toMatchObject({ cashMovementCollectionsHalala: 400, cashRefundsHalala: 400, expectedHalala: 0 });
  });
  it("requires explicit opening; permits zero; late receipts flag snapshots without mutation", async () => {
    const f = fixture(); const cash = cashDeskRouter.createCaller(ctx);
    await expect(cash.close({ branchId: 1, date, countedHalala: 0 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await cash.open({ branchId: 1, date, openingHalala: 0 });
    const closed = await cash.close({ branchId: 1, date, countedHalala: 0, note: "first" });
    expect(closed.preview).toMatchObject({ openingHalala: 0, expectedHalala: 0, countedHalala: 0, varianceHalala: 0, needsReview: false });
    const firstSnapshot = { ...f.tables.cashClosings[0] };
    // Legacy offline receipt arriving after closing must not be blocked forever.
    f.tables.sales.push({ id: 99, branchId: 1, soldAt: now, status: "completed" });
    f.tables.payments.push({ id: 99, saleId: 99, method: "cash", status: "completed", amountHalala: 200 });
    const late = await cash.preview({ branchId: 1, date });
    expect(late).toMatchObject({ expectedHalala: 200, countedHalala: 0, varianceHalala: 0, needsReview: true });
    expect(late.latestClosing).toMatchObject({ expectedHalala: 0, countedHalala: 0 });
    expect(f.tables.cashClosings[0]).toEqual(firstSnapshot);
    await cash.reopen({ branchId: 1, date, reason: "late sync review" });
    const second = await cash.close({ branchId: 1, date, countedHalala: 190, note: "recount" });
    expect(second.preview).toMatchObject({ expectedHalala: 200, varianceHalala: -10, needsReview: false });
    expect(f.tables.cashClosings).toHaveLength(2); expect(f.tables.cashClosings[0]).toEqual(firstSnapshot);
    expect(f.writes.filter(w => w.table === "cashClosings" && w.kind !== "insert")).toHaveLength(0);
    expect(f.tables.auditEvents.some(r => r.action === "reopened" && r.details.includes("late sync review"))).toBe(true);
  });
  it("cash purchases exclude trade-ins; stock returns alone do not refund cash", async () => {
    const f = fixture(); const cash = cashDeskRouter.createCaller(ctx);
    f.tables.sales.push({ id: 10, branchId: 1, soldAt: now, status: "returned" });
    f.tables.payments.push({ id: 1, saleId: 10, method: "cash", status: "completed", amountHalala: 1000 });
    f.tables.purchases.push({ id: 1, branchId: 1, purchasedAt: now, status: "completed", paymentMethod: "other", costHalala: 900 }, { id: 2, branchId: 1, purchasedAt: now, status: "completed", paymentMethod: "cash", costHalala: 100 });
    await cash.open({ branchId: 1, date, openingHalala: 0 });
    expect(await cash.preview({ branchId: 1, date })).toMatchObject({ cashSalesHalala: 1000, cashPurchasesHalala: 100, cashRefundsHalala: 0, expectedHalala: 900 });
  });
  it("fails explicitly rather than returning a silently truncated cash total", async () => {
    const f = fixture();
    f.tables.sales.push({ id: 1, branchId: 1, soldAt: now, status: "completed" });
    f.tables.payments = Array.from({ length: 10001 }, (_, i) => ({ id: i + 1, saleId: 1, method: "cash", status: "completed", amountHalala: 1 }));
    await expect(cashDeskRouter.createCaller(ctx).preview({ branchId: 1, date })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("10000") });
    expect(f.writes).toHaveLength(0);
  });
});
