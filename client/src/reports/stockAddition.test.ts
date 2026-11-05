import { describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import {
  hashQueuedPayload,
  stockQueueId,
} from "../inventory/offlineFingerprint";
import { queuedOperationHasImei } from "../lib/imei";
import { stockAdditionInput } from "../../../shared/stockAddition";
import { StockAdditions } from "./Transactions";
import { createReportWorkbook } from "./exportReport";
import { buildReport } from "../../../server/reporting/calculations";
import { resolveReportRange } from "../../../server/reporting/dates";
import { acceptsReport } from "./snapshot";
Object.defineProperty(globalThis, "crypto", {
  value: webcrypto,
  configurable: true,
});
const payload = {
  transactionId: "fixture-stock-001",
  branchId: 1,
  imei: "352099001234567",
  company: "Fixture",
  model: "Phone",
  capacity: "128GB",
  color: "Black",
  condition: "new" as const,
  costHalala: 180000,
  addedAt: new Date("2026-11-03T09:00:00Z"),
  reason: "Fixture paid inventory",
  payments: [
    { method: "cash" as const, amountHalala: 100000 },
    { method: "bank_transfer" as const, amountHalala: 80000 },
  ],
  status: "pending_sync" as const,
};
function reportFixture() {
  return buildReport(
    {
      branches: [{ id: 1, name: "One", code: "ONE" }],
      sales: [],
      purchases: [],
      returns: [],
      currentOpen: [],
      movementHistory: [],
      periodReceipts: [],
      cash: [],
      inventoryCurrent: [],
      stockAdditions: [
        {
          ...payload,
          id: 1,
          source: "stockAddition",
          deviceId: 1,
          createdBy: 7,
          employeeName: "Fixture employee",
          branchName: "One",
          addedAt: payload.addedAt.toISOString(),
          date: "2026-11-03",
          suggestedPriceHalala: null,
          payments: payload.payments.map((p, i) => ({ ...p, id: i + 1 })),
        },
      ],
    },
    { from: "2026-11-03", to: "2026-11-03" },
    resolveReportRange("2026-11-03", "2026-11-03")
  );
}
describe("stock addition local payload and UI report", () => {
  it("fingerprint survives date JSON roundtrip and transport status while segregating user/branch/content", async () => {
    const hash = await hashQueuedPayload("stockAddition", payload, 7);
    expect(
      await hashQueuedPayload(
        "stockAddition",
        JSON.parse(JSON.stringify(payload)),
        7
      )
    ).toBe(hash);
    expect(
      await hashQueuedPayload(
        "stockAddition",
        { ...payload, status: "completed" },
        7
      )
    ).toBe(hash);
    expect(await hashQueuedPayload("stockAddition", payload, 8)).not.toBe(hash);
    expect(
      await hashQueuedPayload("stockAddition", { ...payload, branchId: 2 }, 7)
    ).not.toBe(hash);
    expect(
      await hashQueuedPayload(
        "stockAddition",
        { ...payload, reason: "different" },
        7
      )
    ).not.toBe(hash);
  });
  it("opaque stock queue ID is stable per user/IMEI and valid UUID for conflict reporting", async () => {
    const id = await stockQueueId(payload.imei, 7);
    expect(await stockQueueId(payload.imei, 7)).toBe(id);
    expect(await stockQueueId(payload.imei, 8)).not.toBe(id);
    expect(id).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/
    );
    expect(id).not.toContain(payload.imei);
  });
  it("blocks known queued stock IMEI alongside old sale/purchase reservation checks", () => {
    expect(queuedOperationHasImei("stockAddition", payload, payload.imei)).toBe(
      true
    );
    expect(queuedOperationHasImei("purchase", payload, payload.imei)).toBe(
      true
    );
    expect(
      queuedOperationHasImei(
        "sale",
        { items: [{ imei: payload.imei }] },
        payload.imei
      )
    ).toBe(true);
    expect(
      queuedOperationHasImei("stockAddition", payload, "352099001234568")
    ).toBe(false);
  });
  it("deterministic schema blocks incomplete/split mismatch after assistant or camera drafts", () => {
    expect(stockAdditionInput.safeParse(payload).success).toBe(true);
    expect(
      stockAdditionInput.safeParse({ ...payload, color: "" }).success
    ).toBe(false);
    expect(
      stockAdditionInput.safeParse({
        ...payload,
        payments: [{ method: "cash", amountHalala: 179999 }],
      }).success
    ).toBe(false);
  });
  it("manager report shows separate stock addition payment detail and banking classification", () => {
    const html = renderToStaticMarkup(
      React.createElement(StockAdditions, { report: reportFixture() })
    );
    expect(html).toContain("إضافة مخزون — حركة مستقلة");
    expect(html).toContain(payload.imei);
    expect(html).toContain("مصروف مخزون بنكي");
    expect(html).toContain("تفاصيل 2 دفعة");
  });
  it("XLSX separates stock source and payments while cost appears once, with no sale/purchase revenue", async () => {
    const report = reportFixture();
    const workbook = await createReportWorkbook(report);
    const sheet = workbook.getWorksheet("إضافة مخزون")!;
    expect(sheet).toBeDefined();
    const values: unknown[][] = [];
    sheet.eachRow(row => values.push(row.values as unknown[]));
    const rows = values.filter(row => row.includes(payload.transactionId));
    expect(rows).toHaveLength(2);
    expect(rows.flat().filter(v => v === 1800)).toHaveLength(1);
    expect(rows.flat()).toContain(1000);
    expect(rows.flat()).toContain(800);
    expect(report.summary.purchaseCostHalala).toBe(0);
    expect(report.summary.grossSalesHalala).toBe(0);
  });
  it("rejects a cached report with a stock addition outside the selected authorized branch", () => {
    const report = reportFixture();
    expect(
      acceptsReport(
        report,
        { from: "2026-11-03", to: "2026-11-03", branchId: 1 },
        [1]
      )
    ).toBe(true);
    report.stockAdditions![0].branchId = 2;
    expect(
      acceptsReport(
        report,
        { from: "2026-11-03", to: "2026-11-03", branchId: 1 },
        [1]
      )
    ).toBe(false);
  });
});
