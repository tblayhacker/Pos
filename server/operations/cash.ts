import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  lte,
  ne,
  notExists,
} from "drizzle-orm";
import { stockAdditions, stockAdditionPayments } from "../inventory/schema";
import { branches, payments, purchases, sales } from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { assertManagerBranch, managerBranchIds } from "../reporting/access";
import {
  cashCloseInput,
  cashEntryInput,
  cashListInput,
  cashOpenInput,
  cashPreviewInput,
  cashReopenInput,
  MAX_SOURCE_ROWS,
  type CashClosingSnapshot,
  type CashDayListResult,
  type CashPreviewResult,
  type CashTotals,
} from "./contracts";
import {
  atomic,
  audit,
  bounded,
  database,
  lockMovement,
  type OperationsExecutor,
} from "./common";
import {
  assertCanRefund,
  calculateCashTotals,
  fail,
  fingerprint,
  safeSum,
  saudiDayBounds,
  type CashSources,
} from "./domain";
import {
  cashClosings,
  cashDays,
  cashEntries,
  deviceMovements,
  movementPayments,
  type CashClosing,
} from "./schema";

export async function loadCashSources(
  db: OperationsExecutor,
  branchId: number,
  date: string
): Promise<CashSources & { entryRows: (typeof cashEntries.$inferSelect)[] }> {
  const { start, end } = saudiDayBounds(date);
  const salesPayments = bounded(
    await db
      .select({
        id: payments.id,
        saleId: payments.saleId,
        method: payments.method,
        amountHalala: payments.amountHalala,
        status: payments.status,
        soldAt: sales.soldAt,
        saleStatus: sales.status,
      })
      .from(payments)
      .innerJoin(sales, eq(payments.saleId, sales.id))
      .where(
        and(
          eq(sales.branchId, branchId),
          gte(sales.soldAt, start),
          lt(sales.soldAt, end),
          inArray(sales.status, ["completed", "pending_sync", "returned"]),
          // Collections already hit the drawer on paidAt, never again on finalization.
          notExists(
            db
              .select({ id: deviceMovements.id })
              .from(deviceMovements)
              .where(eq(deviceMovements.saleId, sales.id))
          )
        )
      )
      .orderBy(payments.id)
      .limit(MAX_SOURCE_ROWS + 1),
    "دفعات مبيعات اليوم"
  );
  const purchaseRows = bounded(
    await db
      .select({
        id: purchases.id,
        paymentMethod: purchases.paymentMethod,
        costHalala: purchases.costHalala,
        purchasedAt: purchases.purchasedAt,
        status: purchases.status,
      })
      .from(purchases)
      .where(
        and(
          eq(purchases.branchId, branchId),
          gte(purchases.purchasedAt, start),
          lt(purchases.purchasedAt, end),
          inArray(purchases.status, ["completed", "pending_sync"]),
          // Legacy trade-ins use 'other': purchase cost is not cash paid out.
          ne(purchases.paymentMethod, "other")
        )
      )
      .orderBy(purchases.id)
      .limit(MAX_SOURCE_ROWS + 1),
    "مشتريات اليوم"
  );
  const collections = bounded(
    await db
      .select({
        id: movementPayments.id,
        movementId: movementPayments.movementId,
        method: movementPayments.method,
        amountHalala: movementPayments.amountHalala,
        status: movementPayments.status,
        paidAt: movementPayments.paidAt,
      })
      .from(movementPayments)
      .innerJoin(
        deviceMovements,
        eq(movementPayments.movementId, deviceMovements.id)
      )
      .where(
        and(
          eq(deviceMovements.branchId, branchId),
          gte(movementPayments.paidAt, start),
          lt(movementPayments.paidAt, end)
        )
      )
      .orderBy(movementPayments.id)
      .limit(MAX_SOURCE_ROWS + 1),
    "تحصيلات اليوم"
  );
  const entryRows = bounded(
    await db
      .select()
      .from(cashEntries)
      .where(
        and(eq(cashEntries.branchId, branchId), eq(cashEntries.date, date))
      )
      .orderBy(cashEntries.id)
      .limit(MAX_SOURCE_ROWS + 1),
    "قيود اليوم"
  );
  const stockPayments = bounded(await db.select({ id: stockAdditionPayments.id, stockAdditionId: stockAdditionPayments.stockAdditionId, method: stockAdditionPayments.method, amountHalala: stockAdditionPayments.amountHalala, addedAt: stockAdditions.addedAt }).from(stockAdditionPayments).innerJoin(stockAdditions, eq(stockAdditionPayments.stockAdditionId, stockAdditions.id)).where(and(eq(stockAdditions.branchId, branchId), gte(stockAdditions.addedAt, start), lt(stockAdditions.addedAt, end))).orderBy(stockAdditionPayments.id).limit(MAX_SOURCE_ROWS + 1), "دفعات إضافة المخزون لليوم");
  const entries = entryRows.map(
    ({ id, category, method, amountHalala, date, movementId }) => ({
      id,
      category,
      method,
      amountHalala,
      date,
      movementId,
    })
  );
  return {
    salesPayments,
    purchases: purchaseRows,
    stockAdditionPayments: stockPayments,
    movementPayments: collections,
    entries,
    entryRows,
  };
}
function closingContract(row: CashClosing): CashClosingSnapshot {
  let snapshot: CashTotals;
  try {
    snapshot = JSON.parse(row.snapshot) as CashTotals;
  } catch {
    fail(
      "لقطة تقفيل غير قابلة للقراءة؛ اطلب مراجعة المدير.",
      "PRECONDITION_FAILED"
    );
  }
  return { ...row, snapshot };
}

