import type {
  ReportBranch,
  ReportCashSummary,
  ReportData,
  ReportInsight,
  ReportInput,
  ReportInventorySnapshot,
  ReportMovement,
  ReportPayment,
  ReportPaymentBreakdown,
  ReportPaymentMethod,
  ReportPendingReceipt,
  ReportPurchase,
  ReportRange,
  ReportReturn,
  ReportSale,
  ReportSummary,
  ReportStockAddition,
} from "../../shared/reporting";
import { inventorySearchTerms } from "../pos.helpers";
import { reportDateKeys, REPORT_ROW_LIMIT } from "./dates";

export const PAYMENT_LABELS: Record<ReportPaymentMethod, string> = {
  cash: "نقد",
  card: "بطاقة / فيزا",
  bank_transfer: "تحويل بنكي",
  mada_model: "مدى / شبكة",
  tabby_model: "تابي",
  tamara_model: "تمارا",
  emkan_model: "إمكان",
  other: "أخرى",
};
const EXTERNAL_METHODS = new Set<ReportPaymentMethod>([
  "card",
  "mada_model",
  "tabby_model",
  "tamara_model",
  "emkan_model",
]);

export function isUnresolvedPayment(payment: ReportPayment): boolean {
  return (
    payment.status !== "failed" &&
    (payment.status === "pending" ||
      (EXTERNAL_METHODS.has(payment.method) && payment.evidence === "recorded"))
  );
}

export function paymentBreakdown(
  payments: ReportPayment[]
): ReportPaymentBreakdown[] {
  const methods: ReportPaymentMethod[] = [
    "cash",
    "card",
    "mada_model",
    "bank_transfer",
    "tabby_model",
    "tamara_model",
    "emkan_model",
    "other",
  ];
  return methods.map(method => {
    const selected = payments.filter(payment => payment.method === method);
    const sum = (predicate: (payment: ReportPayment) => boolean) =>
      selected.reduce(
        (total, payment) =>
          total + (predicate(payment) ? payment.amountHalala : 0),
        0
      );
    return {
      method,
      label: PAYMENT_LABELS[method],
      recordedHalala: sum(payment => payment.status !== "failed"),
      completedHalala: sum(payment => payment.status === "completed"),
      pendingHalala: sum(payment => payment.status === "pending"),
      failedHalala: sum(payment => payment.status === "failed"),
      manualReviewedHalala: sum(
        payment =>
          payment.status === "completed" &&
          payment.evidence === "manual_reviewed"
      ),
      providerConfirmedHalala: sum(
        payment =>
          payment.status === "completed" &&
          payment.evidence === "provider_confirmed"
      ),
      unresolvedHalala: sum(isUnresolvedPayment),
    };
  });
}

export function emptySummary(): ReportSummary {
  return {
    salesCount: 0,
    devicesSold: 0,
    purchasesCount: 0,
    returnsCount: 0,
    grossSalesHalala: 0,
    salesCostHalala: 0,
    grossProfitHalala: 0,
    dueHalala: 0,
    tradeInCreditHalala: 0,
    purchaseCostHalala: 0,
    tradeInPurchaseCostHalala: 0,
    returnGrossHalala: 0,
    returnCostHalala: 0,
    netSalesHalala: 0,
    adjustedGrossProfitHalala: 0,
    pendingSyncSalesCount: 0,
    pendingSyncPurchasesCount: 0,
  };
}

