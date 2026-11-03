import { describe, expect, it } from "vitest";
import type {
  ReportCashSummary,
  ReportDevice,
  ReportMovement,
  ReportPayment,
  ReportPurchase,
  ReportReturn,
  ReportSale,
} from "../shared/reporting";
import {
  buildReport,
  isTradeInPurchase,
  paymentBreakdown,
  purchasePaymentLabel,
  summarize,
  type ReportRecords,
} from "./reporting/calculations";
import { resolveReportRange } from "./reporting/dates";
import {
  attachFinalizedPaymentEvidence,
  reportMovementPayment,
} from "./reporting/operations";

const device: ReportDevice = {
  deviceId: 1,
  imei: "111111111114567",
  company: "Apple",
  model: "iPhone 16",
  color: "أسود",
  capacity: "256GB",
  condition: "used",
};
function payment(overrides: Partial<ReportPayment> = {}): ReportPayment {
  return {
    id: 1,
    method: "cash",
    amountHalala: 10000,
    status: "completed",
    evidence: "recorded",
    source: "sale",
    collectedAt: null,
    ...overrides,
  };
}
function sale(overrides: Partial<ReportSale> = {}): ReportSale {
  return {
    id: 1,
    transactionId: "sale-invoice-1",
    branchId: 1,
    branchName: "فرع أول",
    soldAt: "2026-11-01T22:00:00.000Z",
    date: "2026-11-02",
    employeeName: "موظف الاختبار",
    status: "completed",
    items: [
      {
        ...device,
        id: 11,
        unitPriceHalala: 10000,
        costHalala: 6000,
        grossProfitHalala: 4000,
      },
      {
        ...device,
        id: 12,
        deviceId: 2,
        imei: "222222222229876",
        unitPriceHalala: 20000,
        costHalala: 12000,
        grossProfitHalala: 8000,
      },
    ],
    payments: [
      payment(),
      payment({
        id: 2,
        method: "card",
        amountHalala: 15000,
        status: "pending",
      }),
    ],
    grossHalala: 10000 + 20000,
    costHalala: 6000 + 12000,
    grossProfitHalala: 10000 + 20000 - (6000 + 12000),
    dueHalala: 25000,
    tradeInCreditHalala: 5000,
    recordedPaymentHalala: 25000,
    pendingPaymentHalala: 15000,
    ...overrides,
  };
}
function purchase(overrides: Partial<ReportPurchase> = {}): ReportPurchase {
  return {
    ...device,
    id: 1,
    transactionId: "sale-invoice-1.tradein",
    branchId: 1,
    branchName: "فرع أول",
    purchasedAt: "2026-11-02T10:00:00Z",
    date: "2026-11-02",
    employeeName: "موظف الاختبار",
    costHalala: 5000,
    paymentMethod: "other",
    paymentLabel: "استبدال — رصيد غير نقدي",
    isTradeIn: true,
    status: "completed",
    ...overrides,
  };
}
function returned(overrides: Partial<ReportReturn> = {}): ReportReturn {
  return {
    ...device,
    id: 1,
    saleId: 90,
    saleItemId: 91,
    transactionId: "old-sale-outside-period",
    branchId: 2,
    branchName: "فرع ثان",
    returnedAt: "2026-11-03T10:00:00Z",
    date: "2026-11-03",
    employeeName: "مدير الاختبار",
    disposition: "restock",
    unitPriceHalala: 8000,
    costHalala: 6000,
    grossProfitReversalHalala: 2000,
    cashRefundRecorded: false,
    ...overrides,
  };
}
function movement(overrides: Partial<ReportMovement> = {}): ReportMovement {
  return {
    ...device,
    id: 1,
    transactionId: "movement-old-open",
    branchId: 1,
    branchName: "فرع أول",
    destinationBranchId: null,
    kind: "pending_sale",
    status: "open",
    recipient: "جهة الاختبار",
    reason: "عهدة اختبار معزولة",
    employeeName: "مدير الاختبار",
    dispatchedAt: "2025-01-01T09:00:00Z",
    expectedReturnAt: "2025-01-02T09:00:00Z",
    resolvedAt: null,
    overdue: true,
    dueHalala: 10000,
    collectedHalala: 2000,
    confirmedHalala: 3500,
    refundedHalala: 1500,
    balanceHalala: 8000,
    ...overrides,
  };
}
function cash(overrides: Partial<ReportCashSummary> = {}): ReportCashSummary {
  return {
    branchId: 1,
    branchName: "فرع أول",
    date: "2026-11-03",
    openingHalala: null,
    salesCashHalala: 10000,
    purchasesCashHalala: 0,
    pendingCollectionsCashHalala: 3500,
    otherReceiptsHalala: 0,
    expensesHalala: 0,
    withdrawalsHalala: 0,
    refundsHalala: 1500,
    expectedHalala: null,
    closingExpectedHalala: null,
    actualHalala: null,
    varianceHalala: null,
    status: "not_opened",
    closingId: null,
    closedAt: null,
    needsReview: false,
    ...overrides,
  };
}
function records(overrides: Partial<ReportRecords> = {}): ReportRecords {
  return {
    branches: [
      { id: 1, name: "فرع أول", code: "A" },
      { id: 2, name: "فرع ثان", code: "B" },
    ],
    sales: [sale()],
    purchases: [purchase()],
    returns: [returned()],
    currentOpen: [movement()],
    movementHistory: [],
    periodReceipts: [],
    inventoryCurrent: [
      {
        branchId: 1,
        availableDevices: 20,
        availableCostHalala: 990000,
        reservedDevices: 1,
        reservedCostHalala: 4000,
      },
    ],
    cash: [cash()],
    ...overrides,
  };
}
const input = { from: "2026-11-02", to: "2026-11-03" };
const range = resolveReportRange(input.from, input.to);
const now = new Date("2026-11-04T12:00:00Z");

