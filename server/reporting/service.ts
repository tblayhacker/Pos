import { readStockAdditions } from "../inventory/router";
import { TRPCError } from "@trpc/server";
import type {
  ReportData,
  ReportInput,
  ReportRange,
} from "../../shared/reporting";
import {
  managerBranchIds,
  type ReportingDatabase,
  type ReportingPrincipal,
} from "./access";
import { buildReport } from "./calculations";
import { resolveReportRange } from "./dates";
import {
  attachFinalizedPaymentEvidence,
  readOperationalRecords,
} from "./operations";
import {
  readBranches,
  readTradingRecords,
  requireIntegrity,
} from "./repository";

export function validatedReportRange(input: ReportInput): ReportRange {
  try {
    return resolveReportRange(input.from, input.to);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        error instanceof Error ? error.message : "فترة التقرير غير صالحة.",
    });
  }
}

/** No writes: a read-only repeatable-read transaction makes headers/items/payments,
 * current positions and cash use one consistent database snapshot.
 */
export async function getReport(
  db: ReportingDatabase,
  principal: ReportingPrincipal,
  input: ReportInput,
  now = new Date()
): Promise<ReportData> {
  const range = validatedReportRange(input);
  const ids = await managerBranchIds(db, principal, input.branchId);
  try {
    return await db.transaction(
      async tx => {
        const authorizedBranches = await readBranches(tx, ids);
        requireIntegrity(
          authorizedBranches.length === ids.length,
          "تغير نطاق الفروع؛ أعد تحميل الصلاحيات"
        );
        const trading = await readTradingRecords(
          tx,
          ids,
          authorizedBranches,
          range
        );
        const operations = await readOperationalRecords(
          tx,
          ids,
          authorizedBranches,
          trading.sales,
          range,
          now
        );
        const stockAdditions = (await readStockAdditions(tx, ids, new Date(range.start), new Date(range.end))).map(row => ({ ...row, branchName: authorizedBranches.find(branch => branch.id === row.branchId)?.name ?? "فرع مصرح" }));
        return buildReport(
          {
            branches: authorizedBranches,
            ...trading,
            stockAdditions,
            sales: attachFinalizedPaymentEvidence(
              trading.sales,
              operations.finalizedSalePayments
            ),
            currentOpen: operations.currentOpen,
            movementHistory: operations.movementHistory,
            periodReceipts: operations.periodReceipts,
            receiptMovements: operations.receiptMovements,
            cash: operations.cash,
          },
          input,
          range,
          now
        );
      },
      {
        isolationLevel: "repeatable read",
      }
    );
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        "تعذر قراءة تقرير مكتمل من الخادم. أعد المحاولة؛ لا تُعد البيانات المفقودة أو القديمة صفراً.",
      cause: error,
    });
  }
}
