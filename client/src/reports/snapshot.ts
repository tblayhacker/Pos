import type {
  ReportData,
  ReportInput,
  ReportMovement,
} from "@shared/reporting";

export function reportScopeKey(
  ownerId: number,
  input: ReportInput,
  allowedBranchIds: number[]
): string {
  return JSON.stringify([
    ownerId,
    input.branchId ?? null,
    input.from,
    input.to,
    input.search?.trim() ?? "",
    [...allowedBranchIds].sort((a, b) => a - b),
  ]);
}
/** The server remains authoritative; this prevents a cache/observer race being labelled current. */
export function acceptsReport(
  report: ReportData,
  input: ReportInput,
  allowedBranchIds: number[]
): boolean {
  if (
    report.range.from !== input.from ||
    report.range.to !== input.to ||
    report.search !== (input.search?.trim() ?? "")
  )
    return false;
  if (
    report.range.timezone !== "Asia/Riyadh" ||
    report.meta.timezone !== "Asia/Riyadh" ||
    report.meta.complete !== true ||
    report.meta.source !== "server_database"
  )
    return false;
  if (!Number.isFinite(Date.parse(report.lastUpdatedAt))) return false;
  if (
    report.cash.date !== input.to ||
    report.cash.scope !== "branch_day_unfiltered"
  )
    return false;
  const allowed = new Set(allowedBranchIds);
  if (report.branches.some(branch => !allowed.has(branch.id))) return false;
  if (
    input.branchId !== undefined &&
    (report.branches.length !== 1 || report.branches[0].id !== input.branchId)
  )
    return false;
  const selected = new Set(report.branches.map(branch => branch.id));
  const movementInScope = (row: ReportMovement) =>
    selected.has(row.branchId) ||
    (row.kind === "transfer" &&
      row.destinationBranchId !== null &&
      selected.has(row.destinationBranchId));
  return (
    report.branchSummaries.every(row => selected.has(row.id)) &&
    report.sales.every(row => selected.has(row.branchId)) &&
    report.purchases.every(row => selected.has(row.branchId)) &&
    (report.stockAdditions ?? []).every(row => selected.has(row.branchId)) &&
    report.returns.every(row => selected.has(row.branchId)) &&
    report.movements.currentOpen.every(movementInScope) &&
    report.movements.history.every(movementInScope) &&
    report.movements.periodReceipts.every(row => selected.has(row.branchId)) &&
    report.cash.branches.every(
      row => selected.has(row.branchId) && row.date === input.to
    ) &&
    report.inventoryCurrent.every(row => selected.has(row.branchId))
  );
}
