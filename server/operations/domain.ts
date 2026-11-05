import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import {
  isSaudiDate,
  paymentMethods,
  type CashMethodTotals,
  type CashTotals,
  type CollectionStatus,
  type PaymentMethod,
} from "./contracts";

export function fail(
  message: string,
  code:
    | "BAD_REQUEST"
    | "CONFLICT"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "PRECONDITION_FAILED" = "BAD_REQUEST"
): never {
  throw new TRPCError({ code, message });
}
export function safeSum(values: readonly number[]): number {
  return values.reduce((total, value) => {
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(total + value))
      fail("تجاوز المبلغ حدود الأعداد الصحيحة الآمنة.");
    return total + value;
  }, 0);
}
export function safeAmount(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) fail("قيمة مالية غير صحيحة.");
  return value;
}
export function saudiDayBounds(date: string): { start: Date; end: Date } {
  if (!isSaudiDate(date)) fail("تاريخ ميلادي غير صحيح.");
  const start = new Date(`${date}T00:00:00.000+03:00`);
  return { start, end: new Date(start.getTime() + 86400000) };
}
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)])
    );
  return value;
}
export function fingerprint(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
export type PaymentEvidence = {
  amountHalala: number;
  method: PaymentMethod;
  status: CollectionStatus;
};
export type RefundEvidence = { amountHalala: number; method: PaymentMethod };
export function collectionTotals(
  expected: number | null,
  rows: readonly PaymentEvidence[],
  refunds: readonly RefundEvidence[] = []
) {
  const active = rows.filter(p => p.status !== "failed");
  const collectedHalala = safeSum(active.map(p => safeAmount(p.amountHalala)));
  const confirmedHalala = safeSum(
    active
      .filter(
        p =>
          p.status === "manual_confirmed" || p.status === "provider_confirmed"
      )
      .map(p => p.amountHalala)
  );
  const refundedHalala = safeSum(refunds.map(p => safeAmount(p.amountHalala)));
  if (refundedHalala > collectedHalala)
    fail("مبالغ الرد تتجاوز التحصيلات المسجلة.", "CONFLICT");
  const remainingHalala =
    expected === null
      ? null
      : safeSum([safeAmount(expected), -collectedHalala, refundedHalala]);
  if (remainingHalala !== null && remainingHalala < 0)
    fail("التحصيلات تتجاوز قيمة البيع.", "CONFLICT");
  return { collectedHalala, confirmedHalala, refundedHalala, remainingHalala };
}
export function assertCanCollect(
  expected: number | null,
  rows: readonly PaymentEvidence[],
  amount: number,
  refunds: readonly RefundEvidence[] = []
): void {
  safeAmount(amount);
  const totals = collectionTotals(expected, rows, refunds);
  if (!amount || expected === null || totals.remainingHalala === null)
    fail("التحصيل للبيع المعلق ذي قيمة موجبة فقط.");
  if (refunds.length)
    fail("هناك تسوية رد أموال؛ أكمل الإرجاع قبل أي تحصيل جديد.", "CONFLICT");
  if (amount > totals.remainingHalala)
    fail("التحصيل يتجاوز المبلغ المتبقي.", "CONFLICT");
}
export function assertFullyPaid(
  expected: number | null,
  rows: readonly PaymentEvidence[],
  refunds: readonly RefundEvidence[] = []
): void {
  const totals = collectionTotals(expected, rows, refunds);
  if (
    expected === null ||
    expected <= 0 ||
    totals.remainingHalala !== 0 ||
    totals.confirmedHalala !== expected ||
    refunds.length ||
    rows.some(p => p.status === "recorded")
  ) {
    fail(
      "لا يمكن اعتماد البيع قبل تحصيل كامل القيمة وتأكيد جميع الدفعات يدوياً أو من مزود موثوق؛ يجب تسوية أي رد أولاً.",
      "PRECONDITION_FAILED"
    );
  }
}
export function assertRefundReconciled(
  rows: readonly PaymentEvidence[],
  refunds: readonly RefundEvidence[]
): void {
  for (const method of paymentMethods) {
    const received = safeSum(
      rows
        .filter(p => p.status !== "failed" && p.method === method)
        .map(p => p.amountHalala)
    );
    const refunded = safeSum(
      refunds.filter(p => p.method === method).map(p => p.amountHalala)
    );
    if (received !== refunded)
      fail(
        "إرجاع المخزون لا يرد الأموال. سجّل رد كل تحصيل فعلياً بنفس الوسيلة واربطه بالحركة أولاً.",
        "PRECONDITION_FAILED"
      );
  }
}

export function assertCanRefund(
  rows: readonly PaymentEvidence[],
  refunds: readonly RefundEvidence[],
  method: PaymentMethod,
  amountHalala: number
): void {
  if (!safeAmount(amountHalala)) fail("مبلغ رد الأموال يجب أن يكون موجباً.");
  const confirmed = safeSum(
    rows
      .filter(
        p =>
          p.method === method &&
          (p.status === "manual_confirmed" || p.status === "provider_confirmed")
      )
      .map(p => p.amountHalala)
  );
  const refunded = safeSum(
    refunds.filter(p => p.method === method).map(p => p.amountHalala)
  );
  if (amountHalala > safeSum([confirmed, -refunded]))
    fail(
      "رد الأموال يتجاوز التحصيل المؤكد المتبقي بنفس الوسيلة. أكد التحصيل أولاً.",
      "CONFLICT"
    );
}

export interface CashSources {
  stockAdditionPayments?: { id: number; stockAdditionId: number; method: "cash" | "bank_transfer" | "other"; amountHalala: number; addedAt: Date }[];
  salesPayments: {
    id: number;
    saleId: number;
    method: PaymentMethod;
    amountHalala: number;
    status: "pending" | "completed" | "failed";
    soldAt: Date;
    saleStatus: string;
  }[];
  purchases: {
    id: number;
    paymentMethod: string;
    costHalala: number;
    purchasedAt: Date;
    status: string;
  }[];
  movementPayments: {
    id: number;
    movementId: number;
    method: PaymentMethod;
    amountHalala: number;
    status: CollectionStatus;
    paidAt: Date;
  }[];
  entries: {
    id: number;
    category: "expense" | "refund" | "deposit" | "withdrawal";
    method: PaymentMethod;
    amountHalala: number;
    date: string;
    movementId: number | null;
  }[];
}
export function calculateCashTotals(
  openingHalala: number | null,
  sources: CashSources
): CashTotals {
  if (openingHalala !== null) safeAmount(openingHalala);
  const methods: CashMethodTotals[] = paymentMethods.map(method => {
    const legacy = sources.salesPayments.filter(
      p => p.method === method && p.status !== "failed"
    );
    const collections = sources.movementPayments.filter(
      p => p.method === method && p.status !== "failed"
    );
    const manual = sources.entries.filter(p => p.method === method);
    return {
      method,
      salesRecordedHalala: safeSum(legacy.map(p => safeAmount(p.amountHalala))),
      // Legacy "completed" is manual recording, never proof of provider settlement.
      salesManualRecordedHalala: safeSum(
        legacy.filter(p => p.status === "completed").map(p => p.amountHalala)
      ),
      salesUnconfirmedHalala: safeSum(
        legacy.filter(p => p.status === "pending").map(p => p.amountHalala)
      ),
      stockAdditionsHalala: safeSum((sources.stockAdditionPayments ?? []).filter(p => p.method === method).map(p => safeAmount(p.amountHalala))),
      purchasesHalala: safeSum(
        sources.purchases
          .filter(p => p.paymentMethod === method)
          .map(p => safeAmount(p.costHalala))
      ),
      movementRecordedHalala: safeSum(
        collections
          .filter(p => p.status === "recorded")
          .map(p => safeAmount(p.amountHalala))
      ),
      movementManualConfirmedHalala: safeSum(
        collections
          .filter(p => p.status === "manual_confirmed")
          .map(p => safeAmount(p.amountHalala))
      ),
      movementProviderConfirmedHalala: safeSum(
        collections
          .filter(p => p.status === "provider_confirmed")
          .map(p => safeAmount(p.amountHalala))
      ),
      depositsHalala: safeSum(
        manual
          .filter(p => p.category === "deposit")
          .map(p => safeAmount(p.amountHalala))
      ),
      expensesHalala: safeSum(
        manual
          .filter(p => p.category === "expense")
          .map(p => safeAmount(p.amountHalala))
      ),
      refundsHalala: safeSum(
        manual
          .filter(p => p.category === "refund")
          .map(p => safeAmount(p.amountHalala))
      ),
      withdrawalsHalala: safeSum(
        manual
          .filter(p => p.category === "withdrawal")
          .map(p => safeAmount(p.amountHalala))
      ),
    };
  });
  const cash = methods.find(p => p.method === "cash")!;
  const cashMovementCollectionsHalala = safeSum([
    cash.movementRecordedHalala,
    cash.movementManualConfirmedHalala,
    cash.movementProviderConfirmedHalala,
  ]);
  return {
    openingHalala,
    cashSalesHalala: cash.salesRecordedHalala,
    cashPurchasesHalala: cash.purchasesHalala,
    cashStockAdditionsHalala: cash.stockAdditionsHalala ?? 0,
    cashMovementCollectionsHalala,
    cashDepositsHalala: cash.depositsHalala,
    cashExpensesHalala: cash.expensesHalala,
    cashRefundsHalala: cash.refundsHalala,
    cashWithdrawalsHalala: cash.withdrawalsHalala,
    expectedHalala:
      openingHalala === null
        ? null
        : safeSum([
            openingHalala,
            cash.salesRecordedHalala,
            cashMovementCollectionsHalala,
            cash.depositsHalala,
            -cash.purchasesHalala,
            -(cash.stockAdditionsHalala ?? 0),
            -cash.expensesHalala,
            -cash.refundsHalala,
            -cash.withdrawalsHalala,
          ]),
    methods,
    sourceFingerprint: fingerprint({
      openingHalala,
      salesPayments: [...sources.salesPayments].sort((a, b) => a.id - b.id),
      purchases: [...sources.purchases].sort((a, b) => a.id - b.id),
      movementPayments: [...sources.movementPayments].sort(
        (a, b) => a.id - b.id
      ),
      entries: [...sources.entries].sort((a, b) => a.id - b.id),
      ...((sources.stockAdditionPayments ?? []).length ? { stockAdditionPayments: [...sources.stockAdditionPayments!].sort((a, b) => a.id - b.id) } : {}),
    }),
  };
}