describe("financial reporting without multiplying invoice payments", () => {
  it("separates gross, historic cost, trade-in, due and split invoice payments", () => {
    const report = buildReport(records(), input, range, now);
    expect(report.summary).toMatchObject({
      salesCount: 1,
      devicesSold: 2,
      purchasesCount: 1,
      returnsCount: 1,
      grossSalesHalala: 10000 + 20000,
      salesCostHalala: 6000 + 12000,
      dueHalala: 25000,
      tradeInCreditHalala: 5000,
      purchaseCostHalala: 5000,
      tradeInPurchaseCostHalala: 5000,
      netSalesHalala: 10000 + 20000 - 8000,
      adjustedGrossProfitHalala: 10000 + 20000 - (6000 + 12000) - (8000 - 6000),
    });
    expect(
      report.paymentBreakdown.reduce((sum, row) => sum + row.recordedHalala, 0)
    ).toBe(25000);
    expect(report.sales[0].payments).toHaveLength(2);
    expect(report.sales[0].items).toHaveLength(2);
    expect(
      report.paymentBreakdown.find(row => row.method === "cash")!.recordedHalala
    ).toBe(10000);
    expect(
      report.paymentBreakdown.find(row => row.method === "card")!.pendingHalala
    ).toBe(15000);
    expect(
      report.paymentBreakdown.every(row => row.providerConfirmedHalala === 0)
    ).toBe(true);
    expect(report.inventoryCurrent[0].availableCostHalala).toBe(990000);
    expect(report.summary.salesCostHalala).not.toBe(
      report.inventoryCurrent[0].availableCostHalala
    );
  });
  it("attributes returns to the return day even when the original sale is outside period", () => {
    const report = buildReport(records(), input, range, now);
    expect(
      report.dailySeries.find(day => day.date === "2026-11-02")!.summary
        .netSalesHalala
    ).toBe(30000);
    expect(
      report.dailySeries.find(day => day.date === "2026-11-03")!.summary
        .netSalesHalala
    ).toBe(-8000);
    expect(
      report.branchSummaries.find(branch => branch.id === 2)!.summary
    ).toMatchObject({
      salesCount: 0,
      returnsCount: 1,
      netSalesHalala: -8000,
      adjustedGrossProfitHalala: -(8000 - 6000),
    });
    expect(report.returns[0].cashRefundRecorded).toBe(false);
  });
  it("includes pending_sync separately without equating it to provider settlement", () => {
    const summary = summarize(
      [sale({ status: "pending_sync" })],
      [purchase({ status: "pending_sync" })],
      []
    );
    expect(summary).toMatchObject({
      salesCount: 1,
      pendingSyncSalesCount: 1,
      purchasesCount: 1,
      pendingSyncPurchasesCount: 1,
    });
    const report = buildReport(
      records({ sales: [sale({ status: "pending_sync" })] }),
      input,
      range,
      now
    );
    expect(
      report.insights.some(insight => insight.id === "pending-sync-1")
    ).toBe(true);
  });
  it("marks .tradein / explicitly identified exchanges noncash, not every other purchase", () => {
    expect(isTradeInPurchase("invoice.tradein", "other")).toBe(true);
    expect(purchasePaymentLabel("invoice.tradein", "other")).toContain(
      "استبدال"
    );
    expect(isTradeInPurchase("ordinary-purchase", "other")).toBe(false);
    expect(purchasePaymentLabel("ordinary-purchase", "other")).toBe("أخرى");
    expect(isTradeInPurchase("ordinary-purchase", "tradein")).toBe(true);
  });
  it("never interprets legacy completed external payments as provider or manual review", () => {
    const rows = paymentBreakdown([
      payment({ method: "card", amountHalala: 12345, status: "completed" }),
    ]);
    expect(rows.find(row => row.method === "card")).toMatchObject({
      recordedHalala: 12345,
      completedHalala: 12345,
      manualReviewedHalala: 0,
      providerConfirmedHalala: 0,
      unresolvedHalala: 12345,
    });
    const report = buildReport(
      records({
        sales: [
          sale({
            payments: [payment({ method: "card", status: "completed" })],
          }),
        ],
      }),
      input,
      range,
      now
    );
    expect(
      report.insights.find(insight => insight.id === "unresolved-sale-1")!
        .target
    ).toMatchObject({
      tab: "payments",
      branchId: 1,
      saleId: 1,
      imei: device.imei,
    });
  });
  it("distinguishes explicit manual review, stored provider evidence, failed and pending", () => {
    const rows = paymentBreakdown([
      payment({ amountHalala: 100, evidence: "manual_reviewed" }),
      payment({ amountHalala: 200, evidence: "provider_confirmed" }),
      payment({ amountHalala: 300, status: "pending" }),
      payment({ amountHalala: 400, status: "failed" }),
    ]);
    expect(rows.find(row => row.method === "cash")).toMatchObject({
      recordedHalala: 100 + 200 + 300,
      completedHalala: 100 + 200,
      pendingHalala: 300,
      failedHalala: 400,
      manualReviewedHalala: 100,
      providerConfirmedHalala: 200,
      unresolvedHalala: 300,
    });
  });
});

