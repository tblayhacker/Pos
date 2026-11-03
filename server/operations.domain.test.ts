import { describe, expect, it } from "vitest";
import { cashEntryInput, cashListInput, cashPreviewInput, isSaudiDate, movementCreateInput, movementPaymentInput } from "./operations/contracts";
import { assertCanCollect, assertCanRefund, assertFullyPaid, assertRefundReconciled, calculateCashTotals, collectionTotals, safeSum, saudiDayBounds, type CashSources, type PaymentEvidence } from "./operations/domain";

const empty = (): CashSources => ({ salesPayments: [], purchases: [], movementPayments: [], entries: [] });
const payment = (amountHalala: number, status: PaymentEvidence["status"] = "recorded", method: PaymentEvidence["method"] = "cash"): PaymentEvidence => ({ amountHalala, status, method });

describe("Saudi Gregorian date boundaries", () => {
  it("uses a half-open Saudi day independent of server local timezone", () => {
    const { start, end } = saudiDayBounds("2026-11-03");
    expect(start.toISOString()).toBe("2026-11-02T21:00:00.000Z");
    expect(end.toISOString()).toBe("2026-11-03T21:00:00.000Z");
  });
  it.each(["2026-02-29", "2026-04-31", "2026-13-01", "2026-00-01", "2026-11-00", "2026-1-01", "2026-11-01T00:00:00Z", "2100-01-01"])("rejects invalid dates %s", value => {
    expect(isSaudiDate(value)).toBe(false);
    expect(cashPreviewInput.safeParse({ branchId: 1, date: value }).success).toBe(false);
    expect(() => saudiDayBounds(value)).toThrow();
  });
  it("accepts true leap days and enforces bounded list periods", () => {
    expect(isSaudiDate("2028-02-29")).toBe(true);
    expect(cashListInput.safeParse({ from: "2026-01-01", to: "2028-01-01" }).success).toBe(false);
  });
});

describe("cash drawer arithmetic", () => {
  it("never guesses an opening but preserves explicitly entered zero", () => {
    expect(calculateCashTotals(null, empty())).toMatchObject({ openingHalala: null, expectedHalala: null });
    expect(calculateCashTotals(0, empty())).toMatchObject({ openingHalala: 0, expectedHalala: 0 });
  });
  it("uses cash only, counts collections on receipt, and subtracts only explicit refunds", () => {
    const rows = empty(); const now = new Date("2026-11-03T09:00:00Z");
    rows.salesPayments = [
      { id: 1, saleId: 1, method: "cash", amountHalala: 2000, status: "completed", soldAt: now, saleStatus: "returned" },
      { id: 2, saleId: 1, method: "card", amountHalala: 5000, status: "pending", soldAt: now, saleStatus: "completed" },
      { id: 3, saleId: 2, method: "cash", amountHalala: 9000, status: "failed", soldAt: now, saleStatus: "completed" },
    ];
    rows.purchases = [{ id: 1, costHalala: 500, paymentMethod: "cash", purchasedAt: now, status: "completed" }];
    rows.movementPayments = [
      { id: 1, movementId: 1, method: "cash", amountHalala: 700, status: "recorded", paidAt: now },
      { id: 2, movementId: 1, method: "cash", amountHalala: 300, status: "manual_confirmed", paidAt: now },
      { id: 3, movementId: 2, method: "bank_transfer", amountHalala: 10000, status: "manual_confirmed", paidAt: now },
    ];
    rows.entries = [
      { id: 1, method: "cash", category: "deposit", amountHalala: 200, date: "2026-11-03", movementId: null },
      { id: 2, method: "cash", category: "expense", amountHalala: 100, date: "2026-11-03", movementId: null },
      { id: 3, method: "cash", category: "refund", amountHalala: 300, date: "2026-11-03", movementId: 1 },
      { id: 4, method: "cash", category: "withdrawal", amountHalala: 50, date: "2026-11-03", movementId: null },
      { id: 5, method: "card", category: "refund", amountHalala: 1000, date: "2026-11-03", movementId: null },
    ];
    const result = calculateCashTotals(1000, rows);
    expect(result).toMatchObject({ cashSalesHalala: 2000, cashPurchasesHalala: 500, cashMovementCollectionsHalala: 1000, cashRefundsHalala: 300, expectedHalala: 3250 });
    expect(result.methods.find(m => m.method === "card")).toMatchObject({ salesRecordedHalala: 5000, salesUnconfirmedHalala: 5000, refundsHalala: 1000 });
    expect(result.methods.find(m => m.method === "bank_transfer")).toMatchObject({ movementProviderConfirmedHalala: 0, movementManualConfirmedHalala: 10000 });
  });
  it("supports aggregate totals beyond a signed SQL int, but rejects unsafe integers/floats", () => {
    expect(safeSum([2_147_483_647, 2_147_483_647])).toBe(4_294_967_294);
    expect(() => safeSum([Number.MAX_SAFE_INTEGER, 1])).toThrow();
    expect(() => safeSum([1.5])).toThrow();
  });
  it("fingerprints source identities/status/date changes even when totals stay equal", () => {
    const rows = empty(); rows.movementPayments = [{ id: 1, movementId: 1, method: "cash", amountHalala: 10, status: "recorded", paidAt: new Date(0) }];
    const recorded = calculateCashTotals(0, rows);
    rows.movementPayments[0].status = "manual_confirmed";
    const confirmed = calculateCashTotals(0, rows);
    expect(recorded.expectedHalala).toBe(confirmed.expectedHalala);
    expect(recorded.sourceFingerprint).not.toBe(confirmed.sourceFingerprint);
    rows.movementPayments[0].paidAt = new Date(1);
    expect(calculateCashTotals(0, rows).sourceFingerprint).not.toBe(confirmed.sourceFingerprint);
  });
});

