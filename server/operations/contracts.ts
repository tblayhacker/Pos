import { z } from "zod";

export const MAX_MONEY_HALALA = 2_147_483_647;
export const MAX_SOURCE_ROWS = 10_000;
export const paymentMethods = [
  "cash",
  "card",
  "mada_model",
  "bank_transfer",
  "tabby_model",
  "tamara_model",
  "emkan_model",
  "other",
] as const;
export const movementKinds = [
  "transfer",
  "custody",
  "pending_sale",
  "repair",
] as const;
export const movementStatuses = [
  "open",
  "received",
  "returned",
  "sold",
  "cancelled",
] as const;
export type PaymentMethod = (typeof paymentMethods)[number];
export type MovementKind = (typeof movementKinds)[number];
export type MovementStatus = (typeof movementStatuses)[number];
export type CollectionStatus =
  | "recorded"
  | "manual_confirmed"
  | "provider_confirmed"
  | "failed";
export const id = z.number().int().positive().max(MAX_MONEY_HALALA);
export const money = z.number().int().nonnegative().max(MAX_MONEY_HALALA);
export const positiveMoney = money.positive();
export const reason = z.string().trim().min(1).max(1000);
export const requestId = z.string().trim().min(8).max(80);
export const paymentMethod = z.enum(paymentMethods);

/** Gregorian only, with an explicit year range suitable for operational records. */
export function isSaudiDate(value: string): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "2000-01-01" ||
    value > "2099-12-31"
  )
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
export const saudiDate = z
  .string()
  .refine(isSaudiDate, "أدخل تاريخاً ميلادياً صحيحاً YYYY-MM-DD (2000–2099).");
export const movementListInput = z
  .object({
    branchId: id.optional(),
    status: z.enum(movementStatuses).optional(),
    kind: z.enum(movementKinds).optional(),
    search: z.string().trim().max(160).optional(),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).max(100000).default(0),
  })
  .strict();
export const movementCreateInput = z
  .object({
    requestId,
    branchId: id,
    imei: z.string().regex(/^\d{15}$/),
    kind: z.enum(movementKinds),
    destinationBranchId: id.optional(),
    recipientName: z.string().trim().min(1).max(160),
    reason,
    dueAt: z.coerce.date().optional(),
    expectedAmountHalala: positiveMoney.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.kind === "transfer" &&
      (!value.destinationBranchId ||
        value.destinationBranchId === value.branchId)
    )
      ctx.addIssue({
        code: "custom",
        message: "التحويل يتطلب فرع وجهة مختلفاً.",
        path: ["destinationBranchId"],
      });
    if (value.kind !== "transfer" && value.destinationBranchId !== undefined)
      ctx.addIssue({
        code: "custom",
        message: "الوجهة للـتحويل بين الفروع فقط.",
        path: ["destinationBranchId"],
      });
    if (
      value.kind === "pending_sale" &&
      value.expectedAmountHalala === undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "حدد قيمة البيع المعلق.",
        path: ["expectedAmountHalala"],
      });
    if (
      value.kind !== "pending_sale" &&
      value.expectedAmountHalala !== undefined
    )
      ctx.addIssue({
        code: "custom",
        message: "القيمة المستحقة للبيع المعلق فقط.",
        path: ["expectedAmountHalala"],
      });
  });
export const movementDetailInput = z.object({ movementId: id }).strict();
export const movementReceiveInput = z
  .object({ movementId: id, reason: reason.optional() })
  .strict();
export const movementReturnInput = z
  .object({ movementId: id, reason })
  .strict();
export const movementPaymentInput = z
  .object({
    requestId,
    movementId: id,
    method: paymentMethod,
    amountHalala: positiveMoney,
    reference: z.string().trim().max(160).optional(),
  })
  .strict();
export const movementConfirmInput = z
  .object({
    paymentId: id,
    reference: z.string().trim().min(1).max(160),
    reason,
  })
  .strict();
export const movementFinalizeInput = z
  .object({ movementId: id, reason, belowCostReason: reason.optional() })
  .strict();
export const cashPreviewInput = z
  .object({ branchId: id, date: saudiDate })
  .strict();
export const cashOpenInput = cashPreviewInput
  .extend({ openingHalala: money })
  .strict();
// movementId links a real refund to its collection, allowing an auditable physical return.
export const cashEntryInput = cashPreviewInput
  .extend({
    requestId,
    category: z.enum(["expense", "refund", "deposit", "withdrawal"]),
    method: paymentMethod,
    amountHalala: positiveMoney,
    reason,
    movementId: id.optional(),
  })
  .strict();