describe("search, current snapshots and factual narrative", () => {
  it("matches Arabic IMEI digits, keeping the entire invoice and its payments once", () => {
    const report = buildReport(
      records(),
      { ...input, search: "٤٥٦٧" },
      range,
      now
    );
    expect(report.sales).toHaveLength(1);
    expect(report.sales[0].items).toHaveLength(2);
    expect(report.summary.grossSalesHalala).toBe(30000);
    expect(
      report.paymentBreakdown.reduce((sum, row) => sum + row.recordedHalala, 0)
    ).toBe(25000);
  });
  it("treats LIKE symbols literally and does not invent zero current stock/cash after search", () => {
    const report = buildReport(
      records(),
      { ...input, search: "%_" },
      range,
      now
    );
    expect(report.sales).toEqual([]);
    expect(report.summary.salesCount).toBe(0);
    expect(report.inventoryCurrent).toEqual(records().inventoryCurrent);
    expect(report.cash.branches[0].openingHalala).toBeNull();
    expect(report.cash.branches[0].expectedHalala).toBeNull();
    expect(report.cash.scope).toBe("branch_day_unfiltered");
  });
  it("shows old open movements as current balances, not period dispatch history", () => {
    const report = buildReport(records(), input, range, now);
    expect(report.movements.currentOpenTotal).toBe(1);
    expect(report.movements.history).toEqual([]);
    expect(report.movements).toMatchObject({
      currentPendingDueHalala: 10000,
      currentPendingCollectedHalala: 2000,
      currentPendingRefundedHalala: 1500,
      currentPendingBalanceHalala: 8000,
    });
    expect(
      report.insights.find(insight => insight.id === "overdue-1")!.target
    ).toMatchObject({ tab: "movements", movementId: 1, imei: device.imei });
  });
  it("alerts on an older fully collected but unreviewed current pending sale", () => {
    const report = buildReport(
      records({
        currentOpen: [
          movement({
            collectedHalala: 10000,
            refundedHalala: 0,
            confirmedHalala: 0,
            balanceHalala: 0,
          }),
        ],
        periodReceipts: [],
      }),
      input,
      range,
      now
    );
    expect(
      report.insights.find(insight => insight.id === "current-unreviewed-1")!
        .target
    ).toMatchObject({ tab: "movements", movementId: 1, imei: device.imei });
    expect(report.movements.periodReceipts).toEqual([]);
  });
  it("links changed closings/variance and missing opening to the exact branch/day", () => {
    const report = buildReport(
      records({
        cash: [
          cash({
            openingHalala: 10000,
            expectedHalala: 11000,
            closingExpectedHalala: 10000,
            actualHalala: 9000,
            varianceHalala: -1000,
            closingId: 1,
            status: "closed",
            needsReview: true,
          }),
        ],
      }),
      input,
      range,
      now
    );
    expect(report.cash.branches[0].expectedHalala).toBe(11000);
    expect(report.cash.branches[0].closingExpectedHalala).toBe(10000);
    expect(
      report.insights.find(insight => insight.id === "closing-review-1")!.target
    ).toEqual({ tab: "cash", branchId: 1, date: "2026-11-03" });
    expect(
      report.insights.find(insight => insight.id === "variance-1")!.severity
    ).toBe("critical");
    const missing = buildReport(records(), input, range, now);
    expect(
      missing.insights.find(insight => insight.id === "missing-opening-1")!
        .target
    ).toEqual({ tab: "cash", branchId: 1, date: "2026-11-03" });
    expect(missing.meta).toMatchObject({
      source: "server_database",
      narrative: "calculated_rules",
      complete: true,
      status: "fresh",
      timezone: "Asia/Riyadh",
    });
    expect(missing.lastUpdatedAt).toBe(now.toISOString());
  });
});

