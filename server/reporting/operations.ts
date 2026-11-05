import { and, desc, eq, gte, inArray, lt, or } from "drizzle-orm";
import { branches, inventoryDevices, users } from "../../drizzle/schema";
import type {
  ReportBranch,
  ReportCashSummary,
  ReportMovement,
  ReportPayment,
  ReportPendingReceipt,
  ReportRange,
  ReportSale,
} from "../../shared/reporting";
import { previewCashDay } from "../operations/cash";
import type { OperationsExecutor } from "../operations/common";
import { collectionTotals } from "../operations/domain";
import {
  cashEntries,
  deviceMovements,
  movementPayments,
} from "../operations/schema";
import {
  assertBounded,
  deviceSelection,
  reportDevice,
  requireIntegrity,
} from "./repository";
import { REPORT_ROW_LIMIT, saudiDateKey } from "./dates";

type MovementPayment = Pick<
  typeof movementPayments.$inferSelect,
  "id" | "movementId" | "method" | "amountHalala" | "status" | "paidAt"
>;
export function reportMovementPayment(payment: MovementPayment): ReportPayment {
  return {
    id: payment.id,
    method: payment.method,
    amountHalala: payment.amountHalala,
    status:
      payment.status === "failed"
        ? "failed"
        : payment.status === "recorded"
          ? "pending"
          : "completed",
    evidence:
      payment.status === "manual_confirmed"
        ? "manual_reviewed"
        : payment.status === "provider_confirmed"
          ? "provider_confirmed"
          : "recorded",
    source: "pending_sale",
    collectedAt: payment.paidAt.toISOString(),
  };
}
const movementSelection = {
  id: deviceMovements.id,
  requestId: deviceMovements.requestId,
  deviceId: deviceMovements.deviceId,
  imei: deviceMovements.imei,
  branchId: deviceMovements.branchId,
  branchName: branches.name,
  destinationBranchId: deviceMovements.destinationBranchId,
  kind: deviceMovements.kind,
  status: deviceMovements.status,
  recipientName: deviceMovements.recipientName,
  reason: deviceMovements.reason,
  dueAt: deviceMovements.dueAt,
  dispatchedAt: deviceMovements.dispatchedAt,
  closedAt: deviceMovements.closedAt,
  saleId: deviceMovements.saleId,
  expectedAmountHalala: deviceMovements.expectedAmountHalala,
  employeeName: users.name,
  ...deviceSelection,
};
const paymentSelection = {
  id: movementPayments.id,
  movementId: movementPayments.movementId,
  method: movementPayments.method,
  amountHalala: movementPayments.amountHalala,
  status: movementPayments.status,
  paidAt: movementPayments.paidAt,
};