export function summarize(
  sales: ReportSale[],
  purchases: ReportPurchase[],
  returns: ReportReturn[]
): ReportSummary {
  const summary = emptySummary();
  for (const sale of sales) {
    summary.salesCount++;
    summary.devicesSold += sale.items.length;
    summary.grossSalesHalala += sale.grossHalala;
    summary.salesCostHalala += sale.costHalala;
    summary.dueHalala += sale.dueHalala;
    summary.tradeInCreditHalala += sale.tradeInCreditHalala;
    if (sale.status === "pending_sync") summary.pendingSyncSalesCount++;
  }
  for (const purchase of purchases) {
    summary.purchasesCount++;
    summary.purchaseCostHalala += purchase.costHalala;
    if (purchase.isTradeIn)
      summary.tradeInPurchaseCostHalala += purchase.costHalala;
    if (purchase.status === "pending_sync") summary.pendingSyncPurchasesCount++;
  }
  for (const returned of returns) {
    summary.returnsCount++;
    summary.returnGrossHalala += returned.unitPriceHalala;
    summary.returnCostHalala += returned.costHalala;
  }
  summary.grossProfitHalala =
    summary.grossSalesHalala - summary.salesCostHalala;
  summary.netSalesHalala = summary.grossSalesHalala - summary.returnGrossHalala;
  summary.adjustedGrossProfitHalala =
    summary.grossProfitHalala -
    (summary.returnGrossHalala - summary.returnCostHalala);
  return summary;
}

export function isTradeInPurchase(
  transactionId: string,
  method: string
): boolean {
  return (
    transactionId.endsWith(".tradein") ||
    ["tradein", "trade_in", "استبدال"].includes(method.toLowerCase().trim())
  );
}

export function purchasePaymentLabel(
  transactionId: string,
  method: string
): string {
  if (isTradeInPurchase(transactionId, method))
    return "استبدال — رصيد غير نقدي";
  return PAYMENT_LABELS[method as ReportPaymentMethod] ?? "وسيلة أخرى مسجلة";
}

export function matchesReportSearch(
  search: string,
  values: unknown[]
): boolean {
  const terms = inventorySearchTerms(search);
  if (!terms.length) return true;
  const haystack = inventorySearchTerms(
    values.filter(value => value != null).join(" ")
  ).join(" ");
  return terms.every(term => haystack.includes(term));
}
const deviceValues = (device: {
  imei: string;
  company: string;
  model: string;
  color: string | null;
  capacity: string | null;
}) => [
  device.imei,
  device.company,
  device.model,
  device.color,
  device.capacity,
];

export type ReportRecords = {
  branches: ReportBranch[];
  sales: ReportSale[];
  purchases: ReportPurchase[];
  stockAdditions?: ReportStockAddition[];
  returns: ReportReturn[];
  currentOpen: ReportMovement[];
  movementHistory: ReportMovement[];
  periodReceipts: ReportPendingReceipt[];
  receiptMovements?: ReportMovement[];
  inventoryCurrent: ReportInventorySnapshot[];
  cash: ReportCashSummary[];
};

const riyal = (halala: number) =>
  `${new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(halala / 100)} ر.س`;

