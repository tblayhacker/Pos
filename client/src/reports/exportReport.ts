import type { ReportData } from "@shared/reporting";
import type { Workbook } from "exceljs";
import { overview } from "./xlsxOverview";
import { sales, payments, purchases, stockAdditions } from "./xlsxTransactions";
import { movements, returns, cash } from "./xlsxOperations";

function assertExportable(report: ReportData) {
  if (!report.meta.complete || report.meta.source !== "server_database")
    throw new Error(
      "التقرير غير مكتمل؛ حدّد فترة أصغر ثم أعد المحاولة. لم يُصدّر ملف جزئي."
    );
  if (
    report.range.timezone !== "Asia/Riyadh" ||
    report.meta.timezone !== "Asia/Riyadh"
  )
    throw new Error("تعذر التحقق من المنطقة الزمنية للتقرير.");
}
/** Every string is assigned as an XLSX string cell, never a formula or hyperlink. */
/** Pure construction is separately testable; callers must supply the active scoped snapshot. */
export async function createReportWorkbook(
  report: ReportData
): Promise<Workbook> {
  assertExportable(report);
  const ExcelJS = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "A.T POS · ENG.AMOOODI";
  workbook.title = "تقرير الفروع التشغيلي";
  workbook.subject = `${report.range.from} — ${report.range.to} · Asia/Riyadh`;
  workbook.created = new Date(report.lastUpdatedAt);
  workbook.modified = new Date(report.lastUpdatedAt);
  overview(workbook, report);
  sales(workbook, report);
  payments(workbook, report);
  purchases(workbook, report);
  stockAdditions(workbook, report);
  movements(workbook, report);
  returns(workbook, report);
  cash(workbook, report);
  return workbook;
}
export async function exportReport(
  report: ReportData,
  options: { isCurrent?: () => boolean } = {}
): Promise<void> {
  if (options.isCurrent && !options.isCurrent()) return;
  const workbook = await createReportWorkbook(report);
  if (options.isCurrent && !options.isCurrent()) return;
  const bytes = await workbook.xlsx.writeBuffer();
  if (options.isCurrent && !options.isCurrent()) return;
  const blob = new Blob([new Uint8Array(bytes)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `ATPOS-report-${report.range.from}-${report.range.to}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
