import { TRPCError } from "@trpc/server";
import type { InferInsertModel } from "drizzle-orm";
import { z } from "zod";
import { operationReceipts } from "../drizzle/schema";
import {
  cashClosings,
  cashDays,
  cashEntries,
  deviceMovements,
  movementPayments,
} from "./operations/schema";
import {
  MAX_MONEY_HALALA,
  movementKinds,
  movementStatuses,
  paymentMethods,
  saudiDate,
} from "./operations/contracts";

const id = z.number().int().positive().max(MAX_MONEY_HALALA);
const money = z.number().int().nonnegative().max(MAX_MONEY_HALALA);
const positiveMoney = money.positive();
const revision = z.number().int().nonnegative().max(MAX_MONEY_HALALA);
// MySQL BIGINT columns are exposed as numbers by the operations schema. Never
// accept values that would lose precision on a JSON export/import round trip.
const aggregateMoney = z
  .number()
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const date = z
  .union([z.date(), z.string().min(1), z.number().finite()])
  .pipe(z.coerce.date());
const hash = z
  .string()
  .regex(
    /^[a-fA-F0-9]{64}$/,
    "Expected a 64-character hexadecimal fingerprint"
  );
const requestId = z.string().min(8).max(80);
const text = z.string().max(65_535);

/** All six arrays are mandatory in v2, even when empty. No credential/session
 * tables or plaintext identity fields are part of this allowlisted shape. */
export const operationsBackupFields = {
  deviceMovements: z.array(
    z
      .object({
        id,
        requestId,
        requestHash: hash,
        deviceId: id,
        imei: z.string().regex(/^\d{15}$/),
        branchId: id,
        destinationBranchId: id.nullable(),
        kind: z.enum(movementKinds),
        status: z.enum(movementStatuses),
        recipientName: z.string().min(1).max(160),
        reason: text.min(1),
        dueAt: date.nullable(),
        dispatchedAt: date,
        createdBy: id,
        closedAt: date.nullable(),
        closedBy: id.nullable(),
        saleId: id.nullable(),
        expectedAmountHalala: positiveMoney.nullable(),
        costHalala: money,
      })
      .strict()
  ),
  movementPayments: z.array(
    z
      .object({
        id,
        requestId,
        requestHash: hash,
        movementId: id,
        method: z.enum(paymentMethods),
        amountHalala: positiveMoney,
        status: z.enum([
          "recorded",
          "manual_confirmed",
          "provider_confirmed",
          "failed",
        ]),
        paidAt: date,
        createdBy: id,
        confirmedBy: id.nullable(),
        reference: z.string().max(160).nullable(),
      })
      .strict()
  ),
  cashDays: z.array(
    z
      .object({
        id,
        branchId: id,
        date: saudiDate,
        openingHalala: money,
        status: z.enum(["open", "closed"]),
        revision,
        currentClosingId: id.nullable(),
        openedBy: id,
        openedAt: date,
        reopenedBy: id.nullable(),
        reopenedAt: date.nullable(),
        reopenReason: text.nullable(),
      })
      .strict()
  ),
  cashEntries: z.array(
    z
      .object({
        id,
        requestId,
        requestHash: hash,
        branchId: id,
        date: saudiDate,
        category: z.enum(["expense", "refund", "deposit", "withdrawal"]),
        method: z.enum(paymentMethods),
        amountHalala: positiveMoney,
        reason: text.min(1),
        movementId: id.nullable(),
        createdBy: id,
        createdAt: date,
      })
      .strict()
  ),
  cashClosings: z.array(
    z
      .object({
        id,
        cashDayId: id,
        branchId: id,
        date: saudiDate,
        revision: revision.positive(),
        openingHalala: money,
        expectedHalala: aggregateMoney,
        countedHalala: money,
        varianceHalala: aggregateMoney,
        sourceFingerprint: hash,
        snapshot: text.min(1),
        closedAt: date,
        closedBy: id,
        note: text.nullable(),
      })
      .strict()
  ),
  operationReceipts: z.array(
    z
      .object({
        id,
        kind: z.enum(["sale", "purchase"]),
        transactionId: z.string().min(8).max(80),
        requestHash: hash,
        actorId: id,
        branchId: id,
        resultId: id,
        createdAt: date,
      })
      .strict()
  ),
};

export const operationsBackupSchema = z.object(operationsBackupFields).strict();
export type OperationsBackupData = z.output<typeof operationsBackupSchema>;

/** Only the legacy columns needed for relational checks; accepts the existing
 * legacy backup shape without coupling this helper to routers.ts. */
