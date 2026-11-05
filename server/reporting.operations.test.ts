import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { ReportSale } from "../shared/reporting";
import type { CashPreviewResult } from "./operations/contracts";
import type { OperationsExecutor } from "./operations/common";
vi.mock("./operations/cash", () => ({ previewCashDay: vi.fn() }));
import { previewCashDay } from "./operations/cash";
import { readOperationalRecords } from "./reporting/operations";
import { resolveReportRange } from "./reporting/dates";

const range = resolveReportRange("2026-11-02", "2026-11-03");
const now = new Date("2026-11-04T12:00:00Z");
const branches = [{ id: 1, name: "فرع الاختبار", code: "T" }];
const dims = {
  company: "Apple",
  model: "iPhone",
  color: "أسود",
  capacity: "128GB",
  condition: "used",
};
const open = {
  id: 1,
  requestId: "old-pending-movement",
  deviceId: 10,
  imei: "111111111114567",
  branchId: 1,
  branchName: "فرع الاختبار",
  destinationBranchId: null,
  kind: "pending_sale",
  status: "open",
  recipientName: "جهة اختبار",
  reason: "سبب اختبار",
  dueAt: new Date("2026-01-02T10:00:00Z"),
  dispatchedAt: new Date("2026-01-01T10:00:00Z"),
  closedAt: null,
  saleId: null,
  expectedAmountHalala: 10000,
  employeeName: "مدير اختبار",
  ...dims,
};
const closed = {
  ...open,
  id: 2,
  requestId: "finalized-movement",
  deviceId: 20,
  imei: "222222222229876",
  status: "sold",
  saleId: 99,
  expectedAmountHalala: 25000,
  closedAt: new Date("2026-11-02T10:00:00Z"),
};
const collection = {
  id: 1,
  movementId: 1,
  method: "cash",
  amountHalala: 3500,
  status: "manual_confirmed",
  paidAt: new Date("2026-11-02T10:00:00Z"),
};
const historicCollection = {
  ...collection,
  id: 2,
  movementId: 2,
  amountHalala: 25000,
  paidAt: new Date("2026-10-01T10:00:00Z"),
};
function cashPreview(): CashPreviewResult {
  return {
    branchId: 1,
    date: range.to,
    cashDayId: 7,
    status: "closed",
    openingHalala: 10000,
    cashSalesHalala: 12000,
    cashPurchasesHalala: 1000,
    cashMovementCollectionsHalala: 3500,
    cashDepositsHalala: 2000,
    cashExpensesHalala: 500,
    cashRefundsHalala: 1500,
    cashWithdrawalsHalala: 500,
    expectedHalala: 24000,
    countedHalala: 22000,
    varianceHalala: -1000,
    methods: [],
    sourceFingerprint: "current",
    latestClosing: {
      id: 8,
      cashDayId: 7,
      branchId: 1,
      date: range.to,
      revision: 1,
      openingHalala: 10000,
      expectedHalala: 23000,
      countedHalala: 22000,
      varianceHalala: -1000,
      sourceFingerprint: "historic",
      snapshot: {} as any,
      closedAt: new Date("2026-11-03T20:00:00Z"),
      closedBy: 7,
      note: null,
    },
    needsReview: true,
    closings: [],
    entries: [],
    sourceCounts: {
      salesPayments: 1,
      purchases: 1,
      stockAdditions: 0,
      movementPayments: 1,
      entries: 1,
    },
    lastUpdatedAt: now,
  };
}
function database(results: unknown[][]) {
  const queries: {
    fields: Record<string, unknown>;
    filters?: unknown;
    cap?: number;
  }[] = [];
  const db = {
    select: vi.fn((fields: Record<string, unknown>) => {
      const rows = results[queries.length] ?? [];
      const record: (typeof queries)[number] = { fields };
      queries.push(record);
      const query: any = {};
      for (const method of ["from", "innerJoin", "leftJoin", "orderBy"])
        query[method] = () => query;
      query.where = (filters: unknown) => {
        record.filters = filters;
        return query;
      };
      query.limit = (cap: number) => {
        record.cap = cap;
        return query;
      };
      query.then = (
        resolve: (rows: unknown[]) => unknown,
        reject: (error: unknown) => unknown
      ) => Promise.resolve(rows).then(resolve, reject);
      return query;
    }),
  } as unknown as OperationsExecutor;
  return { db, queries };
}
const periodSales = [{ id: 99 }] as ReportSale[];
const rows = (): unknown[][] => [
  [open],
  [closed],
  [
    {
      ...collection,
      branchId: 1,
      imei: open.imei,
      movementTransactionId: open.requestId,
    },
  ],
  [closed],
  [collection, historicCollection],
  [{ movementId: 1, method: "cash", amountHalala: 1500 }],
];
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(previewCashDay).mockResolvedValue(cashPreview());
});

