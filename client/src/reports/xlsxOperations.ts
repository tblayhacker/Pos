import type { ReportData, ReportMovement } from "@shared/reporting";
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
export function movements(workbook: Workbook, report: ReportData) {
  const row = (scope: string, m: ReportMovement): ExportRow => [
    scope,
    String(m.id),
    m.transactionId,
    m.branchName,
    m.destinationBranchId
      ? (report.branches.find(branch => branch.id === m.destinationBranchId)
          ?.name ?? "وجهة مصرح بها")
      : "",
    ...deviceValues(m),
    movementLabels[m.kind],
    stateLabels[m.status] ?? m.status,
    m.recipient,
    m.reason,
    m.employeeName,
    m.dispatchedAt,
    m.expectedReturnAt,
    m.resolvedAt,
    m.overdue ? "نعم" : "لا",
    amount(m.dueHalala),
    amount(m.collectedHalala),
    amount(m.confirmedHalala),
    amount(m.refundedHalala),
    amount(m.balanceHalala),
  ];
  sheet(
    workbook,
    report,
    "الحركات",
    [
      text("النطاق", 33),
      text("رقم الحركة", 17),
      text("مرجع الحركة", 42),
      text("فرع المصدر"),
      text("فرع الوجهة"),
      ...deviceColumns,
      text("نوع الحركة"),
      text("الحالة"),
      text("الجهة المستلمة", 32),
      text("السبب", 50),
      text("الموظف"),
      text("وقت الخروج ISO", 29),
      text("العودة المتوقعة ISO", 29),
      text("وقت الإغلاق ISO", 29),
      text("متأخرة", 14),
      sar("المستحق"),
      sar("صافي المحصل بعد الرد"),
      sar("المراجع أو المؤكد قبل الرد"),
      sar("المردود"),
      sar("غير المحصل"),
    ],
    [
      ...report.movements.currentOpen.map(m =>
        row("مفتوحة الآن — مستقل عن الفترة", m)
      ),
      ...report.movements.history.map(m => row("خرجت أو أغلقت خلال الفترة", m)),
    ],
    "الحركة قد تظهر في النطاقين؛ لا تجمع القائمتين كعمليات مستقلة. التحويل والعهدة والصيانة ليست مبيعات؛ راجع تحصيلات الفترة في ورقة مدفوعات الفواتير، بمرشح المصدر."
  );
}
export function returns(workbook: Workbook, report: ReportData) {
  const rows: ExportRow[] = report.returns.map(row => [
    row.transactionId,
    String(row.saleId),
    row.returnedAt,
    row.date,
    row.branchName,
    row.employeeName,
    ...deviceValues(row),
    amount(row.unitPriceHalala),
    amount(row.costHalala),
    amount(row.grossProfitReversalHalala),
    { restock: "إعادة للمخزون", repair: "صيانة", damaged: "تالف" }[
      row.disposition
    ],
    "إرجاع مخزني — لا يثبت رد أموال",
  ]);
  sheet(
    workbook,
    report,
    "المرتجعات",
    [
      text("مرجع الفاتورة", 42),
      text("رقم الفاتورة", 18),
      text("وقت الإرجاع ISO", 29),
      text("يوم الإرجاع السعودي", 20),
      text("الفرع"),
      text("الموظف"),
      ...deviceColumns,
      sar("قيمة البيع المعكوسة"),
      sar("التكلفة التاريخية"),
      sar("عكس الربح الإجمالي"),
      text("المعالجة"),
      text("الرد النقدي", 45),
    ],
    rows,
    "المرتجعات بحسب تاريخ الإرجاع ولو كان البيع قبل الفترة. لا خصم من الصندوق دون قيد رد نقدي فعلي؛ هذا الجدول لا يثبت رداً نقدياً."
  );
}
export function cash(workbook: Workbook, report: ReportData) {
  const rows: ExportRow[] = report.cash.branches.map(row => [
    row.branchName,
    row.date,
    row.status === "not_opened"
      ? "لم يُفتح"
      : (stateLabels[row.status] ?? row.status),
    amount(row.openingHalala),
    amount(row.salesCashHalala),
    amount(row.purchasesCashHalala),
    amount(row.pendingCollectionsCashHalala),
    amount(row.otherReceiptsHalala),
    amount(row.expensesHalala),
    amount(row.withdrawalsHalala),
    amount(row.refundsHalala),
    amount(row.expectedHalala),
    amount(row.closingExpectedHalala),
    amount(row.actualHalala),
    amount(row.varianceHalala),
    row.closedAt,
    row.closingId === null ? null : String(row.closingId),
    row.needsReview ? "تحتاج مراجعة — حركات بعد التقفيل" : "لا إشارة مراجعة",
    row.openingHalala === null
      ? "الافتتاح مفقود — ليس صفراً؛ المتوقع غير معلوم"
      : "افتتاح مسجل",
    amount(row.stockAdditionsCashHalala ?? 0),
  ]);
  sheet(
    workbook,
    report,
    "الصندوق",
    [
      text("الفرع"),
      text("اليوم", 18),
      text("الحالة"),
      sar("الافتتاح"),
      sar("نقد المبيعات"),
      sar("نقد المشتريات — صرف"),
      sar("تحصيلات البيع المعلق"),
      sar("مقبوضات أخرى"),
      sar("مصروفات"),
      sar("سحوبات"),
      sar("ردود نقدية فعلية"),
      sar("المتوقع حالياً"),
      sar("المتوقع عند آخر لقطة تقفيل"),
      sar("المعدود في آخر لقطة"),
      sar("فرق آخر لقطة محفوظة"),
      text("وقت التقفيل ISO", 29),
      text("رقم لقطة التقفيل", 20),
      text("مراجعة التقفيل", 45),
      text("توضيح الرصيد", 55),
      sar("إضافة مخزون — صرف نقدي مستقل"),
    ],
    rows,
    `صندوق يوم ${report.cash.date} كاملاً، غير متأثر ببحث الأجهزة وليس مجموع الفترة. خلية الافتتاح الفارغة تعني غير مسجل، لا صفر. التقفيل لقطة محفوظة لا تتغير بصمت.`
  );
}
