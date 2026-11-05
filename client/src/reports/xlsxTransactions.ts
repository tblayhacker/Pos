import type { ReportData, ReportPayment } from "@shared/reporting";
import type { Workbook } from "exceljs";
import {
  confirmationLabels,
  methodLabels,
  movementLabels,
  stateLabels,
} from "./format";
import {
  amount,
  text,
  sar,
  integer,
  deviceColumns,
  deviceValues,
  paymentState,
  sheet,
  type ExportRow,
} from "./xlsxWorkbook";
export function sales(workbook: Workbook, report: ReportData) {
  const rows: ExportRow[] = report.sales.flatMap(invoice =>
    invoice.items.map(item => [
      invoice.transactionId,
      invoice.soldAt,
      invoice.date,
      invoice.branchName,
      invoice.employeeName,
      ...deviceValues(item),
      amount(item.costHalala),
      amount(item.unitPriceHalala),
      amount(item.grossProfitHalala),
      invoice.status === "completed"
        ? "مسجلة"
        : invoice.status === "returned"
          ? "مرتجعة"
          : "بانتظار المزامنة",
    ])
  );
  sheet(
    workbook,
    report,
    "الأجهزة المباعة",
    [
      text("الفاتورة", 42),
      text("التاريخ والوقت ISO", 29),
      text("اليوم السعودي", 18),
      text("الفرع"),
      text("الموظف"),
      ...deviceColumns,
      sar("تكلفة الشراء"),
      sar("سعر البيع"),
      sar("الربح الإجمالي قبل عكس المرتجعات"),
      text("حالة الفاتورة"),
    ],
    rows,
    "صف لكل جهاز. دفعات الفاتورة لا تكرر ولا توزّع على هذه الصفوف؛ راجع ورقة مدفوعات الفواتير. البحث عن جهاز يعرض فاتورته كاملة."
  );
}
export function payments(workbook: Workbook, report: ReportData) {
  const columns = [
    text("المصدر", 29),
    text("الفاتورة / الحركة", 42),
    text("التاريخ ISO", 29),
    text("الفرع"),
    text("الموظف"),
    text("الوسيلة"),
    sar("مبلغ الدفعة"),
    text("حالة التسجيل"),
    text("دليل المراجعة"),
    sar("إجمالي الفاتورة — مرة واحدة"),
    sar("رصيد الاستبدال — مرة واحدة"),
    sar("مستحق الفاتورة — مرة واحدة"),
    text("ملاحظة", 60),
  ];
  const rows: ExportRow[] = [];
  report.sales.forEach(invoice => {
    const entries: (ReportPayment | null)[] = invoice.payments.length
      ? invoice.payments
      : [null];
    entries.forEach((payment, index) =>
      rows.push([
        payment?.source === "pending_sale"
          ? "تحصيل معلق سابق — ليس قبضاً جديداً"
          : "دفعة فاتورة",
        invoice.transactionId,
        payment?.collectedAt ?? invoice.soldAt,
        invoice.branchName,
        invoice.employeeName,
        payment
          ? (methodLabels[payment.method] ?? payment.method)
          : "لا دفعات مرتبطة",
        payment ? amount(payment.amountHalala) : null,
        payment ? paymentState[payment.status] : "",
        payment
          ? (confirmationLabels[payment.evidence] ?? payment.evidence)
          : "",
        index === 0 ? amount(invoice.grossHalala) : null,
        index === 0 ? amount(invoice.tradeInCreditHalala) : null,
        index === 0 ? amount(invoice.dueHalala) : null,
        payment?.status === "failed"
          ? "مستبعدة من المبالغ المسجلة غير الفاشلة"
          : "التسجيل لا يعني تأكيد مزود أو إثبات اتصال بوابة دفع",
      ])
    );
  });
  report.movements.periodReceipts.forEach(receipt =>
    rows.push([
      "تحصيل حركة خلال الفترة",
      `حركة #${receipt.movementId}`,
      receipt.collectedAt ?? receipt.date,
      report.branches.find(branch => branch.id === receipt.branchId)?.name ??
        "فرع مصرح به",
      "",
      methodLabels[receipt.method] ?? receipt.method,
      amount(receipt.amountHalala),
      paymentState[receipt.status],
      confirmationLabels[receipt.evidence] ?? receipt.evidence,
      null,
      null,
      null,
      "مسار مستقل عن دفعات الفواتير؛ لا تجمع مع تحصيل معلق سابق في الفاتورة",
    ])
  );
  sheet(
    workbook,
    report,
    "مدفوعات الفواتير",
    columns,
    rows,
    "إجماليات كل فاتورة تظهر مرة واحدة فقط. استخدم مرشح المصدر: تحصيل الحركة بتاريخ قبضه مستقل، والتحصيل السابق المرتبط بفاتورة ليس قبضاً جديداً. لا تجمع مصادر القبض معاً دون تسوية."
  );
}
export function stockAdditions(workbook: Workbook, report: ReportData) {
  if (report.stockAdditions === undefined) return;
  const rows: ExportRow[] = report.stockAdditions.flatMap(row => row.payments.map((p, i) => [row.transactionId, row.addedAt, row.branchName, row.employeeName, ...deviceValues(row), row.reason, i === 0 ? amount(row.costHalala) : null, methodLabels[p.method], amount(p.amountHalala), p.method === "bank_transfer" ? "مصروف مخزون بنكي" : p.method === "cash" ? "صرف مخزون نقدي" : "دفع فعلي آخر"]));
  sheet(workbook, report, "إضافة مخزون", [text("مرجع الحركة", 42), text("التاريخ ISO", 29), text("الفرع"), text("المنفذ"), ...deviceColumns, text("السبب"), sar("التكلفة — مرة واحدة"), text("الوسيلة"), sar("المبلغ المدفوع"), text("التصنيف")], rows, "حركة مستقلة عن مشتريات العملاء؛ التكلفة تظهر مرة واحدة والدفعات كل على حدة. لا تجمع مجدداً كإيراد أو مصروف يدوي.");
}
export function purchases(workbook: Workbook, report: ReportData) {
  const rows: ExportRow[] = report.purchases.map(row => [
    row.transactionId,
    row.purchasedAt,
    row.date,
    row.branchName,
    row.employeeName,
    ...deviceValues(row),
    amount(row.costHalala),
    row.paymentLabel,
    row.isTradeIn ? "نعم — غير نقدي" : "لا",
    row.status === "completed" ? "مسجلة" : "بانتظار المزامنة",
  ]);
  sheet(
    workbook,
    report,
    "المشتريات",
    [
      text("مرجع الشراء", 42),
      text("التاريخ ISO", 29),
      text("اليوم السعودي", 18),
      text("الفرع"),
      text("الموظف"),
      ...deviceColumns,
      sar("تكلفة الشراء"),
      text("طريقة الشراء", 35),
      text("استبدال"),
      text("حالة التسجيل"),
    ],
    rows,
    "مشتريات الاستبدال مستقلة عن فاتورة البيع وقيمتها غير نقدية؛ تحويل الفروع ليس شراءً جديداً."
  );
}
