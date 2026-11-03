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
export function overview(workbook: Workbook, report: ReportData) {
  const s = report.summary;
  const metrics: [string, number, boolean][] = [
    ["عدد فواتير البيع", s.salesCount, false],
    ["الأجهزة المباعة", s.devicesSold, false],
    ["الأجهزة المشتراة", s.purchasesCount, false],
    ["إجمالي المبيعات", s.grossSalesHalala, true],
    ["تكلفة المباع", s.salesCostHalala, true],
    ["الربح الإجمالي قبل عكس المرتجعات", s.grossProfitHalala, true],
    [
      "الربح الإجمالي المعدّل — ليس صافي ربح",
      s.adjustedGrossProfitHalala,
      true,
    ],
    ["قيمة المرتجعات", s.returnGrossHalala, true],
    ["تكلفة المرتجعات التاريخية", s.returnCostHalala, true],
    ["صافي المبيعات", s.netSalesHalala, true],
    ["تكلفة المشتريات", s.purchaseCostHalala, true],
    ["مشتريات الاستبدال — غير نقدية", s.tradeInPurchaseCostHalala, true],
    ["المستحق على الفواتير بعد الاستبدال — ليس غير المدفوع", s.dueHalala, true],
    ["رصيد الاستبدال — غير نقدي", s.tradeInCreditHalala, true],
    ["عدد المرتجعات", s.returnsCount, false],
    ["فواتير بيع بانتظار المزامنة على الخادم", s.pendingSyncSalesCount, false],
    ["مشتريات بانتظار المزامنة على الخادم", s.pendingSyncPurchasesCount, false],
    [
      "أجهزة خارج المحل الآن — ليس حركة الفترة",
      report.movements.currentOpenTotal,
      false,
    ],
    [
      "غير المحصل من البيع المعلق الآن",
      report.movements.currentPendingBalanceHalala,
      true,
    ],
  ];
  const rows: ExportRow[] = metrics.map(([label, value, financial]) => [
    "ملخص الفترة",
    label,
    financial ? null : value,
    financial ? amount(value) : null,
    "",
  ]);
  report.branchSummaries.forEach(branch =>
    rows.push([
      "مقارنة الفروع",
      branch.name,
      branch.summary.devicesSold,
      amount(branch.summary.adjustedGrossProfitHalala),
      `مبيعات ${amount(branch.summary.grossSalesHalala)} ر.س؛ مشتريات ${amount(branch.summary.purchaseCostHalala)} ر.س`,
    ])
  );
  report.inventoryCurrent.forEach(stock =>
    rows.push([
      "مخزون حالي — مستقل عن الفترة والبحث",
      report.branches.find(branch => branch.id === stock.branchId)?.name ??
        "فرع مصرح به",
      stock.availableDevices,
      amount(stock.availableCostHalala),
      `محجوز: ${stock.reservedDevices} جهاز؛ تكلفة المحجوز ${amount(stock.reservedCostHalala)} ر.س`,
    ])
  );
  report.dailySeries.forEach(day => {
    rows.push([
      "الاتجاه اليومي",
      day.date,
      day.summary.devicesSold,
      amount(day.summary.netSalesHalala),
      `الربح الإجمالي المعدل ${amount(day.summary.adjustedGrossProfitHalala)} ر.س`,
    ]);
  });
  report.insights.forEach(insight =>
    rows.push([
      "ملاحظات محسوبة من السجلات",
      insight.title,
      null,
      null,
      insight.text,
    ])
  );
  report.meta.warnings.forEach(warning =>
    rows.push(["تنبيه النطاق والمنهجية", "", null, null, warning])
  );
  [
    "الملخص",
    "الأجهزة المباعة",
    "مدفوعات الفواتير",
    "المشتريات",
    "الحركات",
    "المرتجعات",
    "الصندوق",
  ].forEach(name => rows.push(["دليل الأوراق", name, null, null, ""]));
  const ws = sheet(
    workbook,
    report,
    "الملخص",
    [
      text("القسم", 34),
      text("المؤشر / الفرع / التاريخ", 56),
      integer("عدد"),
      sar("القيمة المالية"),
      text("ملاحظات وتعريفات", 95),
    ],
    rows,
    "الربح إجمالي تشغيلي وليس صافي ربح أو ربحاً ضريبياً. المرتجع مخزني وليس دليلاً على رد نقدي. رصيد الاستبدال غير نقدي؛ التقارير تشغيلية وليست فواتير ضريبية نهائية."
  );
  rows.forEach((row, index) => {
    if (row[0] === "دليل الأوراق") {
      const cell = ws.getCell(index + 8, 3);
      const label = String(row[1]);
      cell.value = { text: label, hyperlink: `#'${label}'!B2` };
      cell.font = {
        color: { argb: "FF059669" },
        underline: true,
        name: "Arial",
        size: 11,
      };
    }
  });
}