/** Read-only; the caller must authorize branchId before calling. A transaction gives a consistent multi-query snapshot. */
export async function previewCashDay(
  db: OperationsExecutor,
  branchId: number,
  date: string
): Promise<CashPreviewResult> {
  saudiDayBounds(date);
  const [day] = await db
    .select()
    .from(cashDays)
    .where(and(eq(cashDays.branchId, branchId), eq(cashDays.date, date)))
    .limit(1);
  const sources = await loadCashSources(db, branchId, date);
  const totals = calculateCashTotals(day?.openingHalala ?? null, sources);
  const closings = bounded(
    await db
      .select()
      .from(cashClosings)
      .where(
        and(eq(cashClosings.branchId, branchId), eq(cashClosings.date, date))
      )
      .orderBy(desc(cashClosings.revision))
      .limit(1001),
    "نسخ التقفيل",
    1000
  ).map(closingContract);
  const latestClosing = closings[0] ?? null;
  return {
    ...totals,
    branchId,
    date,
    status: day?.status ?? "not_opened",
    cashDayId: day?.id ?? null,
    countedHalala:
      day?.status === "closed" ? (latestClosing?.countedHalala ?? null) : null,
    varianceHalala:
      day?.status === "closed" ? (latestClosing?.varianceHalala ?? null) : null,
    needsReview:
      latestClosing !== null &&
      (latestClosing.sourceFingerprint !== totals.sourceFingerprint ||
        latestClosing.expectedHalala !== totals.expectedHalala),
    latestClosing,
    closings,
    entries: sources.entryRows.map(({ requestHash: _hash, ...row }) => row),
    sourceCounts: {
      salesPayments: sources.salesPayments.length,
      purchases: sources.purchases.length,
      stockAdditions: sources.stockAdditionPayments?.length ?? 0,
      movementPayments: sources.movementPayments.length,
      entries: sources.entries.length,
    },
    lastUpdatedAt: new Date(),
  };
}
async function lockDay(tx: OperationsExecutor, branchId: number, date: string) {
  const [day] = await tx
    .select()
    .from(cashDays)
    .where(and(eq(cashDays.branchId, branchId), eq(cashDays.date, date)))
    .limit(1)
    .for("update");
  return day;
}
export const cashDeskRouter = router({
  preview: protectedProcedure
    .input(cashPreviewInput)
    .query(async ({ ctx, input }) => {
      const db = await database();
      await assertManagerBranch(db, ctx.user, input.branchId);
      return db.transaction(tx =>
        previewCashDay(tx, input.branchId, input.date)
      );
    }),
  open: protectedProcedure
    .input(cashOpenInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertManagerBranch(db, ctx.user, input.branchId);
      return atomic(db, async tx => {
        const existing = await lockDay(tx, input.branchId, input.date);
        if (existing) {
          if (existing.openingHalala !== input.openingHalala)
            fail(
              "رصيد الافتتاح محفوظ بالفعل ولا يمكن استبداله. راجع القيود التصحيحية.",
              "CONFLICT"
            );
          return {
            cashDayId: existing.id,
            status: existing.status,
            duplicate: true,
          };
        }
        const [day] = await tx
          .insert(cashDays)
          .values({ ...input, openedBy: ctx.user.id })
          .$returningId();
        await audit(
          tx,
          ctx.user,
          input.branchId,
          "cash_day",
          day.id,
          "opened",
          input
        );
        return { cashDayId: day.id, status: "open" as const, duplicate: false };
      });
    }),
  entry: protectedProcedure
    .input(cashEntryInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertManagerBranch(db, ctx.user, input.branchId);
      const requestHash = fingerprint({ ...input, actorId: ctx.user.id });
      return atomic(db, async tx => {
        // Keep lock order movement -> day for linked refunds and device returns.
        if (input.movementId !== undefined) {
          if (input.category !== "refund")
            fail("ربط الحركة متاح لقيد رد الأموال فقط.");
          const movement = await lockMovement(tx, input.movementId);
          await assertManagerBranch(db, ctx.user, movement.branchId);
          if (movement.branchId !== input.branchId)
            fail("قيد الرد يجب أن يكون في فرع التحصيل.", "FORBIDDEN");
        }
        const day = await lockDay(tx, input.branchId, input.date);
        const [existing] = await tx
          .select()
          .from(cashEntries)
          .where(eq(cashEntries.requestId, input.requestId))
          .limit(1);
        if (existing) {
          await assertManagerBranch(db, ctx.user, existing.branchId);
          if (
            existing.requestHash !== requestHash ||
            existing.createdBy !== ctx.user.id
          )
            fail("معرّف القيد مستخدم بطلب مختلف.", "CONFLICT");
          return { entryId: existing.id, duplicate: true };
        }
        if (!day || day.status !== "open")
          fail(
            "افتح يوم الصندوق أو أعد فتحه بسبب موثق قبل إضافة قيد يدوي.",
            "PRECONDITION_FAILED"
          );
        if (input.movementId !== undefined) {
          const movement = await lockMovement(tx, input.movementId);
          if (movement.kind !== "pending_sale" || movement.status !== "open")
            fail("رد تحصيل الحركة متاح للبيع المعلق المفتوح فقط.", "CONFLICT");
          const receipts = bounded(
            await tx
              .select()
              .from(movementPayments)
              .where(eq(movementPayments.movementId, input.movementId))
              .limit(MAX_SOURCE_ROWS + 1),
            "تحصيلات الحركة"
          );
          const refunds = bounded(
            await tx
              .select()
              .from(cashEntries)
              .where(
                and(
                  eq(cashEntries.movementId, input.movementId),
                  eq(cashEntries.category, "refund")
                )
              )
              .limit(MAX_SOURCE_ROWS + 1),
            "ردود الحركة"
          );
          assertCanRefund(receipts, refunds, input.method, input.amountHalala);
        }
        const [entry] = await tx
          .insert(cashEntries)
          .values({ ...input, requestHash, createdBy: ctx.user.id })
          .$returningId();
        await audit(
          tx,
          ctx.user,
          input.branchId,
          "cash_entry",
          entry.id,
          "recorded",
          { ...input, settlement: "manual_recorded" }
        );
        return { entryId: entry.id, duplicate: false };
      });
    }),
  close: protectedProcedure
    .input(cashCloseInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertManagerBranch(db, ctx.user, input.branchId);
      return atomic(db, async tx => {
        const day = await lockDay(tx, input.branchId, input.date);
        if (!day)
          fail(
            "رصيد افتتاح اليوم غير مسجل؛ لا يمكن افتراضه صفراً.",
            "PRECONDITION_FAILED"
          );
        if (day.status === "closed") {
          const [closing] = await tx
            .select()
            .from(cashClosings)
            .where(eq(cashClosings.id, day.currentClosingId ?? 0))
            .limit(1);
          if (
            !closing ||
            closing.countedHalala !== input.countedHalala ||
            (closing.note ?? "") !== (input.note ?? "")
          )
            fail("اليوم مقفل؛ أعد فتحه بسبب مسجل قبل تقفيل جديد.", "CONFLICT");
          return {
            closingId: closing.id,
            revision: closing.revision,
            duplicate: true,
            preview: await previewCashDay(tx, input.branchId, input.date),
          };
        }
        const preview = await previewCashDay(tx, input.branchId, input.date);
        if (preview.expectedHalala === null)
          fail("رصيد الافتتاح مفقود.", "PRECONDITION_FAILED");
        const { openingHalala: _opening, ...rest } = preview;
        const snapshot: CashTotals = {
          openingHalala: day.openingHalala,
          cashSalesHalala: rest.cashSalesHalala,
          cashPurchasesHalala: rest.cashPurchasesHalala,
          cashStockAdditionsHalala: rest.cashStockAdditionsHalala ?? 0,
          cashMovementCollectionsHalala: rest.cashMovementCollectionsHalala,
          cashDepositsHalala: rest.cashDepositsHalala,
          cashExpensesHalala: rest.cashExpensesHalala,
          cashRefundsHalala: rest.cashRefundsHalala,
          cashWithdrawalsHalala: rest.cashWithdrawalsHalala,
          expectedHalala: rest.expectedHalala,
          methods: rest.methods,
          sourceFingerprint: rest.sourceFingerprint,
        };
        const revision = day.revision + 1;
        const varianceHalala = safeSum([
          input.countedHalala,
          -preview.expectedHalala,
        ]);
        const [closing] = await tx
          .insert(cashClosings)
          .values({
            cashDayId: day.id,
            branchId: input.branchId,
            date: input.date,
            revision,
            openingHalala: day.openingHalala,
            expectedHalala: preview.expectedHalala,
            countedHalala: input.countedHalala,
            varianceHalala,
            sourceFingerprint: preview.sourceFingerprint,
            snapshot: JSON.stringify(snapshot),
            closedBy: ctx.user.id,
            note: input.note,
          })
          .$returningId();
        await tx
          .update(cashDays)
          .set({ status: "closed", revision, currentClosingId: closing.id })
          .where(eq(cashDays.id, day.id));
        await audit(
          tx,
          ctx.user,
          input.branchId,
          "cash_day",
          day.id,
          "closed",
          {
            closingId: closing.id,
            revision,
            countedHalala: input.countedHalala,
            expectedHalala: preview.expectedHalala,
            varianceHalala,
            note: input.note,
            sourceFingerprint: preview.sourceFingerprint,
          }
        );
        return {
          closingId: closing.id,
          revision,
          duplicate: false,
          preview: await previewCashDay(tx, input.branchId, input.date),
        };
      });
    }),
  reopen: protectedProcedure
    .input(cashReopenInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertManagerBranch(db, ctx.user, input.branchId);
      return atomic(db, async tx => {
        const day = await lockDay(tx, input.branchId, input.date);
        if (!day || day.status !== "closed")
          fail("اليوم ليس مقفلاً.", "CONFLICT");
        await tx
          .update(cashDays)
          .set({
            status: "open",
            reopenedBy: ctx.user.id,
            reopenedAt: new Date(),
            reopenReason: input.reason,
          })
          .where(eq(cashDays.id, day.id));
        await audit(
          tx,
          ctx.user,
          input.branchId,
          "cash_day",
          day.id,
          "reopened",
          {
            reason: input.reason,
            previousClosingId: day.currentClosingId,
            previousRevision: day.revision,
          }
        );
        return {
          cashDayId: day.id,
          previousClosingId: day.currentClosingId,
          status: "open" as const,
        };
      });
    }),
  list: protectedProcedure
    .input(cashListInput)
    .query(async ({ ctx, input }): Promise<CashDayListResult> => {
      const db = await database();
      const ids = await managerBranchIds(db, ctx.user, input.branchId);
      if (!ids.length)
        return {
          items: [],
          total: 0,
          limit: input.limit,
          offset: input.offset,
          lastUpdatedAt: new Date(),
        };
      const filter = and(
        inArray(cashDays.branchId, ids),
        gte(cashDays.date, input.from),
        lte(cashDays.date, input.to)
      );
      const [total] = await db
        .select({ value: count() })
        .from(cashDays)
        .where(filter);
      const rows = await db
        .select({ day: cashDays, branchName: branches.name })
        .from(cashDays)
        .leftJoin(branches, eq(cashDays.branchId, branches.id))
        .where(filter)
        .orderBy(desc(cashDays.date), desc(cashDays.id))
        .limit(input.limit)
        .offset(input.offset);
      return {
        items: rows.map(({ day, branchName }) => ({ ...day, branchName })),
        total: Number(total.value),
        limit: input.limit,
        offset: input.offset,
        lastUpdatedAt: new Date(),
      };
    }),
});