describe("pending collections are not duplicate completed-sale payments", () => {
  it("uses authoritative collection evidence on invoice and excludes it from ordinary sale payment totals", () => {
    const manual = reportMovementPayment({
      id: 20,
      movementId: 1,
      method: "cash",
      amountHalala: 25000,
      status: "manual_confirmed",
      paidAt: new Date("2026-11-02T10:00:00Z"),
    });
    const finalized = attachFinalizedPaymentEvidence(
      [sale()],
      new Map([[1, [manual]]])
    );
    expect(finalized[0].payments[0]).toMatchObject({
      source: "pending_sale",
      evidence: "manual_reviewed",
      status: "completed",
      collectedAt: "2026-11-02T10:00:00.000Z",
    });
    const report = buildReport(
      records({
        sales: finalized,
        currentOpen: [],
        periodReceipts: [
          {
            ...manual,
            source: "pending_sale",
            movementId: 1,
            movementTransactionId: "movement-old-open",
            branchId: 1,
            imei: device.imei,
            date: "2026-11-02",
          },
        ],
      }),
      input,
      range,
      now
    );
    expect(report.summary.salesCount).toBe(1);
    expect(
      report.paymentBreakdown.reduce((sum, row) => sum + row.recordedHalala, 0)
    ).toBe(0);
    expect(
      report.movements.receiptBreakdown.reduce(
        (sum, row) => sum + row.recordedHalala,
        0
      )
    ).toBe(25000);
    expect(report.sales[0].recordedPaymentHalala).toBe(25000);
  });
  it("fails explicitly on a broken finalized collection total rather than presenting an incomplete total", () => {
    expect(() =>
      attachFinalizedPaymentEvidence(
        [sale()],
        new Map([[1, [payment({ source: "pending_sale", amountHalala: 1 })]]])
      )
    ).toThrow("لا تساوي");
  });
  it("does not move a historic collection into the final sale date's receipt stream", () => {
    const paidBefore = reportMovementPayment({
      id: 30,
      movementId: 1,
      method: "cash",
      amountHalala: 25000,
      status: "manual_confirmed",
      paidAt: new Date("2026-10-01T10:00:00Z"),
    });
    const report = buildReport(
      records({
        sales: attachFinalizedPaymentEvidence(
          [sale()],
          new Map([[1, [paidBefore]]])
        ),
        currentOpen: [],
        periodReceipts: [],
      }),
      input,
      range,
      now
    );
    expect(report.summary.grossSalesHalala).toBe(30000);
    expect(report.movements.periodReceipts).toEqual([]);
    expect(report.paymentBreakdown.every(row => row.recordedHalala === 0)).toBe(
      true
    );
  });
});