export const cashCloseInput = cashPreviewInput
  .extend({
    countedHalala: money,
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export const cashReopenInput = cashPreviewInput.extend({ reason }).strict();
export const cashListInput = z
  .object({
    branchId: id.optional(),
    from: saudiDate,
    to: saudiDate,
    limit: z.number().int().min(1).max(200).default(100),
    offset: z.number().int().min(0).max(100000).default(0),
  })
  .strict()
  .refine(
    v =>
      v.from <= v.to &&
      Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`) <=
        366 * 86400000,
    "الفترة لا تتجاوز 366 يوماً وبترتيب صحيح."
  );

export type MovementCreateInput = z.input<typeof movementCreateInput>;
export type MovementListInput = z.input<typeof movementListInput>;
export type CashEntryInput = z.input<typeof cashEntryInput>;
export type CashPreviewInput = z.input<typeof cashPreviewInput>;
export interface MovementPaymentRow {
  id: number;
  requestId: string;
  movementId: number;
  method: PaymentMethod;
  amountHalala: number;
  status: CollectionStatus;
  paidAt: Date;
  createdBy: number;
  confirmedBy: number | null;
  reference: string | null;
}
export interface MovementListItem {
  id: number;
  requestId: string;
  deviceId: number;
  imei: string;
  branchId: number;
  branchName: string | null;
  destinationBranchId: number | null;
  destinationBranchName: string | null;
  kind: MovementKind;
  status: MovementStatus;
  recipientName: string;
  reason: string;
  dueAt: Date | null;
  dispatchedAt: Date;
  createdBy: number;
  employeeName: string | null;
  closedAt: Date | null;
  closedBy: number | null;
  saleId: number | null;
  expectedAmountHalala: number | null;
  costHalala: number;
  company: string;
  model: string;
  color: string | null;
  capacity: string | null;
  condition: "new" | "used";
  collectedHalala: number;
  confirmedHalala: number;
  refundedHalala: number;
  remainingHalala: number | null;
  payments: MovementPaymentRow[];
}
export interface MovementListResult {
  items: MovementListItem[];
  total: number;
  limit: number;
  offset: number;
  lastUpdatedAt: Date;
}
export interface CashMethodTotals {
  method: PaymentMethod;
  salesRecordedHalala: number;
  salesManualRecordedHalala: number;
  salesUnconfirmedHalala: number;
  purchasesHalala: number;
  stockAdditionsHalala?: number;
  movementRecordedHalala: number;
  movementManualConfirmedHalala: number;
  movementProviderConfirmedHalala: number;
  depositsHalala: number;
  expensesHalala: number;
  refundsHalala: number;
  withdrawalsHalala: number;
}
export interface CashTotals {
  openingHalala: number | null;
  cashSalesHalala: number;
  cashPurchasesHalala: number;
  cashStockAdditionsHalala?: number;
  cashMovementCollectionsHalala: number;
  cashDepositsHalala: number;
  cashExpensesHalala: number;
  cashRefundsHalala: number;
  cashWithdrawalsHalala: number;
  expectedHalala: number | null;
  methods: CashMethodTotals[];
  sourceFingerprint: string;
}
export interface CashClosingSnapshot {
  id: number;
  cashDayId: number;
  branchId: number;
  date: string;
  revision: number;
  openingHalala: number;
  expectedHalala: number;
  countedHalala: number;
  varianceHalala: number;
  sourceFingerprint: string;
  snapshot: CashTotals;
  closedAt: Date;
  closedBy: number;
  note: string | null;
}
export interface CashEntryRow {
  id: number;
  requestId: string;
  branchId: number;
  date: string;
  category: "expense" | "refund" | "deposit" | "withdrawal";
  method: PaymentMethod;
  amountHalala: number;
  reason: string;
  movementId: number | null;
  createdBy: number;
  createdAt: Date;
}
export interface CashPreviewResult extends CashTotals {
  branchId: number;
  date: string;
  status: "not_opened" | "open" | "closed";
  cashDayId: number | null;
  countedHalala: number | null;
  varianceHalala: number | null;
  needsReview: boolean;
  latestClosing: CashClosingSnapshot | null;
  closings: CashClosingSnapshot[];
  entries: CashEntryRow[];
  sourceCounts: {
    salesPayments: number;
    purchases: number;
    stockAdditions: number;
    movementPayments: number;
    entries: number;
  };
  lastUpdatedAt: Date;
}
export interface CashDayListItem {
  id: number;
  branchId: number;
  branchName: string | null;
  date: string;
  openingHalala: number;
  status: "open" | "closed";
  revision: number;
  currentClosingId: number | null;
  openedBy: number;
  openedAt: Date;
  reopenedBy: number | null;
  reopenedAt: Date | null;
  reopenReason: string | null;
}
export interface CashDayListResult {
  items: CashDayListItem[];
  total: number;
  limit: number;
  offset: number;
  lastUpdatedAt: Date;
}
