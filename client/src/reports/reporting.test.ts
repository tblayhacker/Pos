import { describe, expect, it } from "vitest";
import type {
  ReportData,
  ReportPayment,
  ReportSummary,
} from "../../../shared/reporting";
import { createReportWorkbook } from "./exportReport";
import {
  presetRange,
  rangeError,
  shiftDay,
  todayKey,
  validDateKey,
} from "./format";
import { acceptsReport, reportScopeKey } from "./snapshot";

const summary = (): ReportSummary => ({
  salesCount: 1,
  devicesSold: 2,
  purchasesCount: 1,
  returnsCount: 0,
  grossSalesHalala: 20000,
  salesCostHalala: 12345,
  grossProfitHalala: 7655,
  dueHalala: 18000,
  tradeInCreditHalala: 2000,
  purchaseCostHalala: 5000,
  tradeInPurchaseCostHalala: 0,
  returnGrossHalala: 0,
  returnCostHalala: 0,
  netSalesHalala: 20000,
  adjustedGrossProfitHalala: 7655,
  pendingSyncSalesCount: 0,
  pendingSyncPurchasesCount: 0,
});
/** Synthetic in-memory fixtures only. Never query or write the operational database. */
function fixture(): ReportData {
  const payment: ReportPayment = {
    id: 1,
    method: "cash",
    amountHalala: 10000,
    status: "completed",
    evidence: "recorded",
    source: "sale",
    collectedAt: "2026-11-02T20:00:00Z",
  };
  const device = {
    deviceId: 1,
    imei: "000000000000001",
    company: "اختبار فقط",
    model: "جهاز اصطناعي",
    color: "أسود",
    capacity: "128GB",
    condition: "new" as const,
  };
  return {
    range: {
      from: "2026-11-02",
      to: "2026-11-02",
      start: "2026-11-01T21:00:00Z",
      end: "2026-11-02T21:00:00Z",
      timezone: "Asia/Riyadh",
      days: 1,
    },
    search: "",
    branches: [{ id: 1, name: "فرع اصطناعي للاختبار", code: "TEST" }],
    summary: summary(),
    branchSummaries: [
      { id: 1, name: "فرع اصطناعي للاختبار", code: "TEST", summary: summary() },
    ],
    dailySeries: [{ date: "2026-11-02", summary: summary() }],
    paymentBreakdown: [],
    sales: [
      {
        id: 1,
        transactionId: '=HYPERLINK("https://example.invalid","not a formula")',
        branchId: 1,
        branchName: "فرع اصطناعي للاختبار",
        soldAt: "2026-11-02T20:00:00Z",
        date: "2026-11-02",
        employeeName: "+اختبار",
        status: "completed",
        items: [
          {
            ...device,
            id: 1,
            unitPriceHalala: 10000,
            costHalala: 6172,
            grossProfitHalala: 3828,
          },
          {
            ...device,
            deviceId: 2,
            imei: "000000000000002",
            id: 2,
            unitPriceHalala: 10000,
            costHalala: 6173,
            grossProfitHalala: 3827,
          },
        ],
        payments: [
          payment,
          {
            ...payment,
            id: 2,
            method: "mada_model",
            amountHalala: 8000,
            evidence: "manual_reviewed",
          },
        ],
        grossHalala: 20000,
        costHalala: 12345,
        grossProfitHalala: 7655,
        dueHalala: 18000,
        tradeInCreditHalala: 2000,
        recordedPaymentHalala: 18000,
        pendingPaymentHalala: 0,
      },
    ],
    purchases: [
      {
        ...device,
        id: 1,
        transactionId: "@purchase",
        branchId: 1,
        branchName: "فرع اصطناعي للاختبار",
        purchasedAt: "2026-11-02T10:00:00Z",
        date: "2026-11-02",
        employeeName: "-اختبار",
        costHalala: 5000,
        paymentMethod: "cash",
        paymentLabel: "نقد",
        isTradeIn: false,
        status: "completed",
      },
    ],
    returns: [],
    movements: {
      currentOpen: [],
      currentOpenTotal: 0,
      currentPendingDueHalala: 0,
      currentPendingCollectedHalala: 0,
      currentPendingBalanceHalala: 0,
      history: [],
      periodReceipts: [
        {
          ...payment,
          id: 3,
          source: "pending_sale",
          movementId: 10,
          branchId: 1,
          imei: device.imei,
          date: "2026-11-02",
        },
      ],
      receiptBreakdown: [],
    },
    inventoryCurrent: [
      {
        branchId: 1,
        availableDevices: 0,
        availableCostHalala: 0,
        reservedDevices: 0,
        reservedCostHalala: 0,
      },
    ],
    cash: {
      date: "2026-11-02",
      scope: "branch_day_unfiltered",
      branches: [
        {
          branchId: 1,
          branchName: "فرع اصطناعي للاختبار",
          date: "2026-11-02",
          openingHalala: null,
          salesCashHalala: 10000,
          purchasesCashHalala: 5000,
          pendingCollectionsCashHalala: 10000,
          otherReceiptsHalala: 0,
          expensesHalala: 0,
          withdrawalsHalala: 0,
          closingExpectedHalala: null,
          refundsHalala: 0,
          expectedHalala: null,
          actualHalala: null,
          varianceHalala: null,
          status: "not_opened",
          closingId: null,
          closedAt: null,
          needsReview: false,
        },
      ],
    },
    insights: [],
    lastUpdatedAt: "2026-11-02T20:05:00Z",
    meta: {
      source: "server_database",
      status: "fresh",
      timezone: "Asia/Riyadh",
      rowLimit: 10000,
      complete: true,
      narrative: "calculated_rules",
      searchScope: "period_rows_and_current_movements",
      warnings: ["اختبار اصطناعي فقط — ليس بيانات تشغيل"],
    },
  };
}