export interface OperationsBackupLegacyData {
  branches: readonly { id: number; active: number }[];
  inventoryDevices: readonly {
    id: number;
    imei: string;
    branchId: number;
    status: string;
  }[];
  sales: readonly {
    id: number;
    transactionId: string;
    branchId: number;
    createdBy: number;
    totalHalala: number;
  }[];
  saleItems: readonly {
    id: number;
    saleId: number;
    deviceId: number;
    imei: string;
    unitPriceHalala: number;
    costHalala: number;
  }[];
  purchases: readonly {
    id: number;
    transactionId: string;
    branchId: number;
    createdBy: number;
  }[];
}

function invalid(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: `Backup ${message}.` });
}
const unique = (values: readonly (number | string)[], label: string) => {
  if (new Set(values).size !== values.length)
    invalid(`contains duplicate ${label}`);
};

/** Pure validation. The owner-only backup restore is the trust boundary: stored
 * provider_confirmed records are preserved, never manufactured or upgraded.
 * This does not verify provider evidence and must NOT be used as a client
 * payment-write or provider-confirmation endpoint. */
export function validateOperationsBackupRelations(
  data: OperationsBackupData,
  legacy: OperationsBackupLegacyData,
  userIds: ReadonlySet<number>
): void {
  // Also fail closed if this public helper is called without a preceding parse.
  operationsBackupSchema.parse(
    Object.fromEntries(
      Object.keys(operationsBackupFields).map(key => [
        key,
        data[key as keyof OperationsBackupData],
      ])
    )
  );
  const branches = new Map(legacy.branches.map(row => [row.id, row]));
  const devices = new Map(legacy.inventoryDevices.map(row => [row.id, row]));
  const sales = new Map(legacy.sales.map(row => [row.id, row]));
  const purchases = new Map(legacy.purchases.map(row => [row.id, row]));
  const movements = new Map(data.deviceMovements.map(row => [row.id, row]));
  const days = new Map(data.cashDays.map(row => [row.id, row]));
  const closings = new Map(data.cashClosings.map(row => [row.id, row]));
  const saleItems = new Map<
    number,
    OperationsBackupLegacyData["saleItems"][number][]
  >();
  for (const item of legacy.saleItems) {
    const rows = saleItems.get(item.saleId) ?? [];
    rows.push(item);
    saleItems.set(item.saleId, rows);
  }
  const actor = (value: number | null, label: string) => {
    if (value !== null && !userIds.has(value))
      invalid(`${label} refers to a missing user`);
  };
  const branch = (value: number, label: string, active = false) => {
    const row = branches.get(value);
    if (!row || (active && row.active !== 1))
      invalid(`${label} refers to a missing or inactive branch`);
  };
  for (const [name, rows] of Object.entries(data)) {
    // The main router passes its full v2 object as data, so ignore legacy keys.
    if (!(name in operationsBackupFields)) continue;
    unique(
      rows.map((row: { id: number }) => row.id),
      `${name} IDs`
    );
  }
  for (const [name, rows] of [
    ["movement", data.deviceMovements],
    ["movement payment", data.movementPayments],
    ["cash entry", data.cashEntries],
  ] as const)
    unique(
      rows.map(row => row.requestId),
      `${name} request IDs`
    );
  unique(
    data.deviceMovements.flatMap(row =>
      row.saleId === null ? [] : [row.saleId]
    ),
    "movement sale links"
  );
  unique(
    data.deviceMovements
      .filter(row => row.status === "open")
      .map(row => row.deviceId),
    "open movements for a device"
  );
  unique(
    data.cashDays.map(row => `${row.branchId}:${row.date}`),
    "cash-day branch/date pairs"
  );
  unique(
    data.cashClosings.map(row => `${row.cashDayId}:${row.revision}`),
    "cash-closing day/revision pairs"
  );
  unique(
    data.operationReceipts.map(row => `${row.kind}:${row.transactionId}`),
    "operation receipt kind/transaction pairs"
  );
  const dayKeys = new Set(
    data.cashDays.map(row => `${row.branchId}:${row.date}`)
  );

  for (const row of data.deviceMovements) {
    branch(row.branchId, "movement source", true);
    if (devices.get(row.deviceId)?.imei !== row.imei)
      invalid("movement refers to a missing device or mismatched IMEI");
    actor(row.createdBy, "movement creator");
    actor(row.closedBy, "movement closer");
    if (row.kind === "transfer") {
      if (
        row.destinationBranchId === null ||
        row.destinationBranchId === row.branchId
      )
        invalid("transfer requires a different destination branch");
      branch(row.destinationBranchId!, "movement destination", true);
    } else if (row.destinationBranchId !== null)
      invalid("non-transfer movement has a destination branch");
    if ((row.kind === "pending_sale") !== (row.expectedAmountHalala !== null))
      invalid("movement has an inconsistent expected sale amount");
    if (row.status === "open") {
      const device = devices.get(row.deviceId);
      if (device?.status !== "reserved")
        invalid("open movement device must remain reserved");
      if (device.branchId !== row.branchId)
        invalid("open movement device must remain in its source branch");
      if (row.closedAt !== null || row.closedBy !== null)
        invalid("open movement contains closing metadata");
    } else if (row.closedAt === null || row.closedBy === null)
      invalid("closed movement is missing its closing actor or timestamp");
    if (row.status === "received" && row.kind !== "transfer")
      invalid("non-transfer movement has a received status");
    if (row.status === "sold") {
      const sale = row.saleId === null ? undefined : sales.get(row.saleId);
      const items =
        row.saleId === null ? [] : (saleItems.get(row.saleId) ?? []);
      if (
        row.kind !== "pending_sale" ||
        !sale ||
        sale.branchId !== row.branchId ||
        sale.totalHalala !== row.expectedAmountHalala ||
        sale.createdBy !== row.closedBy ||
        items.length !== 1 ||
        items[0].deviceId !== row.deviceId ||
        items[0].imei !== row.imei ||
        items[0].unitPriceHalala !== row.expectedAmountHalala ||
        items[0].costHalala !== row.costHalala
      ) {
        invalid(
          "sold movement has an inconsistent sale, item, branch, amount, or closing actor link"
        );
      }
    } else if (row.saleId !== null)
      invalid("unsold movement contains a sale link");
  }

  const collected = new Map<number, bigint>();
  for (const row of data.movementPayments) {
    const movement = movements.get(row.movementId);
    if (!movement || movement.kind !== "pending_sale")
      invalid(
        "movement payment refers to a missing or non-pending-sale movement"
      );
    actor(row.createdBy, "movement payment creator");
    actor(row.confirmedBy, "movement payment confirmer");
    if (row.status === "manual_confirmed" && row.confirmedBy === null)
      invalid("manually confirmed movement payment has no confirming actor");
    // recorded is real collection, even without a provider/manual confirmation;
    // failed attempts are not collections. Do not promote any imported status.
    if (row.status !== "failed")
      collected.set(
        row.movementId,
        (collected.get(row.movementId) ?? 0n) + BigInt(row.amountHalala)
      );
  }
  for (const [movementId, amount] of collected) {
    const expected = movements.get(movementId)!.expectedAmountHalala;
    if (expected === null || amount > BigInt(expected))
      invalid("movement collections exceed the expected pending-sale amount");
  }

  for (const row of data.cashDays) {
    branch(row.branchId, "cash day");
    actor(row.openedBy, "cash-day opener");
    actor(row.reopenedBy, "cash-day reopener");
    if (row.currentClosingId !== null) {
      const closing = closings.get(row.currentClosingId);
      if (
        !closing ||
        closing.cashDayId !== row.id ||
        closing.revision !== row.revision
      )
        invalid(
          "cash day has an invalid current closing reference or revision"
        );
    }
    if (row.status === "closed" && row.currentClosingId === null)
      invalid("closed cash day has no current closing");
  }
  for (const row of data.cashEntries) {
    branch(row.branchId, "cash entry");
    actor(row.createdBy, "cash-entry creator");
    if (!dayKeys.has(`${row.branchId}:${row.date}`))
      invalid("cash entry refers to a missing cash day");
    if (row.movementId !== null) {
      const movement = movements.get(row.movementId);
      if (
        !movement ||
        movement.branchId !== row.branchId ||
        movement.kind !== "pending_sale" ||
        row.category !== "refund"
      )
        invalid(
          "cash entry has an invalid refund movement or branch reference"
        );
    }
  }
  for (const row of data.cashClosings) {
    branch(row.branchId, "cash closing");
    actor(row.closedBy, "cash-closing actor");
    const day = days.get(row.cashDayId);
    if (
      !day ||
      day.branchId !== row.branchId ||
      day.date !== row.date ||
      day.openingHalala !== row.openingHalala
    )
      invalid("cash closing refers to a missing or mismatched cash day");
    if (row.revision > day.revision)
      invalid("cash closing revision exceeds its cash day revision");
    if (
      BigInt(row.countedHalala) - BigInt(row.expectedHalala) !==
      BigInt(row.varianceHalala)
    )
      invalid("cash closing has an inconsistent variance");
  }
  for (const row of data.operationReceipts) {
    branch(row.branchId, "operation receipt");
    actor(row.actorId, "operation receipt actor");
    const result =
      row.kind === "sale"
        ? sales.get(row.resultId)
        : purchases.get(row.resultId);
    if (
      !result ||
      result.transactionId !== row.transactionId ||
      result.branchId !== row.branchId ||
      result.createdBy !== row.actorId
    )
      invalid(
        "operation receipt does not match its transaction, kind, result, branch, or creator"
      );
  }
}