describe("operational report adapter (mocked, read-only)", () => {
  it("separates old current open positions, period receipts, final sale evidence and saved closing", async () => {
    const { db, queries } = database(rows());
    const data = await readOperationalRecords(
      db,
      [1],
      branches,
      periodSales,
      range,
      now
    );
    expect(data.currentOpen).toHaveLength(1);
    expect(data.currentOpen[0]).toMatchObject({
      id: 1,
      dueHalala: 10000,
      collectedHalala: 3500 - 1500,
      refundedHalala: 1500,
      balanceHalala: 10000 - 3500 + 1500,
      confirmedHalala: 3500,
      overdue: true,
    });
    expect(data.movementHistory[0].id).toBe(2);
    expect(data.periodReceipts).toHaveLength(1);
    expect(data.periodReceipts[0]).toMatchObject({
      source: "pending_sale",
      evidence: "manual_reviewed",
      amountHalala: 3500,
      date: "2026-11-02",
    });
    expect(data.finalizedSalePayments.get(99)![0]).toMatchObject({
      source: "pending_sale",
      amountHalala: 25000,
      evidence: "manual_reviewed",
      collectedAt: "2026-10-01T10:00:00.000Z",
    });
    expect(data.cash[0]).toMatchObject({
      expectedHalala: 24000,
      closingExpectedHalala: 23000,
      actualHalala: 22000,
      varianceHalala: -1000,
      needsReview: true,
      withdrawalsHalala: 500,
      refundsHalala: 1500,
      pendingCollectionsCashHalala: 3500,
    });
    expect(previewCashDay).toHaveBeenCalledWith(db, 1, "2026-11-03");
    expect(queries.every(query => query.cap === 10001)).toBe(true);
    expect(queries.flatMap(query => Object.keys(query.fields))).not.toContain(
      "requestHash"
    );
    expect(queries.flatMap(query => Object.keys(query.fields))).not.toContain(
      "reference"
    );
    const dialect = new MySqlDialect();
    const currentFilter = dialect.sqlToQuery(queries[0].filters as any);
    const periodFilter = dialect.sqlToQuery(queries[1].filters as any);
    const receiptsFilter = dialect.sqlToQuery(queries[2].filters as any);
    expect(currentFilter.sql).toContain(
      "`deviceMovements`.`destinationBranchId`"
    );
    expect(currentFilter.sql).not.toContain("`deviceMovements`.`dispatchedAt`");
    expect(periodFilter.sql).toContain("`deviceMovements`.`dispatchedAt`");
    expect(periodFilter.sql).toContain("`deviceMovements`.`closedAt`");
    expect(receiptsFilter.sql).toContain("`movementPayments`.`paidAt`");
    expect(receiptsFilter.sql).toContain("`deviceMovements`.`branchId`");
    expect(receiptsFilter.sql).not.toContain(
      "`deviceMovements`.`destinationBranchId`"
    );
  });
  it("retains full device search metadata for receipts from otherwise out-of-period movements", async () => {
    const results = rows();
    results[0] = [];
    results[1] = [];
    results[3] = [];
    // Query four retrieves the receipt parent missing from open/history/finalized sets.
    results[4] = [open];
    results[5] = [collection];
    results[6] = [];
    const data = await readOperationalRecords(
      database(results).db,
      [1],
      branches,
      periodSales,
      range,
      now
    );
    expect(data.receiptMovements[0]).toMatchObject({
      company: "Apple",
      model: "iPhone",
      transactionId: "old-pending-movement",
    });
    expect(data.periodReceipts).toHaveLength(1);
  });
  it("maps repair movements to the shared maintenance display contract", async () => {
    const results = rows();
    results[0] = [{ ...open, kind: "repair", expectedAmountHalala: null }];
    results[1] = [];
    results[2] = [];
    results[3] = [];
    results[4] = [];
    results[5] = [];
    const data = await readOperationalRecords(
      database(results).db,
      [1],
      branches,
      periodSales,
      range,
      now
    );
    expect(data.currentOpen[0]).toMatchObject({
      kind: "maintenance",
      dueHalala: 0,
      balanceHalala: 0,
    });
  });
  it("fails explicitly rather than truncating a large open position list", async () => {
    const results = rows();
    results[0] = Array.from({ length: 10001 }, () => open);
    await expect(
      readOperationalRecords(
        database(results).db,
        [1],
        branches,
        periodSales,
        range,
        now
      )
    ).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("الحركات المفتوحة"),
    });
  });
  it("propagates cash source errors, never fabricating an unopened/zero day", async () => {
    vi.mocked(previewCashDay).mockRejectedValueOnce(
      new Error("cash unavailable")
    );
    await expect(
      readOperationalRecords(
        database(rows()).db,
        [1],
        branches,
        periodSales,
        range,
        now
      )
    ).rejects.toThrow("cash unavailable");
  });
});