function buildInsights(
  report: Pick<ReportData, "summary" | "sales" | "movements" | "cash" | "range">
): ReportInsight[] {
  const { summary, sales, movements, cash } = report;
  const insights: ReportInsight[] = [
    {
      id: "period-summary",
      severity: "info",
      title: "ملخص محسوب من السجلات",
      text: `سُجلت ${summary.salesCount} فاتورة بيع تضم ${summary.devicesSold} جهازاً. إجمالي أسعار البيع ${riyal(summary.grossSalesHalala)}، والمرتجعات بتاريخ إرجاعها ${riyal(summary.returnGrossHalala)}، وصافي المبيعات ${riyal(summary.netSalesHalala)}. الربح الإجمالي التشغيلي المعدل ${riyal(summary.adjustedGrossProfitHalala)}؛ ليس صافي ربح ولا ربحاً ضريبياً.`,
      target: { tab: "sales" },
    },
  ];
  if (summary.tradeInCreditHalala)
    insights.push({
      id: "trade-in",
      severity: "info",
      title: "رصيد الاستبدال غير نقدي",
      text: `رصيد الاستبدال ${riyal(summary.tradeInCreditHalala)} ضمن قيمة الأجهزة المباعة؛ المستحق على فواتير البيع ${riyal(summary.dueHalala)}. شراء الأجهزة المستلمة مسجل مستقلاً ولا يمثل صرفاً نقدياً بمجرد الاستبدال.`,
      target: { tab: "purchases" },
    });
  for (const sale of sales) {
    const unresolved = sale.payments.filter(isUnresolvedPayment);
    if (unresolved.length)
      insights.push({
        id: `unresolved-sale-${sale.id}`,
        severity: "warning",
        title: "دفعات تحتاج مراجعة",
        text: `الفاتورة ${sale.transactionId}: ${riyal(unresolved.reduce((sum, payment) => sum + payment.amountHalala, 0))} مسجلة دون إثبات المراجعة المطلوبة. اكتمال تسجيل الفاتورة ليس تأكيداً من مزود الدفع.`,
        target: {
          tab: "payments",
          branchId: sale.branchId,
          saleId: sale.id,
          imei: sale.items[0]?.imei,
        },
      });
    if (sale.status === "pending_sync")
      insights.push({
        id: `pending-sync-${sale.id}`,
        severity: "warning",
        title: "فاتورة بحالة انتظار المزامنة",
        text: `الفاتورة ${sale.transactionId} موجودة على الخادم بحالة انتظار المزامنة؛ هذه الحالة منفصلة عن مراجعة الدفع. لا يشمل التقرير عمليات لم تصل إلى الخادم.`,
        target: { tab: "sales", branchId: sale.branchId, saleId: sale.id },
      });
  }
  for (const movement of movements.currentOpen) {
    if (movement.overdue)
      insights.push({
        id: `overdue-${movement.id}`,
        severity: "warning",
        title: "جهاز تجاوز موعد العودة",
        text: `الجهاز ${movement.imei} (${movement.company} ${movement.model}) لم تُغلق حركته رغم تجاوز موعد العودة المسجل.`,
        target: {
          tab: "movements",
          branchId: movement.branchId,
          movementId: movement.id,
          imei: movement.imei,
        },
      });
    if (movement.kind === "pending_sale" && movement.balanceHalala > 0)
      insights.push({
        id: `pending-balance-${movement.id}`,
        severity: "warning",
        title: "رصيد بيع معلق قائم الآن",
        text: `الجهاز ${movement.imei}: المتبقي غير المحصل ${riyal(movement.balanceHalala)} من مستحق ${riyal(movement.dueHalala)}. هذا رصيد حالي بصرف النظر عن تاريخ خروج الجهاز، وليس إيراد بيع مكتمل.`,
        target: {
          tab: "movements",
          branchId: movement.branchId,
          movementId: movement.id,
          imei: movement.imei,
        },
      });
    const grossUnreviewedHalala =
      movement.collectedHalala +
      movement.refundedHalala -
      movement.confirmedHalala;
    if (
      movement.kind === "pending_sale" &&
      movement.collectedHalala > 0 &&
      grossUnreviewedHalala > 0
    )
      insights.push({
        id: `current-unreviewed-${movement.id}`,
        severity: "warning",
        title: "تحصيل قائم يحتاج مراجعة",
        text: `الجهاز ${movement.imei}: للحركة تحصيلات مسجلة دون مراجعة بقيمة ${riyal(grossUnreviewedHalala)} قبل الردود المرتبطة. هذه حالة حالية ولو سبق التحصيل الفترة المحددة؛ التسجيل وحده لا يعتمد البيع ولا يثبت تأكيد مزود.`,
        target: {
          tab: "movements",
          branchId: movement.branchId,
          movementId: movement.id,
          imei: movement.imei,
        },
      });
  }
  for (const receipt of movements.periodReceipts.filter(isUnresolvedPayment))
    insights.push({
      id: `unresolved-receipt-${receipt.id}`,
      severity: "warning",
      title: "تحصيل معلق غير مراجع",
      text: `تحصيل الجهاز ${receipt.imei} بقيمة ${riyal(receipt.amountHalala)} يحتاج مراجعة؛ يعرض منفصلاً عن مدفوعات الفواتير المكتملة.`,
      target: {
        tab: "movements",
        branchId: receipt.branchId,
        movementId: receipt.movementId,
        imei: receipt.imei,
      },
    });
  for (const branch of cash.branches) {
    if (branch.openingHalala === null)
      insights.push({
        id: `missing-opening-${branch.branchId}`,
        severity: "warning",
        title: "رصيد افتتاح غير مسجل",
        text: `${branch.branchName} — ${branch.date}: لم يسجل رصيد الافتتاح؛ النقد المتوقع غير معلوم ولا يُفترض صفراً.`,
        target: { tab: "cash", branchId: branch.branchId, date: branch.date },
      });
    if (branch.needsReview)
      insights.push({
        id: `closing-review-${branch.branchId}`,
        severity: "critical",
        title: "التقفيل يحتاج مراجعة",
        text: `${branch.branchName} — ${branch.date}: تغيرت حركات اليوم بعد لقطة التقفيل. اللقطة المحفوظة لم تُعدل تلقائياً؛ راجع الحركات وأعد التقفيل حسب الصلاحية.`,
        target: { tab: "cash", branchId: branch.branchId, date: branch.date },
      });
    if (branch.varianceHalala !== null && branch.varianceHalala !== 0)
      insights.push({
        id: `variance-${branch.branchId}`,
        severity: "critical",
        title: "فرق في الصندوق",
        text: `${branch.branchName} — ${branch.date}: فرق المعدود عن المتوقع ${riyal(branch.varianceHalala)}.`,
        target: { tab: "cash", branchId: branch.branchId, date: branch.date },
      });
  }
  return insights;
}