describe("partial collection and explicit manager rules", () => {
  it("allows partial collection but rejects overpayment and refunded flows", () => {
    expect(collectionTotals(1000, [payment(400)])).toMatchObject({ collectedHalala: 400, confirmedHalala: 0, remainingHalala: 600 });
    expect(() => assertCanCollect(1000, [payment(400)], 600)).not.toThrow();
    expect(() => assertCanCollect(1000, [payment(400)], 601)).toThrow();
    expect(() => assertCanCollect(1000, [payment(400)], 1, [{ amountHalala: 100, method: "cash" }])).toThrow();
  });
  it("rejects zero, unpaid and recorded-but-unconfirmed finalization", () => {
    expect(() => assertFullyPaid(0, [])).toThrow();
    expect(() => assertFullyPaid(1000, [payment(999, "manual_confirmed")])).toThrow();
    expect(() => assertFullyPaid(1000, [payment(1000)])).toThrow();
    expect(() => assertFullyPaid(1000, [payment(400, "manual_confirmed"), payment(600, "provider_confirmed", "card")])).not.toThrow();
    expect(() => assertFullyPaid(1000, [payment(1000, "manual_confirmed"), payment(999, "failed")])).not.toThrow();
  });
  it("never treats stock return as money refund, including wrong-method refunds", () => {
    expect(() => assertRefundReconciled([payment(500)], [])).toThrow();
    expect(() => assertRefundReconciled([payment(500)], [{ method: "card", amountHalala: 500 }])).toThrow();
    expect(() => assertRefundReconciled([payment(500)], [{ method: "cash", amountHalala: 500 }])).not.toThrow();
  });
  it("only refunds confirmed amounts within the per-method remaining balance", () => {
    expect(() => assertCanRefund([payment(500)], [], "cash", 1)).toThrow();
    expect(() => assertCanRefund([payment(500, "manual_confirmed")], [], "card", 1)).toThrow();
    expect(() => assertCanRefund([payment(500, "manual_confirmed")], [{ amountHalala: 200, method: "cash" }], "cash", 301)).toThrow();
    expect(() => assertCanRefund([payment(500, "manual_confirmed")], [{ amountHalala: 200, method: "cash" }], "cash", 300)).not.toThrow();
  });
  it("rejects client settlement claims and illegal transfer/sale inputs", () => {
    expect(movementPaymentInput.safeParse({ requestId: "fixture-001", movementId: 1, method: "cash", amountHalala: 100, status: "provider_confirmed" }).success).toBe(false);
    const base = { requestId: "fixture-001", branchId: 1, imei: "352099001234567", recipientName: "Fixture", reason: "test" };
    expect(movementCreateInput.safeParse({ ...base, kind: "pending_sale" }).success).toBe(false);
    expect(movementCreateInput.safeParse({ ...base, kind: "transfer", destinationBranchId: 1 }).success).toBe(false);
    expect(cashEntryInput.safeParse({ requestId: "fixture-001", branchId: 1, date: "2026-11-03", method: "cash", amountHalala: 1.5, category: "refund", reason: "test" }).success).toBe(false);
  });
});