export type OperationalRecords = {
  currentOpen: ReportMovement[];
  movementHistory: ReportMovement[];
  periodReceipts: ReportPendingReceipt[];
  /** All receipt-parent rows, used for full-device/invoice search even outside the period history. */
  receiptMovements: ReportMovement[];
  finalizedSalePayments: Map<number, ReportPayment[]>;
  cash: ReportCashSummary[];
};
export async function readOperationalRecords(
  db: OperationsExecutor,
  ids: number[],
  authorizedBranches: ReportBranch[],
  periodSales: ReportSale[],
  range: ReportRange,
  now: Date
): Promise<OperationalRecords> {
  if (!ids.length)
    return {
      currentOpen: [],
      movementHistory: [],
      periodReceipts: [],
      receiptMovements: [],
      finalizedSalePayments: new Map(),
      cash: [],
    };
  const start = new Date(range.start),
    end = new Date(range.end);
  // Destination managers may see incoming transfers, matching the operations API.
  // Financial collections remain strictly on the authorized originating branch.
  const movementScope = or(
    inArray(deviceMovements.branchId, ids),
    inArray(deviceMovements.destinationBranchId, ids)
  );
  const movementQuery = () =>
    db
      .select(movementSelection)
      .from(deviceMovements)
      .leftJoin(
        inventoryDevices,
        eq(deviceMovements.deviceId, inventoryDevices.id)
      )
      .leftJoin(users, eq(deviceMovements.createdBy, users.id))
      .leftJoin(branches, eq(deviceMovements.branchId, branches.id));
  const [openRows, historyRows, receiptRows, finalizedRows, cashPreviews] =
    await Promise.all([
      movementQuery()
        .where(and(movementScope, eq(deviceMovements.status, "open")))
        .orderBy(desc(deviceMovements.dispatchedAt), desc(deviceMovements.id))
        .limit(REPORT_ROW_LIMIT + 1),
      movementQuery()
        .where(
          and(
            movementScope,
            or(
              and(
                gte(deviceMovements.dispatchedAt, start),
                lt(deviceMovements.dispatchedAt, end)
              ),
              and(
                gte(deviceMovements.closedAt, start),
                lt(deviceMovements.closedAt, end)
              )
            )
          )
        )
        .orderBy(desc(deviceMovements.dispatchedAt), desc(deviceMovements.id))
        .limit(REPORT_ROW_LIMIT + 1),
      db
        .select({
          ...paymentSelection,
          branchId: deviceMovements.branchId,
          imei: deviceMovements.imei,
          movementTransactionId: deviceMovements.requestId,
        })
        .from(movementPayments)
        .innerJoin(
          deviceMovements,
          eq(movementPayments.movementId, deviceMovements.id)
        )
        .where(
          and(
            inArray(deviceMovements.branchId, ids),
            eq(deviceMovements.kind, "pending_sale"),
            gte(movementPayments.paidAt, start),
            lt(movementPayments.paidAt, end)
          )
        )
        .orderBy(desc(movementPayments.paidAt), desc(movementPayments.id))
        .limit(REPORT_ROW_LIMIT + 1),
      periodSales.length
        ? movementQuery()
            .where(
              and(
                inArray(deviceMovements.branchId, ids),
                inArray(
                  deviceMovements.saleId,
                  periodSales.map(sale => sale.id)
                )
              )
            )
            .limit(REPORT_ROW_LIMIT + 1)
        : Promise.resolve([]),
      // Never catch a failed cash read and manufacture a zero. The whole report fails closed.
      Promise.all(
        authorizedBranches.map(branch =>
          previewCashDay(db, branch.id, range.to)
        )
      ),
    ]);
  assertBounded(openRows, "الحركات المفتوحة الحالية");
  assertBounded(historyRows, "حركات الفترة");
  assertBounded(receiptRows, "تحصيلات الفترة");
  assertBounded(finalizedRows, "مراجع اعتماد البيع المعلق");
  const knownIds = new Set(
    [...openRows, ...historyRows, ...finalizedRows].map(movement => movement.id)
  );
  const missingReceiptParents = [
    ...new Set(receiptRows.map(receipt => receipt.movementId)),
  ].filter(id => !knownIds.has(id));
  const receiptParentRows = missingReceiptParents.length
    ? assertBounded(
        await movementQuery()
          .where(
            and(
              inArray(deviceMovements.branchId, ids),
              inArray(deviceMovements.id, missingReceiptParents)
            )
          )
          .limit(REPORT_ROW_LIMIT + 1),
        "حركات تحصيلات الفترة"
      )
    : [];
  const allRows = [
    ...new Map(
      [...openRows, ...historyRows, ...finalizedRows, ...receiptParentRows].map(
        movement => [movement.id, movement]
      )
    ).values(),
  ];
  assertBounded(allRows, "الحركات المرتبطة بالتقرير");
  const movementIds = allRows.map(movement => movement.id);
  const [allPaymentRows, refundRows] = movementIds.length
    ? await Promise.all([
        db
          .select(paymentSelection)
          .from(movementPayments)
          .where(inArray(movementPayments.movementId, movementIds))
          .orderBy(movementPayments.id)
          .limit(REPORT_ROW_LIMIT + 1),
        db
          .select({
            movementId: cashEntries.movementId,
            method: cashEntries.method,
            amountHalala: cashEntries.amountHalala,
          })
          .from(cashEntries)
          .where(
            and(
              inArray(cashEntries.movementId, movementIds),
              eq(cashEntries.category, "refund")
            )
          )
          .limit(REPORT_ROW_LIMIT + 1),
      ])
    : [[], []];
  assertBounded(
    allPaymentRows,
    "التحصيلات المرتبطة بالحركات الحالية والتاريخية"
  );
  assertBounded(refundRows, "ردود أموال الحركات المرتبطة");
  const paymentsByMovement = new Map<number, MovementPayment[]>();
  for (const payment of allPaymentRows) {
    const list = paymentsByMovement.get(payment.movementId) ?? [];
    list.push(payment);
    paymentsByMovement.set(payment.movementId, list);
  }
  const refundsByMovement = new Map<number, typeof refundRows>();
  for (const refund of refundRows) {
    requireIntegrity(refund.movementId !== null, "رد أموال بلا مرجع حركة");
    const list = refundsByMovement.get(refund.movementId) ?? [];
    list.push(refund);
    refundsByMovement.set(refund.movementId, list);
  }
  const normalize = (row: (typeof allRows)[number]): ReportMovement => {
    const totals = collectionTotals(
      row.expectedAmountHalala,
      paymentsByMovement.get(row.id) ?? [],
      refundsByMovement.get(row.id) ?? []
    );
    if (row.kind === "pending_sale")
      requireIntegrity(
        row.expectedAmountHalala !== null,
        `قيمة البيع المعلق ${row.id} غير مسجلة`
      );
    return {
      ...reportDevice(row),
      id: row.id,
      transactionId: row.requestId,
      branchId: row.branchId,
      branchName: row.branchName ?? "اسم الفرع غير مسجل",
      destinationBranchId: row.destinationBranchId,
      kind: row.kind === "repair" ? "maintenance" : row.kind,
      status: row.status,
      recipient: row.recipientName,
      reason: row.reason,
      employeeName: row.employeeName ?? "اسم الموظف غير مسجل",
      dispatchedAt: row.dispatchedAt.toISOString(),
      expectedReturnAt: row.dueAt?.toISOString() ?? null,
      resolvedAt: row.closedAt?.toISOString() ?? null,
      overdue:
        row.status === "open" &&
        row.dueAt !== null &&
        row.dueAt.getTime() < now.getTime(),
      dueHalala: row.expectedAmountHalala ?? 0,
      // Net held collections, after explicit cashEntries refunds; receipts remain gross flows.
      collectedHalala: totals.collectedHalala - totals.refundedHalala,
      confirmedHalala: totals.confirmedHalala,
      refundedHalala: totals.refundedHalala,
      balanceHalala: totals.remainingHalala ?? 0,
    };
  };
  const normalized = new Map(allRows.map(row => [row.id, normalize(row)]));
  for (const receipt of receiptRows) {
    requireIntegrity(
      normalized.has(receipt.movementId),
      `التحصيل ${receipt.id} لا يرتبط بحركة متاحة`
    );
  }
  const periodReceipts: ReportPendingReceipt[] = receiptRows.map(payment => ({
    ...reportMovementPayment(payment),
    source: "pending_sale",
    movementId: payment.movementId,
    movementTransactionId: payment.movementTransactionId,
    branchId: payment.branchId,
    imei: payment.imei,
    date: saudiDateKey(payment.paidAt),
  }));
  const finalizedSalePayments = new Map<number, ReportPayment[]>();
  for (const row of finalizedRows) {
    requireIntegrity(
      row.saleId !== null && row.kind === "pending_sale",
      "رابط اعتماد بيع معلق غير صحيح"
    );
    finalizedSalePayments.set(
      row.saleId,
      (paymentsByMovement.get(row.id) ?? [])
        .filter(payment => payment.status !== "failed")
        .map(reportMovementPayment)
    );
  }
  const cash: ReportCashSummary[] = cashPreviews.map(preview => ({
    branchId: preview.branchId,
    branchName: authorizedBranches.find(
      branch => branch.id === preview.branchId
    )!.name,
    date: preview.date,
    openingHalala: preview.openingHalala,
    salesCashHalala: preview.cashSalesHalala,
    purchasesCashHalala: preview.cashPurchasesHalala,
    stockAdditionsCashHalala: preview.cashStockAdditionsHalala ?? 0,
    pendingCollectionsCashHalala: preview.cashMovementCollectionsHalala,
    otherReceiptsHalala: preview.cashDepositsHalala,
    expensesHalala: preview.cashExpensesHalala,
    withdrawalsHalala: preview.cashWithdrawalsHalala,
    refundsHalala: preview.cashRefundsHalala,
    expectedHalala: preview.expectedHalala,
    closingExpectedHalala: preview.latestClosing?.expectedHalala ?? null,
    actualHalala: preview.countedHalala,
    varianceHalala: preview.varianceHalala,
    status:
      preview.status === "open" && preview.latestClosing !== null
        ? "reopened"
        : preview.status,
    closingId: preview.latestClosing?.id ?? null,
    closedAt: preview.latestClosing?.closedAt.toISOString() ?? null,
    needsReview: preview.needsReview,
  }));
  return {
    currentOpen: openRows.map(row => normalized.get(row.id)!),
    movementHistory: historyRows.map(row => normalized.get(row.id)!),
    periodReceipts,
    receiptMovements: [...new Set(receiptRows.map(row => row.movementId))].map(
      id => normalized.get(id)!
    ),
    finalizedSalePayments,
    cash,
  };
}

/** Replace legacy duplicate representations with their authoritative collection evidence.
 * These payments remain visible on the invoice but are excluded from sale payment totals.
 */
export function attachFinalizedPaymentEvidence(
  sales: ReportSale[],
  linkedPayments: Map<number, ReportPayment[]>
): ReportSale[] {
  return sales.map(sale => {
    const collectedPayments = linkedPayments.get(sale.id);
    if (!collectedPayments) return sale;
    const recordedPaymentHalala = collectedPayments
      .filter(payment => payment.status !== "failed")
      .reduce((sum, payment) => sum + payment.amountHalala, 0);
    requireIntegrity(
      recordedPaymentHalala === sale.dueHalala,
      `تحصيلات الفاتورة ${sale.transactionId} لا تساوي مستحقها`
    );
    return {
      ...sale,
      payments: collectedPayments,
      recordedPaymentHalala,
      pendingPaymentHalala: collectedPayments
        .filter(payment => payment.status === "pending")
        .reduce((sum, payment) => sum + payment.amountHalala, 0),
    };
  });
}