type OperationsTable =
  | typeof deviceMovements
  | typeof movementPayments
  | typeof cashDays
  | typeof cashEntries
  | typeof cashClosings
  | typeof operationReceipts;

type OperationsReadQuery<Row> = PromiseLike<Row[]> & {
  limit(count: number): PromiseLike<Row[]>;
};
type OperationsInsert<T extends OperationsTable> = {
  values(rows: InferInsertModel<T>[]): PromiseLike<unknown>;
};

/** Structural ports work with both a Drizzle database and its transaction;
 * importing this module never connects to or writes to a database. Read rows
 * are validated at the export boundary, avoiding coupling to Drizzle internals. */
export interface OperationsBackupReader {
  select(): {
    from(table: OperationsTable): OperationsReadQuery<unknown>;
  };
}
export interface OperationsBackupWriter {
  delete(table: OperationsTable): PromiseLike<unknown>;
  insert(
    table: typeof deviceMovements
  ): OperationsInsert<typeof deviceMovements>;
  insert(
    table: typeof movementPayments
  ): OperationsInsert<typeof movementPayments>;
  insert(table: typeof cashDays): OperationsInsert<typeof cashDays>;
  insert(table: typeof cashEntries): OperationsInsert<typeof cashEntries>;
  insert(table: typeof cashClosings): OperationsInsert<typeof cashClosings>;
  insert(
    table: typeof operationReceipts
  ): OperationsInsert<typeof operationReceipts>;
}