/** Pure calculation layer: inputs must already be authorized and range-bounded. */
export function buildReport(
  records: ReportRecords,
  input: ReportInput,
  range: ReportRange,
  now = new Date()
): ReportData {
  const search = input.search?.trim() ?? "";
  // Match an entire invoice, preserving all its items AND exactly one payment list.
  const sales = records.sales.filter(sale =>
    matchesReportSearch(search, [
      sale.transactionId,
      sale.employeeName,
      sale.branchName,
      ...sale.items.flatMap(deviceValues),
    ])
  );
  const purchases = records.purchases.filter(purchase =>
    matchesReportSearch(search, [
      purchase.transactionId,
      purchase.employeeName,
      purchase.branchName,
      ...deviceValues(purchase),
    ])
  );
  const returns = records.returns.filter(returned =>
    matchesReportSearch(search, [
      returned.transactionId,
      returned.employeeName,
      returned.branchName,
      ...deviceValues(returned),
    ])
  );
  const filterMovement = (movement: ReportMovement) =>
    matchesReportSearch(search, [
      movement.transactionId,
      movement.employeeName,
      movement.branchName,
      movement.recipient,
      ...deviceValues(movement),
    ]);
  const currentOpen = records.currentOpen.filter(filterMovement);
  const history = records.movementHistory.filter(filterMovement);
  const matchingMovementIds = new Set(
    [
      ...currentOpen,
      ...history,
      ...(records.receiptMovements ?? []).filter(filterMovement),
    ].map(movement => movement.id)
  );
  const periodReceipts = records.periodReceipts.filter(
    receipt =>
      !search ||
      matchingMovementIds.has(receipt.movementId) ||
      matchesReportSearch(search, [receipt.imei, receipt.movementTransactionId])
  );
  const currentPending = currentOpen.filter(
    movement => movement.kind === "pending_sale"
  );
  const summary = summarize(sales, purchases, returns);
  const report: ReportData = {
    range,
    search,
    branches: records.branches,
    summary,
    branchSummaries: records.branches.map(branch => ({
      ...branch,
      summary: summarize(
        sales.filter(sale => sale.branchId === branch.id),
        purchases.filter(purchase => purchase.branchId === branch.id),
        returns.filter(returned => returned.branchId === branch.id)
      ),
    })),
    dailySeries: reportDateKeys(range).map(date => ({
      date,
      summary: summarize(
        sales.filter(sale => sale.date === date),
        purchases.filter(purchase => purchase.date === date),
        returns.filter(returned => returned.date === date)
      ),
    })),
    paymentBreakdown: paymentBreakdown(
      sales.flatMap(sale =>
        sale.payments.filter(payment => payment.source === "sale")
      )
    ),
    sales,
    purchases,
    stockAdditions: (records.stockAdditions ?? []).filter(row => matchesReportSearch(search, [row.transactionId, row.employeeName, row.branchName, row.reason, ...deviceValues(row)])),
    returns,
    movements: {
      currentOpen,
      currentOpenTotal: currentOpen.length,
      history,
      periodReceipts,
      currentPendingDueHalala: currentPending.reduce(
        (sum, movement) => sum + movement.dueHalala,
        0
      ),
      currentPendingCollectedHalala: currentPending.reduce(
        (sum, movement) => sum + movement.collectedHalala,
        0
      ),
      currentPendingConfirmedHalala: currentPending.reduce(
        (sum, movement) => sum + movement.confirmedHalala,
        0
      ),
      currentPendingRefundedHalala: currentPending.reduce(
        (sum, movement) => sum + movement.refundedHalala,
        0
      ),
      currentPendingBalanceHalala: currentPending.reduce(
        (sum, movement) => sum + movement.balanceHalala,
        0
      ),
      receiptBreakdown: paymentBreakdown(periodReceipts),
    },
    inventoryCurrent: records.inventoryCurrent,
    cash: {
      date: range.to,
      scope: "branch_day_unfiltered",
      branches: records.cash,
    },
    insights: [],
    lastUpdatedAt: now.toISOString(),
    meta: {
      source: "server_database",
      status: "fresh",
      timezone: "Asia/Riyadh",
      rowLimit: REPORT_ROW_LIMIT,
      complete: true,
      narrative: "calculated_rules",
      searchScope: "period_rows_and_current_movements",
      warnings: [
        "المصدر سجلات الخادم فقط؛ لا يشمل عمليات غير مزامنة لم تصل إليه. وقت التحديث وقت إنشاء هذا التقرير وليس دليلاً على اتصال كل فرع.",
        "الملخص العربي محسوب بقواعد من السجلات وليس تحليلاً مولداً من خدمة ذكاء اصطناعي.",
        "المرتجع مخزني ولا يثبت رد أموال. الربح المعروض إجمالي تشغيلي وليس صافي ربح أو وعاءً ضريبياً.",
        "توزيع مدفوعات الفواتير حسب تاريخ البيع؛ تحصيلات البيع المعلق حسب تاريخ التحصيل وتعرض مستقلة بلا تكرار.",
        "المخزون والحركات المفتوحة أرصدة حالية؛ الصندوق ليوم نهاية الفترة كاملاً وغير متأثر ببحث الأجهزة.",
      ],
    },
  };
  report.insights = buildInsights(report);
  if (report.stockAdditions?.length) report.insights.push({ id: "stock-addition-period", severity: "info", title: "إضافة مخزون مستقلة عن المشتريات والإيراد", text: `سُجلت ${report.stockAdditions.length} إضافة بتكلفة ${riyal(report.stockAdditions.reduce((sum, row) => sum + row.costHalala, 0))}. تزيد المخزون بالتكلفة، وتصرف دفعات النقد من الصندوق والتحويلات كمصروف مخزون بنكي؛ لا تدخل مرة أخرى في مشتريات العملاء أو المصروفات اليدوية.`, target: { tab: "purchases" } });
  return report;
}
