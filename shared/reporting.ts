/** Manager-only reporting contracts. Money is integer halala; timestamps are ISO UTC.
 * No customer identity, credentials, or untrusted provider assertions belong here.
 */
export type ReportInput = {
  from: string;
  to: string;
  branchId?: number;
  search?: string;
};
export type ReportRange = {
  from: string;
  to: string;
  start: string;
  end: string;
  timezone: "Asia/Riyadh";
  days: number;
};
export type ReportBranch = { id: number; name: string; code: string };
export type ReportDevice = {
  deviceId: number;
  imei: string;
  company: string;
  model: string;
  color: string | null;
  capacity: string | null;
  condition: "new" | "used";
};
export type ReportPaymentMethod =
  | "cash"
  | "card"
  | "bank_transfer"
  | "mada_model"
  | "tabby_model"
  | "tamara_model"
  | "emkan_model"
  | "other";
export type PaymentEvidence =
  | "recorded"
  | "manual_reviewed"
  | "provider_confirmed";
export type ReportPayment = {
  id: number;
  method: ReportPaymentMethod;
  amountHalala: number;
  status: "pending" | "completed" | "failed";
  /** A legacy completed status alone is NOT evidence of provider confirmation. */
  evidence: PaymentEvidence;
  source: "sale" | "pending_sale";
  collectedAt: string | null;
};
export type ReportSaleItem = ReportDevice & {
  id: number;
  unitPriceHalala: number;
  costHalala: number;
  grossProfitHalala: number;
};
export type ReportSale = {
  id: number;
  transactionId: string;
  branchId: number;
  branchName: string;
  soldAt: string;
  date: string;
  employeeName: string;
  status: "pending_sync" | "completed" | "returned";
  items: ReportSaleItem[];
  /** Payments belong to an invoice, never repeated/allocated across device rows. */
  payments: ReportPayment[];
  grossHalala: number;
  costHalala: number;
  grossProfitHalala: number;
  dueHalala: number;
  tradeInCreditHalala: number;
  recordedPaymentHalala: number;
  pendingPaymentHalala: number;
};
export type ReportPurchase = ReportDevice & {
  id: number;
  transactionId: string;
  branchId: number;
  branchName: string;
  purchasedAt: string;
  date: string;
  employeeName: string;
  costHalala: number;
  paymentMethod: string;
  paymentLabel: string;
  isTradeIn: boolean;
  status: "pending_sync" | "completed";
};
export type ReportStockAddition = ReportDevice & {
  id: number; source: "stockAddition"; transactionId: string; branchId: number; branchName: string;
  addedAt: string; date: string; employeeName: string; createdBy: number;
  costHalala: number; suggestedPriceHalala: number | null; reason: string;
  payments: { id: number; method: "cash" | "bank_transfer" | "other"; amountHalala: number }[];
};
export type ReportReturn = ReportDevice & {
  id: number;
  saleId: number;
  saleItemId: number;
  transactionId: string;
  branchId: number;
  branchName: string;
  returnedAt: string;
  date: string;
  employeeName: string;
  disposition: "restock" | "repair" | "damaged";
  unitPriceHalala: number;
  costHalala: number;
  grossProfitReversalHalala: number;
  /** Current returns are inventory events, NOT proof that money was refunded. */
  cashRefundRecorded: false;
};
export type ReportSummary = {
  salesCount: number;
  devicesSold: number;
  purchasesCount: number;
  returnsCount: number;
  grossSalesHalala: number;
  salesCostHalala: number;
  grossProfitHalala: number;
  dueHalala: number;
  tradeInCreditHalala: number;
  purchaseCostHalala: number;
  tradeInPurchaseCostHalala: number;
  returnGrossHalala: number;
  returnCostHalala: number;
  netSalesHalala: number;
  /** (period gross - period cost) - (period return prices - historical return costs).
   * This is an operational gross-profit metric, not net income or taxable profit.
   */
  adjustedGrossProfitHalala: number;
  pendingSyncSalesCount: number;
  pendingSyncPurchasesCount: number;
};
export type ReportBranchSummary = ReportBranch & { summary: ReportSummary };
export type ReportDailySummary = { date: string; summary: ReportSummary };
export type ReportPaymentBreakdown = {
  method: ReportPaymentMethod;
  label: string;
  /** All nonfailed invoice payment amounts; the following columns are subsets. */
  recordedHalala: number;
  completedHalala: number;
  pendingHalala: number;
  failedHalala: number;
  manualReviewedHalala: number;
  providerConfirmedHalala: number;
  unresolvedHalala: number;
};
export type ReportMovement = ReportDevice & {
  id: number;
  transactionId: string;
  branchId: number;
  branchName: string;
  destinationBranchId: number | null;
  kind: "transfer" | "custody" | "pending_sale" | "maintenance";
  status: string;
  recipient: string;
  reason: string;
  employeeName: string;
  dispatchedAt: string;
  expectedReturnAt: string | null;
  resolvedAt: string | null;
  overdue: boolean;
  dueHalala: number;
  /** Current net held receipts after explicit linked refunds, across all dates. */
  collectedHalala: number;
  /** Gross receipts with explicit manual/provider evidence, before refunds. */
  confirmedHalala: number;
  refundedHalala: number;
  balanceHalala: number;
};
export type ReportPendingReceipt = ReportPayment & {
  source: "pending_sale";
  movementId: number;
  movementTransactionId: string;
  branchId: number;
  imei: string;
  date: string;
};
export type ReportInventorySnapshot = {
  branchId: number;
  availableDevices: number;
  availableCostHalala: number;
  reservedDevices: number;
  reservedCostHalala: number;
};
export type ReportCashSummary = {
  branchId: number;
  branchName: string;
  date: string;
  openingHalala: number | null;
  salesCashHalala: number;
  purchasesCashHalala: number;
  stockAdditionsCashHalala?: number;
  pendingCollectionsCashHalala: number;
  otherReceiptsHalala: number;
  expensesHalala: number;
  withdrawalsHalala: number;
  refundsHalala: number;
  /** Current recalculated expected balance, not a silently overwritten closing. */
  expectedHalala: number | null;
  closingExpectedHalala: number | null;
  /** Actual and variance belong to the saved closing, if currently closed. */
  actualHalala: number | null;
  varianceHalala: number | null;
  status: "not_opened" | "open" | "closed" | "reopened";
  closingId: number | null;
  closedAt: string | null;
  needsReview: boolean;
};
export type ReportDrilldown = {
  tab: "sales" | "purchases" | "returns" | "payments" | "movements" | "cash";
  branchId?: number;
  imei?: string;
  saleId?: number;
  movementId?: number;
  date?: string;
};
export type ReportInsight = {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  text: string;
  target: ReportDrilldown;
};
export type ReportData = {
  range: ReportRange;
  search: string;
  branches: ReportBranch[];
  summary: ReportSummary;
  branchSummaries: ReportBranchSummary[];
  dailySeries: ReportDailySummary[];
  /** Invoice payments only. Movement collections are a separate receipt stream. */
  paymentBreakdown: ReportPaymentBreakdown[];
  sales: ReportSale[];
  purchases: ReportPurchase[];
  stockAdditions?: ReportStockAddition[];
  returns: ReportReturn[];
  movements: {
    /** Current open positions regardless of dispatch date, NOT a period flow. */
    currentOpen: ReportMovement[];
    currentOpenTotal: number;
    currentPendingDueHalala: number;
    currentPendingCollectedHalala: number;
    currentPendingConfirmedHalala: number;
    currentPendingRefundedHalala: number;
    currentPendingBalanceHalala: number;
    /** Dispatched OR resolved within the selected period. */
    history: ReportMovement[];
    /** Receipts dated at collection; excludes invoice payment aggregation. */
    periodReceipts: ReportPendingReceipt[];
    receiptBreakdown: ReportPaymentBreakdown[];
  };
  /** Current inventory, intentionally independent of period and search. */
  inventoryCurrent: ReportInventorySnapshot[];
  /** Cash is always the unfiltered full branch/day at range.to, NOT period total. */
  cash: {
    date: string;
    scope: "branch_day_unfiltered";
    branches: ReportCashSummary[];
  };
  insights: ReportInsight[];
  lastUpdatedAt: string;
  meta: {
    source: "server_database";
    status: "fresh";
    timezone: "Asia/Riyadh";
    rowLimit: number;
    complete: true;
    narrative: "calculated_rules";
    searchScope: "period_rows_and_current_movements";
    warnings: string[];
  };
};
