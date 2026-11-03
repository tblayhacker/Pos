import { describe, expect, it } from "vitest";
import { extractIdentifiers, parseJsonObject, paymentSchema, paymentWarnings, paymentsSchema, purchaseDateTimeSchema, redactSensitiveIdentifiers } from "./assistantRouter";

describe("assistant form draft safety helpers", () => {
  it("accepts a purchase date with an explicitly spoken Riyadh-local time or a date alone", () => {
    expect(purchaseDateTimeSchema.safeParse("2026-11-03").success).toBe(true);
    expect(purchaseDateTimeSchema.safeParse("2026-11-03T17:45").success).toBe(true);
    expect(purchaseDateTimeSchema.safeParse("2026-11-03T25:45").success).toBe(false);
    expect(purchaseDateTimeSchema.safeParse("tomorrow afternoon").success).toBe(false);
  });

  it("extracts explicitly labelled full IMEI, Saudi phone and national ID with Arabic numerals", () => {
    expect(extractIdentifiers("IMEI: ٣٥٢٠٩٩٠٠١٢٣٤٥٦٧ رقم الجوال: ٠٥٠١٢٣٤٥٦٧ رقم الهوية الوطنية: ١٠٢٣٤٥٦٧٨٩"))
      .toEqual({ imei: "352099001234567", phone: "0501234567", identityNumber: "1023456789", paymentReference: null });
  });

  it("extracts a labelled receipt reference locally and redacts it before prompting", () => {
    expect(extractIdentifiers("مرجع العملية: ABC-١٢٣").paymentReference).toBe("ABC-123");
    expect(redactSensitiveIdentifiers("مرجع العملية: ABC-123")).not.toContain("ABC-123");
  });

  it("does not infer unlabelled identifiers", () => {
    expect(extractIdentifiers("352099001234567 0501234567 1023456789"))
      .toEqual({ imei: null, phone: null, identityNumber: null, paymentReference: null });
  });

  it("redacts sensitive numeric strings before model prompting", () => {
    const sanitized = redactSensitiveIdentifiers("IMEI 352099001234567، الهوية: 1023456789، جوال 0501234567");
    expect(sanitized).not.toContain("352099001234567");
    expect(sanitized).not.toContain("1023456789");
    expect(sanitized).not.toContain("0501234567");
    expect(sanitized).toMatch(/REDACTED/);
  });

  it("parses a JSON object (including a JSON fence) and rejects non-objects", () => {
    expect(parseJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseJsonObject("no json here")).toThrow();
    expect(() => parseJsonObject("{broken")).toThrow();
  });

  it("validates payment method, positive or explicitly absent amount, exact object shape, and at most ten items", () => {
    expect(paymentSchema.safeParse({ method: "cash", amountRiyal: 20 }).success).toBe(true);
    expect(paymentSchema.safeParse({ method: "mada_model", amountRiyal: null }).success).toBe(true);
    expect(paymentSchema.safeParse({ method: "unknown", amountRiyal: 20 }).success).toBe(false);
    expect(paymentSchema.safeParse({ method: "cash", amountRiyal: 0 }).success).toBe(false);
    expect(paymentSchema.safeParse({ method: "cash", amountRiyal: 20, extra: true }).success).toBe(false);
    expect(paymentsSchema.safeParse(Array.from({ length: 10 }, () => ({ method: "cash", amountRiyal: 1 }))).success).toBe(true);
    expect(paymentsSchema.safeParse(Array.from({ length: 11 }, () => ({ method: "cash", amountRiyal: 1 }))).success).toBe(false);
    expect(paymentsSchema.safeParse([]).success).toBe(true);
  });

  it("warns about missing payment amounts and explicit total mismatches without allocating a remainder", () => {
    expect(paymentWarnings([{ method: "cash", amountRiyal: null }], 100)).toEqual([
      "توجد دفعة مذكورة بلا مبلغ صريح؛ راجع تقسيم وسائل الدفع.",
    ]);
    expect(paymentWarnings([{ method: "cash", amountRiyal: 30 }, { method: "card", amountRiyal: 40 }], 100)).toEqual([
      "مجموع دفعات وسائل الدفع لا يطابق المبلغ الإجمالي الصريح؛ راجع القيم قبل المتابعة.",
    ]);
    expect(paymentWarnings([{ method: "cash", amountRiyal: 30 }, { method: "card", amountRiyal: 70 }], 100)).toEqual([]);
    expect(paymentWarnings([{ method: "cash", amountRiyal: 30 }], null)).toEqual([]);
    expect(paymentWarnings([], 100)).toEqual([]);
  });
});
