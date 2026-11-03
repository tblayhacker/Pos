import type {
  ReportData,
  ReportDevice,
  ReportPayment,
} from "@shared/reporting";
import type { Workbook, Worksheet } from "exceljs";
import { conditionLabels, dateLabel, rangeLabel } from "./format";
type Value = string | number | null;
type ExportColumn = {
  label: string;
  width?: number;
  type?: "money" | "number" | "text";
};
export type ExportRow = Value[];
const NAVY = "FF102B3F";
const EMERALD = "FF059669";
const MONEY_FORMAT = "#,##0.00;[Red](#,##0.00)";
export const text = (label: string, width = 24): ExportColumn => ({
  label,
  width,
  type: "text",
});
export const sar = (label: string): ExportColumn => ({
  label: `${label} (ر.س)`,
  width: 22,
  type: "money",
});
export const integer = (label: string): ExportColumn => ({
  label,
  width: 16,
  type: "number",
});
export const amount = (halala: number | null): number | null =>
  halala === null ? null : halala / 100;
export const deviceColumns = [
  text("الشركة", 18),
  text("الطراز"),
  text("السعة", 16),
  text("اللون", 16),
  text("الحالة", 16),
  text("IMEI — نص", 23),
];
export const deviceValues = (row: ReportDevice): ExportRow => [
  row.company,
  row.model,
  row.capacity,
  row.color,
  conditionLabels[row.condition] ?? row.condition,
  row.imei,
];
export const paymentState: Record<ReportPayment["status"], string> = {
  completed: "مسجلة مكتملة",
  pending: "بانتظار التحقق",
  failed: "فاشلة — مستبعدة",
};

function literal(value: Value): Value {
  if (typeof value === "string" && value.length > 32_767)
    throw new Error(
      "يوجد نص يتجاوز حد خلية Excel؛ لم يتم اقتطاعه أو تصدير ملف ناقص."
    );
  if (typeof value === "number" && !Number.isFinite(value))
    throw new Error("مبلغ غير صالح في التقرير؛ أعد تحديث البيانات.");
  return value;
}
export function sheet(
  workbook: Workbook,
  report: ReportData,
  name: string,
  columns: ExportColumn[],
  rows: ExportRow[],
  note: string
): Worksheet {
  if (rows.length + 7 > 1_048_576)
    throw new Error(
      "تجاوزت البيانات حد ورقة Excel؛ اختصر الفترة. لم تُحذف أي صفوف بصمت."
    );
  const ws = workbook.addWorksheet(name, {
    views: [
      {
        rightToLeft: true,
        showGridLines: false,
        state: "frozen",
        ySplit: 7,
        xSplit: 1,
      },
    ],
    properties: { defaultRowHeight: 27 },
    pageSetup: {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });
  ws.getColumn(1).width = 3;
  columns.forEach((column, index) => {
    ws.getColumn(index + 2).width = column.width ?? 24;
  });
  const last = columns.length + 1;
  const banner = (row: number, value: string, color = NAVY, size = 11) => {
    ws.mergeCells(row, 2, row, last);
    const cell = ws.getCell(row, 2);
    cell.value = literal(value);
    cell.font = {
      name: "Arial",
      size,
      bold: row === 2,
      color: { argb: color },
    };
    cell.alignment = {
      horizontal: "right",
      vertical: "middle",
      wrapText: true,
      readingOrder: "rtl",
    };
  };
  banner(2, `A.T POS | ${name}`, NAVY, 20);
  ws.getRow(2).height = 38;
  banner(
    3,
    `${rangeLabel(report.range)} | Asia/Riyadh | الفروع: ${report.branches.map(branch => branch.name).join("، ")} | البحث: ${report.search || "بدون"}`
  );
  ws.getRow(3).height = 42;
  banner(
    4,
    `تحديث السجلات: ${dateLabel(report.lastUpdatedAt, true)} | ${report.lastUpdatedAt} | المصدر: الخادم فقط؛ لا يشمل عمليات لم تصل إليه.`
  );
  ws.getRow(4).height = 36;
  banner(5, note, "FF637C8B");
  ws.getRow(5).height = 47;
  const header = ws.getRow(7);
  header.height = 34;
  columns.forEach((column, index) => {
    const cell = header.getCell(index + 2);
    cell.value = column.label;
    cell.font = {
      name: "Arial",
      size: 11,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: index === 0 ? EMERALD : NAVY },
    };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
      readingOrder: "rtl",
    };
  });
  rows.forEach((values, rowIndex) => {
    if (values.length !== columns.length)
      throw new Error("تعذر مطابقة أعمدة التصدير؛ لم يُنشأ ملف ناقص.");
    const row = ws.getRow(rowIndex + 8);
    let lineCount = 1;
    values.forEach((raw, colIndex) => {
      const cell = row.getCell(colIndex + 2);
      cell.value = literal(raw);
      cell.numFmt =
        columns[colIndex].type === "money"
          ? MONEY_FORMAT
          : columns[colIndex].type === "number"
            ? "#,##0"
            : "@";
      cell.font = { name: "Arial", size: 11, color: { argb: "FF274657" } };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: rowIndex % 2 ? "FFF5F9F7" : "FFFFFFFF" },
      };
      cell.border = { bottom: { style: "hair", color: { argb: "FFE2EAE7" } } };
      cell.alignment = {
        horizontal: "right",
        vertical: "middle",
        wrapText: true,
        readingOrder: columns[colIndex].label.startsWith("IMEI")
          ? "ltr"
          : "rtl",
      };
      if (typeof raw === "string")
        lineCount = Math.max(
          lineCount,
          ...raw
            .split("\n")
            .map(line =>
              Math.ceil(
                line.length / Math.max(12, (columns[colIndex].width ?? 24) - 3)
              )
            )
        );
    });
    row.height = Math.min(409, Math.max(29, lineCount * 16 + 10));
  });
  ws.autoFilter = {
    from: { row: 7, column: 2 },
    to: { row: Math.max(7, rows.length + 7), column: last },
  };
  ws.pageSetup.printTitlesRow = "1:7";
  ws.headerFooter.oddFooter =
    "&RENG.AMOOODI | حقوق التطوير محفوظة&Lصفحة &P من &N";
  return ws;
}
