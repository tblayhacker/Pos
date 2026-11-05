import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { branches, branchUsers, inventoryDevices } from "../../drizzle/schema";
import {
  stockAdditionInput,
  type StockAdditionValidated,
} from "../../shared/stockAddition";
import {
  atomic,
  audit,
  type OperationsDatabase,
  type OperationsExecutor,
  type Principal,
} from "../operations/common";
import { fail, fingerprint } from "../operations/domain";
import { isGlobalReportManager } from "../reporting/access";
import { stockAdditions, stockAdditionPayments } from "./schema";

export async function stockBranchIds(
  db: Pick<OperationsExecutor, "select">,
  user: Principal
): Promise<number[]> {
  const rows = isGlobalReportManager(user)
    ? await db
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.active, 1))
    : await db
        .select({ id: branches.id })
        .from(branchUsers)
        .innerJoin(branches, eq(branchUsers.branchId, branches.id))
        .where(
          and(
            eq(branchUsers.userId, user.id),
            eq(branchUsers.active, 1),
            eq(branches.active, 1)
          )
        );
  return [...new Set(rows.map(row => row.id))];
}
export async function assertStockBranch(
  db: Pick<OperationsExecutor, "select">,
  user: Principal,
  branchId: number
) {
  if (!(await stockBranchIds(db, user)).includes(branchId))
    fail("هذا الفرع خارج صلاحياتك أو غير نشط.", "FORBIDDEN");
}
export function stockAdditionHash(
  input: StockAdditionValidated,
  actorId: number
) {
  const { status: _transport, ...logical } = input;
  return fingerprint({
    version: 1,
    source: "stockAddition",
    actorId,
    input: logical,
  });
}
export function verifyStockReplay(
  existing: typeof stockAdditions.$inferSelect,
  input: StockAdditionValidated,
  actorId: number,
  hash: string
) {
  if (
    existing.source !== "stockAddition" ||
    existing.transactionId !== input.transactionId ||
    existing.createdBy !== actorId ||
    existing.branchId !== input.branchId ||
    existing.imei !== input.imei ||
    existing.requestHash !== hash
  )
    fail(
      "معرّف إضافة المخزون مستخدم بمحتوى أو مستخدم أو فرع مختلف؛ احتفظ بالمسودة للمراجعة ولا تغيّر المعرّف.",
      "CONFLICT"
    );
  return {
    stockAdditionId: existing.id,
    deviceId: existing.deviceId,
    transactionId: existing.transactionId,
    duplicate: true,
  };
}
export async function createStockAddition(
  db: OperationsDatabase,
  user: Principal,
  raw: StockAdditionValidated
) {
  const input = stockAdditionInput.parse(raw);
  await assertStockBranch(db, user, input.branchId);
  const hash = stockAdditionHash(input, user.id);
  try {
    return await atomic(db, async tx => {
      await assertStockBranch(tx, user, input.branchId);
      const [existing] = await tx
        .select()
        .from(stockAdditions)
        .where(eq(stockAdditions.transactionId, input.transactionId))
        .limit(1)
        .for("update");
      if (existing) {
        await assertStockBranch(tx, user, existing.branchId);
        return verifyStockReplay(existing, input, user.id, hash);
      }
      const [duplicate] = await tx
        .select({ id: inventoryDevices.id })
        .from(inventoryDevices)
        .where(eq(inventoryDevices.imei, input.imei))
        .limit(1)
        .for("update");
      if (duplicate)
        fail("رقم IMEI مسجل بالفعل؛ لا يمكن إضافة جهاز مكرر.", "CONFLICT");
      // The inventory unique IMEI also rejects concurrent inserts; atomic() rolls back.
      const [device] = await tx
        .insert(inventoryDevices)
        .values({
          imei: input.imei,
          company: input.company,
          model: input.model,
          color: input.color,
          capacity: input.capacity,
          condition: input.condition,
          costHalala: input.costHalala,
          priceHalala: input.suggestedPriceHalala ?? 0,
          branchId: input.branchId,
          status: "available",
        })
        .$returningId();
      const [addition] = await tx
        .insert(stockAdditions)
        .values({
          source: "stockAddition",
          transactionId: input.transactionId,
          requestHash: hash,
          branchId: input.branchId,
          deviceId: device.id,
          imei: input.imei,
          costHalala: input.costHalala,
          suggestedPriceHalala: input.suggestedPriceHalala,
          reason: input.reason,
          addedAt: input.addedAt,
          createdBy: user.id,
        })
        .$returningId();
      await tx
        .insert(stockAdditionPayments)
        .values(
          input.payments.map(line => ({
            ...line,
            stockAdditionId: addition.id,
          }))
        );
      await audit(
        tx,
        user,
        input.branchId,
        "stockAddition",
        addition.id,
        "created",
        {
          transactionId: input.transactionId,
          deviceId: device.id,
          imei: input.imei,
          reason: input.reason,
          source: "stockAddition",
          settlement: "manual_recorded",
        }
      );
      return {
        stockAdditionId: addition.id,
        deviceId: device.id,
        transactionId: input.transactionId,
        duplicate: false,
      };
    });
  } catch (error) {
    if (error instanceof TRPCError && error.code === "CONFLICT") {
      // A competing transaction can commit after our initial receipt read but
      // before its IMEI/receipt unique-key check. Re-read outside the rolled-back
      // transaction; never turn an unrelated IMEI or changed request into success.
      await assertStockBranch(db, user, input.branchId);
      const [committed] = await db
        .select()
        .from(stockAdditions)
        .where(eq(stockAdditions.transactionId, input.transactionId))
        .limit(1);
      if (committed) return verifyStockReplay(committed, input, user.id, hash);
    }
    throw error;
  }
}
