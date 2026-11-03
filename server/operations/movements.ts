import { and, count, desc, eq, inArray, like, or } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import {
  branches,
  inventoryDevices,
  payments,
  saleItems,
  sales,
  users,
} from "../../drizzle/schema";
import { protectedProcedure, router } from "../_core/trpc";
import { assertManagerBranch, managerBranchIds } from "../reporting/access";
import { escapeLikeTerm } from "../pos.helpers";
import {
  MAX_SOURCE_ROWS,
  movementConfirmInput,
  movementCreateInput,
  movementDetailInput,
  movementFinalizeInput,
  movementListInput,
  movementPaymentInput,
  movementReceiveInput,
  movementReturnInput,
  type MovementListItem,
  type MovementListResult,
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
  assertCanCollect,
  assertFullyPaid,
  assertRefundReconciled,
  collectionTotals,
  fail,
  fingerprint,
} from "./domain";
import {
  cashEntries,
  deviceMovements,
  movementPayments,
  type DeviceMovement,
} from "./schema";

async function movementEvidence(tx: OperationsExecutor, movementId: number) {
  const collections = bounded(
    await tx
      .select()
      .from(movementPayments)
      .where(eq(movementPayments.movementId, movementId))
      .orderBy(movementPayments.id)
      .limit(MAX_SOURCE_ROWS + 1),
    "دفعات الحركة"
  );
  const refunds = bounded(
    await tx
      .select()
      .from(cashEntries)
      .where(
        and(
          eq(cashEntries.movementId, movementId),
          eq(cashEntries.category, "refund")
        )
      )
      .orderBy(cashEntries.id)
      .limit(MAX_SOURCE_ROWS + 1),
    "ردود الحركة"
  );
  return { collections, refunds };
}
async function lockReservedDevice(
  tx: OperationsExecutor,
  movement: DeviceMovement
) {
  const [device] = await tx
    .select()
    .from(inventoryDevices)
    .where(eq(inventoryDevices.id, movement.deviceId))
    .limit(1)
    .for("update");
  if (
    !device ||
    device.imei !== movement.imei ||
    device.branchId !== movement.branchId ||
    device.status !== "reserved"
  )
    fail(
      "حالة الجهاز أو فرعه لا تطابق الحركة؛ اطلب مراجعة المخزون.",
      "CONFLICT"
    );
  return device;
}
export const operationsRouter = router({
  destinations: protectedProcedure.query(async ({ ctx }) => {
    const db = await database();
    const ids = await managerBranchIds(db, ctx.user);
    if (!ids.length)
      fail("تحتاج صلاحية مدير في فرع نشط لإنشاء تحويل.", "FORBIDDEN");
    return db
      .select({ id: branches.id, name: branches.name, code: branches.code })
      .from(branches)
      .where(eq(branches.active, 1))
      .orderBy(branches.id);
  }),
  detail: protectedProcedure
    .input(movementDetailInput)
    .query(async ({ ctx, input }): Promise<MovementListItem> => {
      const db = await database();
      const ids = await managerBranchIds(db, ctx.user);
      return db.transaction(async tx => {
        const [movement] = await tx
          .select()
          .from(deviceMovements)
          .where(eq(deviceMovements.id, input.movementId))
          .limit(1);
        if (!movement) fail("حركة الجهاز غير موجودة.", "NOT_FOUND");
        if (
          !ids.includes(movement.branchId) &&
          !(
            movement.destinationBranchId !== null &&
            ids.includes(movement.destinationBranchId)
          )
        )
          fail("الحركة خارج فروعك الإدارية.", "FORBIDDEN");
        const destination = alias(branches, "detailDestination");
        const [details] = await tx
          .select({
            company: inventoryDevices.company,
            model: inventoryDevices.model,
            color: inventoryDevices.color,
            capacity: inventoryDevices.capacity,
            condition: inventoryDevices.condition,
            employeeName: users.name,
            branchName: branches.name,
            destinationBranchName: destination.name,
          })
          .from(deviceMovements)
          .innerJoin(
            inventoryDevices,
            eq(deviceMovements.deviceId, inventoryDevices.id)
          )
          .leftJoin(users, eq(deviceMovements.createdBy, users.id))
          .leftJoin(branches, eq(deviceMovements.branchId, branches.id))
          .leftJoin(
            destination,
            eq(deviceMovements.destinationBranchId, destination.id)
          )
          .where(eq(deviceMovements.id, input.movementId))
          .limit(1);
        if (!details) fail("الجهاز المرتبط بالحركة غير موجود.", "CONFLICT");
        const { collections, refunds } = await movementEvidence(
          tx,
          movement.id
        );
        const { requestHash: _hash, ...row } = movement;
        return {
          ...row,
          ...details,
          ...collectionTotals(row.expectedAmountHalala, collections, refunds),
          payments: collections.map(
            ({ requestHash: _paymentHash, ...payment }) => payment
          ),
        };
      });
    }),
  list: protectedProcedure
    .input(movementListInput)
    .query(async ({ ctx, input }): Promise<MovementListResult> => {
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
      const filters = [
        or(
          inArray(deviceMovements.branchId, ids),
          inArray(deviceMovements.destinationBranchId, ids)
        ),
      ];
      if (input.status) filters.push(eq(deviceMovements.status, input.status));
      if (input.kind) filters.push(eq(deviceMovements.kind, input.kind));
      if (input.search) {
        const term = `%${escapeLikeTerm(input.search)}%`;
        filters.push(
          or(
            like(deviceMovements.imei, term),
            like(deviceMovements.recipientName, term),
            like(inventoryDevices.company, term),
            like(inventoryDevices.model, term)
          )
        );
      }
      const filter = and(...filters);
      const destination = alias(branches, "movementDestination");
      const [total] = await db
        .select({ value: count() })
        .from(deviceMovements)
        .innerJoin(
          inventoryDevices,
          eq(deviceMovements.deviceId, inventoryDevices.id)
        )
        .where(filter);
      const rows = await db
        .select({
          movement: deviceMovements,
          company: inventoryDevices.company,
          model: inventoryDevices.model,
          color: inventoryDevices.color,
          capacity: inventoryDevices.capacity,
          condition: inventoryDevices.condition,
          employeeName: users.name,
          branchName: branches.name,
          destinationBranchName: destination.name,
        })
        .from(deviceMovements)
        .innerJoin(
          inventoryDevices,
          eq(deviceMovements.deviceId, inventoryDevices.id)
        )
        .leftJoin(users, eq(deviceMovements.createdBy, users.id))
        .leftJoin(branches, eq(deviceMovements.branchId, branches.id))
        .leftJoin(
          destination,
          eq(deviceMovements.destinationBranchId, destination.id)
        )
        .where(filter)
        .orderBy(desc(deviceMovements.dispatchedAt), desc(deviceMovements.id))
        .limit(input.limit)
        .offset(input.offset);
      const pageIds = rows.map(r => r.movement.id);
      const collectionRows = pageIds.length
        ? bounded(
            await db
              .select()
              .from(movementPayments)
              .where(inArray(movementPayments.movementId, pageIds))
              .orderBy(movementPayments.id)
              .limit(MAX_SOURCE_ROWS + 1),
            "دفعات صفحة الحركات"
          )
        : [];
      const refundRows = pageIds.length
        ? bounded(
            await db
              .select()
              .from(cashEntries)
              .where(
                and(
                  inArray(cashEntries.movementId, pageIds),
                  eq(cashEntries.category, "refund")
                )
              )
              .limit(MAX_SOURCE_ROWS + 1),
            "ردود صفحة الحركات"
          )
        : [];
      const items = rows.map(({ movement, ...details }) => {
        const { requestHash: _hash, ...row } = movement;
        const paymentRows = collectionRows
          .filter(p => p.movementId === row.id)
          .map(({ requestHash: _paymentHash, ...payment }) => payment);
        const refunds = refundRows.filter(p => p.movementId === row.id);
        return {
          ...row,
          ...details,
          ...collectionTotals(row.expectedAmountHalala, paymentRows, refunds),
          payments: paymentRows,
        };
      });
      return {
        items,
        total: Number(total.value),
        limit: input.limit,
        offset: input.offset,
        lastUpdatedAt: new Date(),
      };
    }),
  create: protectedProcedure
    .input(movementCreateInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      await assertManagerBranch(db, ctx.user, input.branchId);
      const requestHash = fingerprint({ ...input, actorId: ctx.user.id });
      return atomic(db, async tx => {
        const [existing] = await tx
          .select()
          .from(deviceMovements)
          .where(eq(deviceMovements.requestId, input.requestId))
          .limit(1);
        if (existing) {
          await assertManagerBranch(db, ctx.user, existing.branchId);
          if (
            existing.requestHash !== requestHash ||
            existing.createdBy !== ctx.user.id
          )
            fail("معرّف الحركة مستخدم ببيانات مختلفة.", "CONFLICT");
          return {
            movementId: existing.id,
            status: existing.status,
            duplicate: true,
          };
        }
        if (input.destinationBranchId !== undefined) {
          const [destination] = await tx
            .select({ id: branches.id })
            .from(branches)
            .where(
              and(
                eq(branches.id, input.destinationBranchId),
                eq(branches.active, 1)
              )
            )
            .limit(1);
          if (!destination)
            fail("فرع الوجهة غير موجود أو غير نشط.", "BAD_REQUEST");
        }
        const [device] = await tx
          .select()
          .from(inventoryDevices)
          .where(eq(inventoryDevices.imei, input.imei))
          .limit(1)
          .for("update");
        if (
          !device ||
          device.branchId !== input.branchId ||
          device.status !== "available"
        )
          fail("الجهاز غير متاح أو لا يتبع الفرع المختار.", "CONFLICT");
        const [openMovement] = await tx
          .select({ id: deviceMovements.id })
          .from(deviceMovements)
          .where(
            and(
              eq(deviceMovements.deviceId, device.id),
              eq(deviceMovements.status, "open")
            )
          )
          .limit(1);
        if (openMovement) fail("للجهاز حركة مفتوحة بالفعل.", "CONFLICT");
        const [movement] = await tx
          .insert(deviceMovements)
          .values({
            ...input,
            requestHash,
            deviceId: device.id,
            costHalala: device.costHalala,
            createdBy: ctx.user.id,
          })
          .$returningId();
        await tx
          .update(inventoryDevices)
          .set({ status: "reserved" })
          .where(
            and(
              eq(inventoryDevices.id, device.id),
              eq(inventoryDevices.status, "available")
            )
          );
        await audit(
          tx,
          ctx.user,
          input.branchId,
          "device_movement",
          movement.id,
          "dispatched",
          { ...input, deviceId: device.id, costHalala: device.costHalala }
        );
        return {
          movementId: movement.id,
          status: "open" as const,
          duplicate: false,
        };
      });
    }),
  receive: protectedProcedure
    .input(movementReceiveInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      return atomic(db, async tx => {
        const movement = await lockMovement(tx, input.movementId);
        if (
          movement.kind !== "transfer" ||
          movement.destinationBranchId === null
        )
          fail("الاستلام بين الفروع متاح لحركة تحويل فقط.");
        await assertManagerBranch(db, ctx.user, movement.destinationBranchId);
        if (movement.status === "received")
          return {
            movementId: movement.id,
            status: "received" as const,
            duplicate: true,
          };
        if (movement.status !== "open")
          fail("الحركة ليست مفتوحة للاستلام.", "CONFLICT");
        await lockReservedDevice(tx, movement);
        await tx
          .update(inventoryDevices)
          .set({ branchId: movement.destinationBranchId, status: "available" })
          .where(eq(inventoryDevices.id, movement.deviceId));
        await tx
          .update(deviceMovements)
          .set({
            status: "received",
            closedAt: new Date(),
            closedBy: ctx.user.id,
          })
          .where(eq(deviceMovements.id, movement.id));
        await audit(
          tx,
          ctx.user,
          movement.destinationBranchId,
          "device_movement",
          movement.id,
          "received",
          {
            reason: input.reason ?? null,
            sourceBranchId: movement.branchId,
            destinationBranchId: movement.destinationBranchId,
            deviceId: movement.deviceId,
          }
        );
        return {
          movementId: movement.id,
          status: "received" as const,
          duplicate: false,
        };
      });
    }),
  returnDevice: protectedProcedure
    .input(movementReturnInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      return atomic(db, async tx => {
        const movement = await lockMovement(tx, input.movementId);
        await assertManagerBranch(db, ctx.user, movement.branchId);
        if (movement.status === "returned")
          return {
            movementId: movement.id,
            status: "returned" as const,
            duplicate: true,
          };
        if (movement.status !== "open")
          fail(
            "الحركة ليست مفتوحة للإرجاع؛ استخدم مسار مرتجع البيع إن تم اعتماده.",
            "CONFLICT"
          );
        const evidence = await movementEvidence(tx, movement.id);
        assertRefundReconciled(evidence.collections, evidence.refunds);
        await lockReservedDevice(tx, movement);
        await tx
          .update(inventoryDevices)
          .set({ status: "available" })
          .where(eq(inventoryDevices.id, movement.deviceId));
        await tx
          .update(deviceMovements)
          .set({
            status: "returned",
            closedAt: new Date(),
            closedBy: ctx.user.id,
          })
          .where(eq(deviceMovements.id, movement.id));
        await audit(
          tx,
          ctx.user,
          movement.branchId,
          "device_movement",
          movement.id,
          "returned",
          {
            reason: input.reason,
            refunds: evidence.refunds.map(p => p.id),
            collections: evidence.collections.map(p => p.id),
            stockReturnIsRefund: false,
          }
        );
        return {
          movementId: movement.id,
          status: "returned" as const,
          duplicate: false,
        };
      });
    }),
  recordPayment: protectedProcedure
    .input(movementPaymentInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      const requestHash = fingerprint({ ...input, actorId: ctx.user.id });
      return atomic(db, async tx => {
        const movement = await lockMovement(tx, input.movementId);
        await assertManagerBranch(db, ctx.user, movement.branchId);
        const [existing] = await tx
          .select()
          .from(movementPayments)
          .where(eq(movementPayments.requestId, input.requestId))
          .limit(1);
        if (existing) {
          if (
            existing.requestHash !== requestHash ||
            existing.movementId !== movement.id ||
            existing.createdBy !== ctx.user.id
          )
            fail("معرّف التحصيل مستخدم ببيانات مختلفة.", "CONFLICT");
          return {
            paymentId: existing.id,
            status: existing.status,
            duplicate: true,
          };
        }
        if (movement.kind !== "pending_sale" || movement.status !== "open")
          fail("التحصيل متاح للبيع المعلق المفتوح فقط.", "CONFLICT");
        const { collections, refunds } = await movementEvidence(
          tx,
          movement.id
        );
        assertCanCollect(
          movement.expectedAmountHalala,
          collections,
          input.amountHalala,
          refunds
        );
        // Always recorded first, even for cash. Confirmation is an explicit manager action.
        // No day-close check: late/offline receipts remain recordable and flag changed snapshots.
        const [payment] = await tx
          .insert(movementPayments)
          .values({
            ...input,
            requestHash,
            status: "recorded",
            createdBy: ctx.user.id,
          })
          .$returningId();
        await audit(
          tx,
          ctx.user,
          movement.branchId,
          "movement_payment",
          payment.id,
          "recorded",
          { ...input, providerConnected: false, movementId: movement.id }
        );
        return {
          paymentId: payment.id,
          status: "recorded" as const,
          duplicate: false,
        };
      });
    }),
  confirmPayment: protectedProcedure
    .input(movementConfirmInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      return atomic(db, async tx => {
        const [candidate] = await tx
          .select({ movementId: movementPayments.movementId })
          .from(movementPayments)
          .where(eq(movementPayments.id, input.paymentId))
          .limit(1);
        if (!candidate) fail("دفعة التحصيل غير موجودة.", "NOT_FOUND");
        const movement = await lockMovement(tx, candidate.movementId);
        await assertManagerBranch(db, ctx.user, movement.branchId);
        const [payment] = await tx
          .select()
          .from(movementPayments)
          .where(eq(movementPayments.id, input.paymentId))
          .limit(1)
          .for("update");
        if (!payment) fail("دفعة التحصيل غير موجودة.", "NOT_FOUND");
        if (payment.status === "manual_confirmed") {
          if (payment.reference !== input.reference)
            fail("الدفعة مؤكدة بمرجع آخر؛ لا يمكن استبداله.", "CONFLICT");
          return {
            paymentId: payment.id,
            status: "manual_confirmed" as const,
            duplicate: true,
          };
        }
        if (movement.status !== "open" || payment.status !== "recorded")
          fail("الدفعة غير متاحة للتأكيد اليدوي.", "CONFLICT");
        await tx
          .update(movementPayments)
          .set({
            status: "manual_confirmed",
            confirmedBy: ctx.user.id,
            reference: input.reference,
          })
          .where(eq(movementPayments.id, payment.id));
        await audit(
          tx,
          ctx.user,
          movement.branchId,
          "movement_payment",
          payment.id,
          "manual_confirmed",
          {
            reason: input.reason,
            reference: input.reference,
            previousReference: payment.reference,
            movementId: movement.id,
            providerConfirmed: false,
          }
        );
        return {
          paymentId: payment.id,
          status: "manual_confirmed" as const,
          duplicate: false,
        };
      });
    }),
  finalizeSale: protectedProcedure
    .input(movementFinalizeInput)
    .mutation(async ({ ctx, input }) => {
      const db = await database();
      return atomic(db, async tx => {
        const movement = await lockMovement(tx, input.movementId);
        await assertManagerBranch(db, ctx.user, movement.branchId);
        // A retry must return the single committed sale, before touching already-sold inventory.
        if (movement.saleId !== null) {
          const [sale] = await tx
            .select()
            .from(sales)
            .where(eq(sales.id, movement.saleId))
            .limit(1);
          if (
            !sale ||
            movement.status !== "sold" ||
            sale.branchId !== movement.branchId
          )
            fail("رابط البيع يحتاج مراجعة المدير.", "CONFLICT");
          await assertManagerBranch(db, ctx.user, sale.branchId);
          return {
            movementId: movement.id,
            saleId: sale.id,
            transactionId: sale.transactionId,
            duplicate: true,
          };
        }
        if (movement.kind !== "pending_sale" || movement.status !== "open")
          fail("الاعتماد للبيع المعلق المفتوح فقط.", "CONFLICT");
        const { collections, refunds } = await movementEvidence(
          tx,
          movement.id
        );
        assertFullyPaid(movement.expectedAmountHalala, collections, refunds);
        const totalHalala = movement.expectedAmountHalala!;
        if (totalHalala < movement.costHalala && !input.belowCostReason?.trim())
          fail("البيع تحت التكلفة يحتاج سبب مدير صريح.");
        await lockReservedDevice(tx, movement);
        const transactionId = `movement-finalize:${movement.id}`;
        const [sale] = await tx
          .insert(sales)
          .values({
            transactionId,
            branchId: movement.branchId,
            totalHalala,
            status: "completed",
            createdBy: ctx.user.id,
          })
          .$returningId();
        await tx
          .insert(saleItems)
          .values({
            saleId: sale.id,
            deviceId: movement.deviceId,
            imei: movement.imei,
            unitPriceHalala: totalHalala,
            costHalala: movement.costHalala,
          });
        for (const payment of collections.filter(p => p.status !== "failed")) {
          // Legacy enum cannot encode provenance. movementPayments remains the authoritative evidence.
          await tx
            .insert(payments)
            .values({
              saleId: sale.id,
              method: payment.method,
              amountHalala: payment.amountHalala,
              status: "completed",
            });
        }
        await tx
          .update(inventoryDevices)
          .set({ status: "sold" })
          .where(eq(inventoryDevices.id, movement.deviceId));
        await tx
          .update(deviceMovements)
          .set({
            status: "sold",
            saleId: sale.id,
            closedAt: new Date(),
            closedBy: ctx.user.id,
          })
          .where(eq(deviceMovements.id, movement.id));
        await audit(
          tx,
          ctx.user,
          movement.branchId,
          "device_movement",
          movement.id,
          "sale_finalized",
          {
            reason: input.reason,
            belowCostReason: input.belowCostReason ?? null,
            saleId: sale.id,
            transactionId,
            totalHalala,
            costHalala: movement.costHalala,
            paymentIds: collections
              .filter(p => p.status !== "failed")
              .map(p => p.id),
            cashAlreadyCollected: true,
          }
        );
        await audit(
          tx,
          ctx.user,
          movement.branchId,
          "sale",
          sale.id,
          "created",
          {
            movementId: movement.id,
            transactionId,
            manuallyFinalized: true,
            reason: input.reason,
            belowCostReason: input.belowCostReason ?? null,
          }
        );
        return {
          movementId: movement.id,
          saleId: sale.id,
          transactionId,
          duplicate: false,
        };
      });
    }),
});