describe("Saudi Gregorian report dates", () => {
  it("switches date at Saudi midnight, not UTC midnight", () => {
    expect(todayKey(new Date("2026-11-02T20:59:59Z"))).toBe("2026-11-02");
    expect(todayKey(new Date("2026-11-02T21:00:00Z"))).toBe("2026-11-03");
  });
  it("handles month/year boundaries and rejects rollover dates", () => {
    expect(shiftDay("2027-01-01", -1)).toBe("2026-12-31");
    expect(validDateKey("2026-02-29")).toBe(false);
    expect(validDateKey("2028-02-29")).toBe(true);
    expect(validDateKey("2026-04-31")).toBe(false);
  });
  it("uses Saturday start for the current week and first Gregorian month day", () => {
    expect(presetRange("week", "2026-11-03")).toEqual({
      from: "2026-10-31",
      to: "2026-11-03",
    });
    expect(presetRange("month", "2026-11-03")).toEqual({
      from: "2026-11-01",
      to: "2026-11-03",
    });
    expect(presetRange("yesterday", "2026-11-01")).toEqual({
      from: "2026-10-31",
      to: "2026-10-31",
    });
  });
  it("applies the 93-day inclusive limit and never reverses dates", () => {
    expect(
      rangeError({ from: "2026-01-01", to: shiftDay("2026-01-01", 92) })
    ).toBeNull();
    expect(
      rangeError({ from: "2026-01-01", to: shiftDay("2026-01-01", 93) })
    ).not.toBeNull();
    expect(rangeError({ from: "2026-01-02", to: "2026-01-01" })).not.toBeNull();
  });
});
describe("current mounted report scope", () => {
  const input = { from: "2026-11-02", to: "2026-11-02", branchId: 1 };
  it("separates owner, date, branch and search, sorting permitted branch ids", () => {
    const key = reportScopeKey(4, input, [2, 1]);
    expect(key).toBe(reportScopeKey(4, input, [1, 2]));
    expect(key).not.toBe(reportScopeKey(5, input, [1, 2]));
    expect(key).not.toBe(
      reportScopeKey(4, { ...input, search: "0001" }, [1, 2])
    );
    expect(key).not.toBe(reportScopeKey(4, { ...input, branchId: 2 }, [1, 2]));
    expect(key).not.toBe(
      reportScopeKey(4, { ...input, to: "2026-11-03" }, [1, 2])
    );
  });
  it("accepts only a complete matching current-scope response", () => {
    expect(acceptsReport(fixture(), input, [1])).toBe(true);
    expect(acceptsReport(fixture(), { ...input, search: "0001" }, [1])).toBe(
      false
    );
    expect(acceptsReport(fixture(), { ...input, to: "2026-11-03" }, [1])).toBe(
      false
    );
    expect(acceptsReport(fixture(), { ...input, branchId: 2 }, [1, 2])).toBe(
      false
    );
    expect(acceptsReport(fixture(), input, [2])).toBe(false);
    const otherBranch = fixture();
    otherBranch.sales[0].branchId = 2;
    expect(acceptsReport(otherBranch, input, [1, 2])).toBe(false);
  });
});
describe("synthetic Excel export (memory only)", () => {
  it("builds at most seven RTL/frozen/filterable sheets with exact IMEI and numeric SAR", async () => {
    const workbook = await createReportWorkbook(fixture());
    expect(workbook.worksheets.map(ws => ws.name)).toEqual([
      "الملخص",
      "الأجهزة المباعة",
      "مدفوعات الفواتير",
      "المشتريات",
      "الحركات",
      "المرتجعات",
      "الصندوق",
    ]);
    workbook.worksheets.forEach(ws => {
      expect(ws.views[0].rightToLeft).toBe(true);
      expect(ws.views[0].state).toBe("frozen");
      expect(ws.autoFilter).toBeTruthy();
    });
    const devices = workbook.getWorksheet("الأجهزة المباعة")!;
    expect(devices.getCell("L8").value).toBe("000000000000001");
    expect(devices.getCell("L8").numFmt).toBe("@");
    expect(devices.getCell("M8").value).toBe(61.72);
    expect(devices.getCell("M9").value).toBe(61.73);
    expect(devices.getCell("M8").numFmt).toContain("0.00");
    expect(workbook.getWorksheet("الصندوق")!.getCell("E8").value).toBeNull();
  });
  it("keeps invoice totals once despite multiple devices and split payments", async () => {
    const workbook = await createReportWorkbook(fixture());
    const payments = workbook.getWorksheet("مدفوعات الفواتير")!;
    expect(payments.getCell("K8").value).toBe(200);
    expect(payments.getCell("K9").value).toBeNull();
    expect(payments.getCell("K10").value).toBeNull();
    expect(payments.getCell("H8").value).toBe(100);
    expect(payments.getCell("H9").value).toBe(80);
    expect(payments.getCell("B10").value).toBe("تحصيل حركة خلال الفترة");
  });
  it("writes untrusted =,+,-,@ text as literal strings, with no formulas", async () => {
    const workbook = await createReportWorkbook(fixture());
    expect(workbook.getWorksheet("الأجهزة المباعة")!.getCell("B8").value).toBe(
      fixture().sales[0].transactionId
    );
    expect(workbook.getWorksheet("الأجهزة المباعة")!.getCell("F8").value).toBe(
      "+اختبار"
    );
    workbook.eachSheet(ws =>
      ws.eachRow(row =>
        row.eachCell(cell => expect(cell.formula).toBeUndefined())
      )
    );
    const buffer = await workbook.xlsx.writeBuffer();
    const ExcelJS = await import("exceljs");
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(buffer);
    expect(restored.getWorksheet("الأجهزة المباعة")!.getCell("B8").value).toBe(
      fixture().sales[0].transactionId
    );
    expect(restored.getWorksheet("الأجهزة المباعة")!.getCell("L8").value).toBe(
      "000000000000001"
    );
    restored.eachSheet(ws =>
      ws.eachRow(row =>
        row.eachCell(cell => expect(cell.formula).toBeUndefined())
      )
    );
  });
  it("rejects incomplete responses or oversized text, never silently truncating", async () => {
    const report = fixture();
    report.meta.complete = false as true;
    await expect(createReportWorkbook(report)).rejects.toThrow("غير مكتمل");
    const long = fixture();
    long.sales[0].transactionId = "x".repeat(32768);
    await expect(createReportWorkbook(long)).rejects.toThrow("لم يتم اقتطاعه");
  });
});

