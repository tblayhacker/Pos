import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { resolveReportRange } from "./reporting/dates";
import {
  assertBounded,
  readTradingRecords,
  type ReportReader,
} from "./reporting/repository";
import { summarize } from "./reporting/calculations";

const dims = {
  company: "Apple",
  model: "iPhone",
  color: "أسود",
  capacity: "128GB",
  condition: "used" as const,
};
const branches = [{ id: 1, name: "فرع الاختبار", code: "T" }];
const soldAt = new Date("2026-11-01T21:00:00.000Z");
const sale = {
  id: 1,
  transactionId: "invoice-fixture",
  branchId: 1,
  totalHalala: 25000,
  status: "completed",
  soldAt,
  employeeName: "موظف fixture",
};
const item1 = {
  id: 1,
  saleId: 1,
  deviceId: 10,
  imei: "111111111111111",
  unitPriceHalala: 10000,
  costHalala: 6000,
  ...dims,
};
const item2 = {
  id: 2,
  saleId: 1,
  deviceId: 20,
  imei: "222222222222222",
  unitPriceHalala: 20000,
  costHalala: 12000,
  ...dims,
};
const purchase = {
  id: 1,
  transactionId: "invoice-fixture.tradein",
  branchId: 1,
  deviceId: 30,
  imei: "333333333333333",
  costHalala: 5000,
  paymentMethod: "other",
  status: "completed",
  purchasedAt: soldAt,
  employeeName: "موظف fixture",
  ...dims,
};
const returned = {
  id: 1,
  saleId: 99,
  saleItemId: 77,
  deviceId: 40,
  imei: "444444444444444",
  branchId: 1,
  returnedAt: new Date("2026-11-02T20:59:59.999Z"),
  disposition: "restock",
  employeeName: "مدير fixture",
  transactionId: "outside-period-sale",
  unitPriceHalala: 8000,
  costHalala: 6000,
  ...dims,
};
const validRows = (): unknown[][] => [
  [sale],
  [item1, item2],
  [
    {
      id: 1,
      saleId: 1,
      method: "cash",
      amountHalala: 10000,
      status: "completed",
    },
    {
      id: 2,
      saleId: 1,
      method: "card",
      amountHalala: 15000,
      status: "pending",
    },
  ],
  [purchase],
  [returned],
  [
    {
      branchId: 1,
      availableDevices: 4,
      availableCostHalala: 999999,
      reservedDevices: 2,
      reservedCostHalala: 888888,
    },
  ],
];
function database(results: unknown[][]) {
  const queries: {
    fields: Record<string, unknown>;
    filters?: unknown;
    cap?: number;
  }[] = [];
  const select = vi.fn((fields: Record<string, unknown>) => {
    const rows = results[queries.length] ?? [];
    const record: (typeof queries)[number] = { fields };
    queries.push(record);
    const query: Record<string, any> = {};
    for (const method of [
      "from",
      "innerJoin",
      "leftJoin",
      "groupBy",
      "orderBy",
    ])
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
  });
  return { db: { select } as unknown as ReportReader, queries };
}
const range = resolveReportRange("2026-11-02", "2026-11-02");

describe("bounded authorized reporting repository (mocked, no DB writes)", () => {
  it("uses historical item costs, full invoice payments and return-created timestamps", async () => {
    const { db, queries } = database(validRows());
    const records = await readTradingRecords(db, [1], branches, range);
    expect(records.sales[0]).toMatchObject({
      grossHalala: 30000,
      costHalala: 18000,
      dueHalala: 25000,
      tradeInCreditHalala: 5000,
      recordedPaymentHalala: 25000,
      pendingPaymentHalala: 15000,
      employeeName: "موظف fixture",
    });
    expect(records.sales[0].items[0]).toMatchObject({
      company: "Apple",
      model: "iPhone",
      capacity: "128GB",
      condition: "used",
      unitPriceHalala: 10000,
      costHalala: 6000,
      grossProfitHalala: 4000,
    });
    expect(records.returns[0]).toMatchObject({
      date: "2026-11-02",
      saleId: 99,
      unitPriceHalala: 8000,
      costHalala: 6000,
      cashRefundRecorded: false,
    });
    expect(records.purchases[0]).toMatchObject({
      isTradeIn: true,
      paymentMethod: "other",
      costHalala: 5000,
    });
    expect(records.purchases[0].paymentLabel).toContain("استبدال");
    expect(
      summarize(records.sales, records.purchases, records.returns)
    ).toMatchObject({
      devicesSold: 2,
      salesCount: 1,
      grossSalesHalala: 30000,
      netSalesHalala: 30000 - 8000,
    });
    expect(queries.slice(0, 5).every(query => query.cap === 10001)).toBe(true);
    expect(queries.every(query => Object.keys(query.fields).length > 0)).toBe(
      true
    );
    expect(queries.flatMap(query => Object.keys(query.fields))).not.toContain(
      "identityNumber"
    );
    expect(queries.flatMap(query => Object.keys(query.fields))).not.toContain(
      "customerId"
    );
    expect(queries.flatMap(query => Object.keys(query.fields))).not.toContain(
      "personName"
    );
    const dialect = new MySqlDialect();
    const saleFilter = dialect.sqlToQuery(queries[0].filters as any);
    const returnFilter = dialect.sqlToQuery(queries[4].filters as any);
    expect(saleFilter.sql).toContain("`sales`.`branchId`");
    expect(saleFilter.sql).toContain("`sales`.`soldAt`");
    expect(returnFilter.sql).toContain("`returns`.`createdAt`");
    expect(returnFilter.sql).not.toContain("`sales`.`soldAt`");
    expect(saleFilter.params).toContain("2026-11-01 21:00:00.000");
    expect(saleFilter.params).toContain("2026-11-02 21:00:00.000");
  });
  it("returns an explicit empty result only when the authorized branch scope is genuinely empty", async () => {
    const { db, queries } = database([]);
    expect(await readTradingRecords(db, [], [], range)).toEqual({
      sales: [],
      purchases: [],
      returns: [],
      inventoryCurrent: [],
    });
    expect(queries).toEqual([]);
  });
  it("fails before aggregation when any stream exceeds cap (never silently truncated)", async () => {
    const results = validRows();
    results[1] = Array.from({ length: 10001 }, () => item1);
    const { db } = database(results);
    await expect(
      readTradingRecords(db, [1], branches, range)
    ).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("ضيّق الفترة"),
    });
    expect(() => assertBounded(Array(10000), "test")).not.toThrow();
    expect(() => assertBounded(Array(10001), "test")).toThrow("مبتور");
  });
  it("does not turn missing item/device/return joins into zero figures", async () => {
    const noItems = validRows();
    noItems[1] = [];
    await expect(
      readTradingRecords(database(noItems).db, [1], branches, range)
    ).rejects.toThrow("بلا بنود");
    const badDevice = validRows();
    badDevice[1] = [{ ...item1, company: null }];
    await expect(
      readTradingRecords(database(badDevice).db, [1], branches, range)
    ).rejects.toThrow("غير مكتملة");
    const badReturn = validRows();
    badReturn[4] = [{ ...returned, costHalala: null }];
    await expect(
      readTradingRecords(database(badReturn).db, [1], branches, range)
    ).rejects.toThrow("ببند بيع كامل");
  });
  it("fails inconsistent invoice accounting instead of masking negative trade-in credit", async () => {
    const results = validRows();
    results[0] = [{ ...sale, totalHalala: 40000 }];
    await expect(
      readTradingRecords(database(results).db, [1], branches, range)
    ).rejects.toThrow("يتجاوز أسعار بنودها");
  });
});
