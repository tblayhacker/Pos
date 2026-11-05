import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { inventoryDevices, users } from "../../drizzle/schema";
import { stockAdditionInput } from "../../shared/stockAddition";
import { protectedProcedure, router } from "../_core/trpc";
import {
  database,
  type OperationsExecutor,
  type Principal,
} from "../operations/common";
import { fail } from "../operations/domain";
import {
  assertManagerBranch,
  isGlobalReportManager,
} from "../reporting/access";
import {
  deviceSelection,
  assertBounded,
  reportDevice,
  requireIntegrity,
} from "../reporting/repository";
import {
  resolveReportRange,
  saudiDateKey,
  REPORT_ROW_LIMIT,
} from "../reporting/dates";
import { stockAdditions, stockAdditionPayments } from "./schema";
import { assertStockBranch, createStockAddition } from "./stockAddition";
const id = z.number().int().positive();
export const additionSelection = {
  id: stockAdditions.id,
  source: stockAdditions.source,
  transactionId: stockAdditions.transactionId,
  deviceId: stockAdditions.deviceId,
  imei: stockAdditions.imei,
  branchId: stockAdditions.branchId,
  costHalala: stockAdditions.costHalala,
  suggestedPriceHalala: stockAdditions.suggestedPriceHalala,
  reason: stockAdditions.reason,
  addedAt: stockAdditions.addedAt,
  createdBy: stockAdditions.createdBy,
  employeeName: users.name,
  ...deviceSelection,
};
export async function readStockAdditions(
  db: Pick<OperationsExecutor, "select">,
  ids: number[],
  start: Date,
  end: Date,
  actorId?: number,
  limit = REPORT_ROW_LIMIT
) {
  if (!ids.length) return [];
  const filters = [
    inArray(stockAdditions.branchId, ids),
    gte(stockAdditions.addedAt, start),
    lt(stockAdditions.addedAt, end),
  ];
  if (actorId !== undefined)
    filters.push(eq(stockAdditions.createdBy, actorId));
  const rows = assertBounded(
    await db
      .select(additionSelection)
      .from(stockAdditions)
      .leftJoin(
        inventoryDevices,
        eq(stockAdditions.deviceId, inventoryDevices.id)
      )
      .leftJoin(users, eq(stockAdditions.createdBy, users.id))
      .where(and(...filters))
      .orderBy(desc(stockAdditions.addedAt), desc(stockAdditions.id))
      .limit(limit + 1),
    "إضافات المخزون"
  );
  const lines = rows.length
    ? assertBounded(
        await db
          .select()
          .from(stockAdditionPayments)
          .where(
            inArray(
              stockAdditionPayments.stockAdditionId,
              rows.map(row => row.id)
            )
          )
          .orderBy(stockAdditionPayments.id)
          .limit(REPORT_ROW_LIMIT + 1),
        "دفعات إضافة المخزون"
      )
    : [];
  return rows.map(row => {
    const payments = lines.filter(p => p.stockAdditionId === row.id);
    requireIntegrity(
      payments.length > 0 &&
        payments.every(p => p.amountHalala > 0) &&
        payments.reduce((sum, p) => sum + p.amountHalala, 0) === row.costHalala,
      `دفعات إضافة المخزون ${row.id} لا تساوي التكلفة`
    );
    return {
      ...row,
      ...reportDevice(row),
      employeeName: row.employeeName ?? "اسم الموظف غير مسجل",
      addedAt: row.addedAt.toISOString(),
      date: saudiDateKey(row.addedAt),
      payments,
    };
  });
}
function ownOnly(user: Principal) {
  return !isGlobalReportManager(user) && user.accountRole !== "branch_manager";
}
export const stockAdditionsRouter = router({
  create: protectedProcedure
    .input(stockAdditionInput)
    .mutation(async ({ ctx, input }) =>
      createStockAddition(await database(), ctx.user, input)
    ),
  list: protectedProcedure
    .input(
      z.object({ branchId: id, from: z.string(), to: z.string() }).strict()
    )
    .query(async ({ ctx, input }) => {
      const db = await database();
      await assertStockBranch(db, ctx.user, input.branchId);
      if (!ownOnly(ctx.user))
        await assertManagerBranch(db, ctx.user, input.branchId);
      let range;
      try {
        range = resolveReportRange(input.from, input.to);
      } catch {
        fail("فترة إضافات المخزون غير صحيحة.");
      }
      return db.transaction(tx =>
        readStockAdditions(
          tx,
          [input.branchId],
          new Date(range.start),
          new Date(range.end),
          ownOnly(ctx.user) ? ctx.user.id : undefined
        )
      );
    }),
  detail: protectedProcedure
    .input(z.object({ stockAdditionId: id }).strict())
    .query(async ({ ctx, input }) => {
      const db = await database();
      return db.transaction(async tx => {
        // Authorize the real source branch and creator before projecting cost or lines.
        const [source] = await tx
          .select({
            branchId: stockAdditions.branchId,
            createdBy: stockAdditions.createdBy,
            addedAt: stockAdditions.addedAt,
          })
          .from(stockAdditions)
          .where(eq(stockAdditions.id, input.stockAdditionId))
          .limit(1);
        if (!source) fail("إضافة المخزون غير موجودة.", "NOT_FOUND");
        await assertStockBranch(tx, ctx.user, source.branchId);
        if (!ownOnly(ctx.user))
          await assertManagerBranch(tx, ctx.user, source.branchId);
        if (ownOnly(ctx.user) && source.createdBy !== ctx.user.id)
          fail(
            "يمكنك مراجعة إضافاتك فقط؛ تقارير التكاليف العامة للمدير المخول.",
            "FORBIDDEN"
          );
        const rows = await readStockAdditions(
          tx,
          [source.branchId],
          source.addedAt,
          new Date(source.addedAt.getTime() + 1000),
          ownOnly(ctx.user) ? ctx.user.id : undefined
        );
        const row = rows.find(row => row.id === input.stockAdditionId);
        if (!row) fail("تعذر قراءة تفاصيل إضافة المخزون.", "NOT_FOUND");
        return row;
      });
    }),
});