describe("incoming transfer report scope", () => {
  const input = { from: "2026-11-02", to: "2026-11-02", branchId: 1 };
  const incoming = () => ({
    id: 5,
    transactionId: "incoming-transfer-test",
    deviceId: 4,
    imei: "000000000000004",
    company: "اختبار",
    model: "تحويل اصطناعي",
    color: null,
    capacity: null,
    condition: "new" as const,
    branchId: 2,
    branchName: "مصدر خارج نطاق الإدارة",
    destinationBranchId: 1,
    kind: "transfer" as const,
    status: "open",
    recipient: "مستلم اختبار",
    reason: "اختبار نطاق فقط",
    employeeName: "اختبار",
    dispatchedAt: "2026-11-02T10:00:00Z",
    expectedReturnAt: null,
    resolvedAt: null,
    overdue: false,
    dueHalala: 0,
    collectedHalala: 0,
    refundedHalala: 0,
    confirmedHalala: 0,
    balanceHalala: 0,
  });
  it("accepts a transfer whose destination is the selected authorized branch", () => {
    const report = fixture();
    report.movements.currentOpen = [incoming()];
    report.movements.history = [incoming()];
    expect(acceptsReport(report, input, [1])).toBe(true);
  });
  it("rejects movements whose source and destination are both outside scope", () => {
    const report = fixture();
    report.movements.currentOpen = [{ ...incoming(), destinationBranchId: 3 }];
    expect(acceptsReport(report, input, [1])).toBe(false);
  });
  it("does not treat an external custody destination as branch authorization", () => {
    const report = fixture();
    report.movements.currentOpen = [{ ...incoming(), kind: "custody" }];
    expect(acceptsReport(report, input, [1])).toBe(false);
  });
  it("still rejects financial receipts assigned to the source branch outside scope", () => {
    const report = fixture();
    report.movements.periodReceipts[0].branchId = 2;
    expect(acceptsReport(report, input, [1])).toBe(false);
  });
});