export async function exportOperationsBackup(
  db: OperationsBackupReader
): Promise<OperationsBackupData> {
  const [movements, collections, days, entries, closings, receipts] =
    await Promise.all([
      db.select().from(deviceMovements),
      db.select().from(movementPayments),
      db.select().from(cashDays),
      db.select().from(cashEntries),
      db.select().from(cashClosings),
      db.select().from(operationReceipts),
    ]);
  return operationsBackupSchema.parse({
    deviceMovements: movements,
    movementPayments: collections,
    cashDays: days,
    cashEntries: entries,
    cashClosings: closings,
    operationReceipts: receipts,
  });
}

/** Guard only the five NEW tables. Receipts already existed in v1 deployments:
 * safely restoring a legacy backup clears those stale fingerprints and replay
 * subsequently fails closed. Receipts alone must not block that legacy path. */
export async function hasOperationsData(
  db: OperationsBackupReader
): Promise<boolean> {
  for (const table of [
    deviceMovements,
    movementPayments,
    cashDays,
    cashEntries,
    cashClosings,
  ] as const) {
    if ((await db.select().from(table).limit(1)).length > 0) return true;
  }
  return false;
}

/** Call within the same owner restore transaction, before deleting legacy rows. */
export async function deleteOperationsForRestore(
  tx: Pick<OperationsBackupWriter, "delete">
): Promise<void> {
  for (const table of [
    movementPayments,
    cashClosings,
    cashEntries,
    cashDays,
    deviceMovements,
    operationReceipts,
  ] as const) {
    await tx.delete(table);
  }
}

/** Legacy branches/devices/sales/items/purchases must already have been inserted.
 * Caller must parse/validate first and use the same transaction for all writes. */
export async function restoreOperationsAfterLegacy(
  tx: Pick<OperationsBackupWriter, "insert">,
  data: OperationsBackupData
): Promise<void> {
  if (data.deviceMovements.length)
    await tx.insert(deviceMovements).values(data.deviceMovements);
  if (data.cashDays.length) await tx.insert(cashDays).values(data.cashDays);
  if (data.movementPayments.length)
    await tx.insert(movementPayments).values(data.movementPayments);
  if (data.cashEntries.length)
    await tx.insert(cashEntries).values(data.cashEntries);
  if (data.cashClosings.length)
    await tx.insert(cashClosings).values(data.cashClosings);
  if (data.operationReceipts.length)
    await tx.insert(operationReceipts).values(data.operationReceipts);
}
