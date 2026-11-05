import { z } from "zod";
import { stockAdditions, stockAdditionPayments } from "./schema";
import { stockAdditionMethods } from "../../shared/stockAddition";
import { fail } from "../operations/domain";
import type { OperationsBackupLegacyData } from "../operationsBackup";
import type { getDb } from "../db";
const id = z.number().int().positive().max(2_147_483_647);
const date = z.coerce.date();
export const stockBackupFields = {
  stockAdditions: z.array(
    z
      .object({
        id,
        source: z.literal("stockAddition"),
        transactionId: z.string().min(8).max(80),
        requestHash: z.string().regex(/^[a-f0-9]{64}$/),
        branchId: id,
        deviceId: id,
        imei: z.string().regex(/^\d{15}$/),
        costHalala: id,
        suggestedPriceHalala: id.nullable(),
        reason: z.string().min(1).max(1000),
        addedAt: date,
        createdBy: id,
        createdAt: date,
      })
      .strict()
  ),
  stockAdditionPayments: z.array(
    z
      .object({
        id,
        stockAdditionId: id,
        method: z.enum(stockAdditionMethods),
        amountHalala: id,
      })
      .strict()
  ),
};
export const stockBackupSchema = z.object(stockBackupFields).strict();
export type StockBackup = z.output<typeof stockBackupSchema>;
type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export async function exportStockBackup(
  db: Pick<Db, "select">
): Promise<StockBackup> {
  const [additions, payments] = await Promise.all([
    db.select().from(stockAdditions),
    db.select().from(stockAdditionPayments),
  ]);
  return stockBackupSchema.parse({
    stockAdditions: additions,
    stockAdditionPayments: payments,
  });
}
export async function hasStockData(db: Pick<Db, "select">) {
  return (
    (await db.select().from(stockAdditions).limit(1)).length > 0 ||
    (await db.select().from(stockAdditionPayments).limit(1)).length > 0
  );
}
export async function deleteStockForRestore(db: Pick<Db, "delete">) {
  await db.delete(stockAdditionPayments);
  await db.delete(stockAdditions);
}
export async function restoreStockAfterLegacy(
  db: Pick<Db, "insert">,
  data: StockBackup
) {
  if (data.stockAdditions.length)
    await db.insert(stockAdditions).values(data.stockAdditions);
  if (data.stockAdditionPayments.length)
    await db.insert(stockAdditionPayments).values(data.stockAdditionPayments);
}
export function validateStockBackupRelations(
  data: StockBackup,
  legacy: OperationsBackupLegacyData,
  userIds: ReadonlySet<number>
) {
  const invalid = (message: string): never =>
    fail(`نسخة إضافات المخزون غير مترابطة: ${message}`, "BAD_REQUEST");
  const unique = (values: (string | number)[], label: string) => {
    if (new Set(values).size !== values.length) invalid(label);
  };
  unique(
    data.stockAdditions.map(r => r.id),
    "معرّفات مكررة"
  );
  unique(
    data.stockAdditions.map(r => r.transactionId),
    "حركات مكررة"
  );
  unique(
    data.stockAdditions.map(r => r.deviceId),
    "مصادر جهاز مكررة"
  );
  unique(
    data.stockAdditions.map(r => r.imei),
    "IMEI مكرر"
  );
  unique(
    data.stockAdditionPayments.map(r => r.id),
    "دفعات مكررة"
  );
  const parents = new Map(data.stockAdditions.map(r => [r.id, r]));
  for (const row of data.stockAdditions) {
    const device = legacy.inventoryDevices.find(d => d.id === row.deviceId);
    // Current inventory branch may differ after a legitimate transfer; source branch remains immutable.
    if (
      !device ||
      device.imei !== row.imei ||
      !legacy.branches.some(b => b.id === row.branchId) ||
      !userIds.has(row.createdBy)
    )
      invalid("الجهاز أو الفرع أو المستخدم غير موجود");
    const lines = data.stockAdditionPayments.filter(
      p => p.stockAdditionId === row.id
    );
    if (
      !lines.length ||
      lines.reduce((sum, p) => sum + p.amountHalala, 0) !== row.costHalala
    )
      invalid("الدفعات لا تساوي التكلفة");
    if (
      legacy.purchases.some(
        p => (p as { deviceId?: number }).deviceId === row.deviceId
      )
    )
      invalid("الجهاز مرتبط بشراء وإضافة مخزون معاً");
  }
  for (const row of data.stockAdditionPayments)
    if (!parents.has(row.stockAdditionId)) invalid("دفعة بلا حركة أصلية");
}
