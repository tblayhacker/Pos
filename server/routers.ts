import { COOKIE_NAME } from "@shared/const";
import { logoutSession } from "./account/service";
import { readLocalSession, clearSessionCookie } from "./account/sessions";
import {
  assertExpectedPrincipal,
  assertSafeMutation,
} from "./account/security";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import {
  adminProcedure,
  ownerProcedure,
  protectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { isNull } from "drizzle-orm";
import { encryptIdentityNumber } from "./_core/identityCrypto";
import { assistantRouter } from "./assistantRouter";
import { z } from "zod";
import { and, desc, eq, inArray, like, or } from "drizzle-orm";
import { getDb } from "./db";
import { getDashboardSummary } from "./dashboard";
import { hashOperationInput, verifyOperationReplay } from "./idempotency";
import { assertManagerBranch } from "./reporting/access";
import { stockBackupFields, exportStockBackup, hasStockData, deleteStockForRestore, restoreStockAfterLegacy, validateStockBackupRelations } from "./inventory/backup";
import { stockAdditionsRouter } from "./inventory/router";
import { reportsRouter } from "./reporting/router";
import { operationsRouter, cashDeskRouter } from "./operations";
import {
  operationsBackupFields,
  exportOperationsBackup,
  hasOperationsData,
  validateOperationsBackupRelations,
  deleteOperationsForRestore,
  restoreOperationsAfterLegacy,
} from "./operationsBackup";
import {
  MYSQL_INT_MAX,
  escapeLikeTerm,
  inventorySearchTerms,
  isLastFourImeiSearch,
  resolveDashboardDateRange,
  sumMySqlInt,
} from "./pos.helpers";
import {
  auditEvents,
  branchUsers,
  branches,
  customers,
  inventoryDevices,
  operationReceipts,
  payments,
  purchases,
  saleItems,
  sales,
  syncConflicts,
  returns,
  users,
} from "../drizzle/schema";

const id = z.number().int().positive();
const imei = z.string().regex(/^\d{15}$/, "IMEI must be exactly 15 digits");
// Backup imports retain the legacy nonnegative allowance; new money movements do not.
const money = z.number().int().nonnegative().max(MYSQL_INT_MAX);
export const positiveMoney = z
  .number()
  .int("يجب أن يكون المبلغ عدداً صحيحاً.")
  .positive("يجب أن يكون المبلغ أكبر من صفر.")
  .max(MYSQL_INT_MAX, "يجب ألا يتجاوز المبلغ الحد المسموح.");
const dbOrFail = async () => {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Database unavailable: configure DATABASE_URL and apply the reviewed migrations before using POS endpoints.",
    });
  return db;
};
const dbInt = z.number().int().min(0).max(2_147_483_647);
const dbId = z.number().int().positive().max(2_147_483_647);
const backupDate = z.coerce.date();
const identityCiphertext = z
  .string()
  .max(256)
  .refine(
    v => v.startsWith("enc:v1:"),
    "Identity number must be encrypted (enc:v1:); plaintext legacy values cannot be restored"
  )
  .nullable()
  .optional();
const backupDataSchema = z
  .object({
    branches: z.array(
      z
        .object({
          id: dbId,
          name: z.string().min(1).max(120),
          code: z.string().min(1).max(32),
          city: z.string().max(100).nullable(),
          active: z.union([z.literal(0), z.literal(1)]),
          createdAt: backupDate,
        })
        .strict()
    ),
    branchUsers: z.array(
      z
        .object({
          id: dbId,
          userId: dbId,
          branchId: dbId,
          role: z.enum(["manager", "employee"]),
          active: z.union([z.literal(0), z.literal(1)]),
        })
        .strict()
    ),
    inventoryDevices: z.array(
      z
        .object({
          id: dbId,
          imei,
          company: z.string().min(1).max(100),
          model: z.string().min(1).max(120),
          color: z.string().max(60).nullable(),
          capacity: z.string().max(40).nullable(),
          condition: z.enum(["new", "used"]),
          costHalala: money,
          priceHalala: money,
          branchId: dbId,
          status: z.enum(["available", "sold", "reserved", "returned"]),
          createdAt: backupDate,
        })
        .strict()
    ),
    customers: z.array(
      z
        .object({
          id: dbId,
          name: z.string().min(1).max(160),
          phone: z.string().max(32).nullable(),
          identityNumber: identityCiphertext,
          kind: z.enum(["customer", "supplier"]),
          createdAt: backupDate,
        })
        .strict()
    ),
    sales: z.array(
      z
        .object({
          id: dbId,
          transactionId: z.string().min(8).max(80),
          branchId: dbId,
          customerId: dbId.nullable(),
          totalHalala: money,
          status: z.enum([
            "pending_sync",
            "completed",
            "returned",
            "sync_conflict",
          ]),
          soldAt: backupDate,
          createdBy: dbId,
        })
        .strict()
    ),
    saleItems: z.array(
      z
        .object({
          id: dbId,
          saleId: dbId,
          deviceId: dbId,
          imei,
          unitPriceHalala: money,
          costHalala: money,
        })
        .strict()
    ),
    payments: z.array(
      z
        .object({
          id: dbId,
          saleId: dbId,
          amountHalala: money,
          method: z.enum([
            "cash",
            "card",
            "bank_transfer",
            "mada_model",
            "tabby_model",
            "tamara_model",
            "emkan_model",
            "other",
          ]),
          status: z.enum(["pending", "completed", "failed"]),
        })
        .strict()
    ),
    purchases: z.array(
      z
        .object({
          id: dbId,
          transactionId: z.string().min(8).max(80),
          branchId: dbId,
          supplierId: dbId.nullable(),
          personName: z.string().max(160).nullable(),
          identityNumber: identityCiphertext,
          deviceId: dbId,
          imei,
          costHalala: money,
          paymentMethod: z.string().min(1).max(40),
          status: z.enum(["pending_sync", "completed", "sync_conflict"]),
          purchasedAt: backupDate,
          createdBy: dbId,
        })
        .strict()
    ),
    returns: z.array(
      z
        .object({
          id: dbId,
          saleId: dbId,
          saleItemId: dbId,
          deviceId: dbId,
          imei,
          branchId: dbId,
          reason: z.string().min(1),
          disposition: z.enum(["restock", "repair", "damaged"]),
          createdBy: dbId,
          createdAt: backupDate,
        })
        .strict()
    ),
    auditEvents: z.array(
      z
        .object({
          id: dbId,
          branchId: dbId,
          entityType: z.string().min(1).max(40),
          entityId: dbId,
          action: z.string().min(1).max(40),
          actorId: dbId,
          details: z.string().nullable(),
          createdAt: backupDate,
        })
        .strict()
    ),
    syncConflicts: z.array(
      z
        .object({
          id: dbId,
          transactionId: z.string().min(1).max(80),
          branchId: dbId,
          payload: z.string().min(1),
          status: z.enum(["open", "resolved", "rejected"]),
          reviewedBy: dbId.nullable(),
          createdAt: backupDate,
        })
        .strict()
    ),
  })
  .strict();
const backupDataV2Schema = backupDataSchema
  .extend(operationsBackupFields)
  .strict();
const backupDataV3Schema = backupDataV2Schema.extend(stockBackupFields).strict();
const backupRestoreSchema = z.discriminatedUnion("version", [
  z.object({ version: z.literal(3), exportedAt: backupDate, data: backupDataV3Schema }).strict(),
  z
    .object({
      version: z.literal(1),
      exportedAt: backupDate,
      data: backupDataSchema,
    })
    .strict(),
  z
    .object({
      version: z.literal(2),
      exportedAt: backupDate,
      data: backupDataV2Schema,
    })
    .strict(),
]);
function validateBackupRelations(
  data: z.infer<typeof backupDataSchema>,
  currentUserIds: Set<number>
) {
  const unique = (values: (number | string)[], label: string) => {
    if (new Set(values).size !== values.length)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Backup contains duplicate ${label}.`,
      });
  };
  const set = (values: number[]) => new Set(values);
  const branchIds = set(data.branches.map(x => x.id)),
    deviceIds = set(data.inventoryDevices.map(x => x.id)),
    deviceImeis = new Map(data.inventoryDevices.map(x => [x.id, x.imei]));
  const customerIds = set(data.customers.map(x => x.id)),
    saleIds = set(data.sales.map(x => x.id)),
    saleItemIds = set(data.saleItems.map(x => x.id));
  for (const [arr, name] of [
    [data.branches, "branch IDs"],
    [data.branchUsers, "branch-user IDs"],
    [data.inventoryDevices, "device IDs"],
    [data.customers, "customer IDs"],
    [data.sales, "sale IDs"],
    [data.saleItems, "sale-item IDs"],
    [data.payments, "payment IDs"],
    [data.purchases, "purchase IDs"],
    [data.returns, "return IDs"],
    [data.auditEvents, "audit-event IDs"],
    [data.syncConflicts, "conflict IDs"],
  ] as const)
    unique(
      arr.map(x => x.id),
      name
    );
  unique(
    [
      ...data.sales.map(x => x.transactionId),
      ...data.purchases.map(x => x.transactionId),
    ],
    "transaction IDs"
  );
  unique(
    data.inventoryDevices.map(x => x.imei),
    "IMEIs"
  );
  unique(
    data.saleItems.map(x => `${x.saleId}:${x.imei}`),
    "sale-item sale/IMEI pairs"
  );
  unique(
    data.purchases.map(x => x.imei),
    "purchase IMEIs"
  );
  unique(
    data.returns.map(x => x.saleItemId),
    "return sale items"
  );
  const checkBranch = (id: number) => {
    if (!branchIds.has(id))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Backup contains a reference to a missing branch.",
      });
  };
  for (const x of data.branchUsers) {
    checkBranch(x.branchId);
    if (!currentUserIds.has(x.userId))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A branch assignment refers to a user that does not exist.",
      });
  }
  for (const x of data.inventoryDevices) checkBranch(x.branchId);
  for (const x of data.sales) {
    checkBranch(x.branchId);
    if (x.customerId !== null && !customerIds.has(x.customerId))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A sale refers to a missing customer.",
      });
    if (!currentUserIds.has(x.createdBy))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A sale refers to a missing creator user.",
      });
  }
  for (const x of data.saleItems)
    if (!saleIds.has(x.saleId) || deviceImeis.get(x.deviceId) !== x.imei)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "A sale item refers to a missing sale or mismatched device/IMEI.",
      });
  for (const x of data.payments)
    if (!saleIds.has(x.saleId))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A payment refers to a missing sale.",
      });
  for (const x of data.purchases) {
    checkBranch(x.branchId);
    if (x.supplierId !== null && !customerIds.has(x.supplierId))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A purchase refers to a missing supplier.",
      });
    if (deviceImeis.get(x.deviceId) !== x.imei)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A purchase refers to a missing device or mismatched IMEI.",
      });
    if (!currentUserIds.has(x.createdBy))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A purchase refers to a missing creator user.",
      });
  }
  for (const x of data.returns)
    if (
      !saleIds.has(x.saleId) ||
      !saleItemIds.has(x.saleItemId) ||
      deviceImeis.get(x.deviceId) !== x.imei ||
      data.sales.find(s => s.id === x.saleId)?.branchId !== x.branchId ||
      data.saleItems.find(i => i.id === x.saleItemId)?.saleId !== x.saleId ||
      data.saleItems.find(i => i.id === x.saleItemId)?.imei !== x.imei ||
      !currentUserIds.has(x.createdBy)
    )
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "A return contains an invalid sale, item, device, branch, or user reference.",
      });
  for (const x of data.syncConflicts) {
    checkBranch(x.branchId);
    if (x.reviewedBy !== null && !currentUserIds.has(x.reviewedBy))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A conflict refers to a missing reviewing user.",
      });
  }
  for (const x of data.auditEvents) {
    if (
      !(
        x.entityType === "backup" &&
        x.action === "restored" &&
        x.branchId === 0
      )
    )
      checkBranch(x.branchId);
    if (!currentUserIds.has(x.actorId))
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "An audit event refers to a missing actor user.",
      });
  }
}
async function permittedBranches(userId: number, role: string) {
  const db = await dbOrFail();
  if (role === "admin")
    return (
      await db
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.active, 1))
    ).map(x => x.id);
  return (
    await db
      .select({ id: branchUsers.branchId })
      .from(branchUsers)
      .where(and(eq(branchUsers.userId, userId), eq(branchUsers.active, 1)))
  ).map(x => x.id);
}
async function requireBranch(userId: number, role: string, branchId: number) {
  if (!(await permittedBranches(userId, role)).includes(branchId))
    throw new TRPCError({ code: "FORBIDDEN", message: "Branch access denied" });
}
const branchInput = z.object({ branchId: id });

export const appRouter = router({
  stockAdditions: stockAdditionsRouter,
  reports: reportsRouter,
  movements: operationsRouter,
  cashDesk: cashDeskRouter,
  assistant: assistantRouter,
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      if (ctx.localAuth) {
        assertSafeMutation(ctx.req);
        const local = await readLocalSession(ctx.req);
        if (local) assertExpectedPrincipal(ctx.req, local.user.id);
        await logoutSession(local);
      }
      clearSessionCookie(ctx.res);
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  branches: router({
    create: adminProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(120),
          code: z.string().trim().min(1).max(32),
          city: z.string().trim().max(100).optional(),
        })
      )
      .mutation(async ({ input }) => {
        const db = await dbOrFail();
        return db.transaction(async tx => {
          const live = await tx
            .select({ id: branches.id })
            .from(branches)
            .where(eq(branches.active, 1));
          if (live.length >= 3)
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Maximum of three active branches",
            });
          const [r] = await tx.insert(branches).values(input).$returningId();
          return { branchId: r.id };
        });
      }),
    list: protectedProcedure.query(async ({ ctx }) => {
      const db = await dbOrFail();
      const ids = await permittedBranches(ctx.user.id, ctx.user.role);
      if (!ids.length) return [];
      return db.select().from(branches).where(inArray(branches.id, ids));
    }),
  }),
  inventory: router({
    list: protectedProcedure
      .input(
        z
          .object({
            branchId: id.optional(),
            status: z
              .enum(["available", "sold", "reserved", "returned"])
              .optional(),
            limit: z.number().int().min(1).max(200).default(100),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const ids = await permittedBranches(ctx.user.id, ctx.user.role);
        const chosen = input?.branchId ? [input.branchId] : ids;
        if (chosen.some(x => !ids.includes(x)))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Branch access denied",
          });
        if (!chosen.length) return [];
        const filters = [inArray(inventoryDevices.branchId, chosen)];
        if (input?.status)
          filters.push(eq(inventoryDevices.status, input.status));
        return db
          .select()
          .from(inventoryDevices)
          .where(and(...filters))
          .limit(input?.limit ?? 100);
      }),
    search: protectedProcedure
      .input(
        z.object({
          query: z.string().trim().min(1).max(160),
          branchId: id.optional(),
          limit: z.number().int().min(1).max(30).default(8),
        })
      )
      .query(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const permitted = await permittedBranches(ctx.user.id, ctx.user.role);
        const scope = input.branchId ? [input.branchId] : permitted;
        if (scope.some(branchId => !permitted.includes(branchId)))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Branch access denied",
          });
        if (!scope.length) return [];
        const terms = inventorySearchTerms(input.query);
        if (!terms.length) return [];
        const matches = isLastFourImeiSearch(terms)
          ? [like(inventoryDevices.imei, `%${escapeLikeTerm(terms[0]!)}`)]
          : terms.map(term =>
              or(
                like(inventoryDevices.imei, `%${escapeLikeTerm(term)}%`),
                like(inventoryDevices.company, `%${escapeLikeTerm(term)}%`),
                like(inventoryDevices.model, `%${escapeLikeTerm(term)}%`),
                like(inventoryDevices.color, `%${escapeLikeTerm(term)}%`),
                like(inventoryDevices.capacity, `%${escapeLikeTerm(term)}%`)
              )
            );
        return db
          .select()
          .from(inventoryDevices)
          .where(
            and(
              inArray(inventoryDevices.branchId, scope),
              eq(inventoryDevices.status, "available"),
              ...matches
            )
          )
          .limit(input.limit);
      }),
  }),
  users: router({
    list: adminProcedure.query(async () => {
      const db = await dbOrFail();
      return db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
          lastSignedIn: users.lastSignedIn,
        })
        .from(users)
        .orderBy(desc(users.lastSignedIn));
    }),
  }),
  branchUsers: router({
    list: adminProcedure
      .input(z.object({ branchId: id.optional() }))
      .query(async ({ input }) => {
        const db = await dbOrFail();
        const rows = await db
          .select({
            userId: users.id,
            name: users.name,
            email: users.email,
            branchId: branchUsers.branchId,
            branchName: branches.name,
            role: branchUsers.role,
            active: branchUsers.active,
          })
          .from(branchUsers)
          .innerJoin(users, eq(branchUsers.userId, users.id))
          .innerJoin(branches, eq(branchUsers.branchId, branches.id));
        return input.branchId
          ? rows.filter(r => r.branchId === input.branchId)
          : rows;
      }),
    assign: adminProcedure
      .input(
        z.object({
          userId: id,
          branchId: id,
          role: z.enum(["manager", "employee"]),
          active: z.boolean(),
        })
      )
      .mutation(async () => {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "تعيين الحسابات يتم من شاشة الموافقة الجديدة لضمان حالة الحساب وصلاحيات المالك والمدير.",
        });
      }),
  }),
  customers: router({
    create: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(160),
          phone: z.string().trim().max(32).optional(),
          identityNumber: z.string().trim().min(1).max(64).optional(),
          kind: z.enum(["customer", "supplier"]).default("customer"),
        })
      )
      .mutation(async ({ input }) => {
        const db = await dbOrFail();
        const [r] = await db
          .insert(customers)
          .values({
            ...input,
            identityNumber: input.identityNumber
              ? encryptIdentityNumber(input.identityNumber)
              : undefined,
          })
          .$returningId();
        return { customerId: r.id };
      }),
    list: protectedProcedure
      .input(
        z
          .object({
            limit: z.number().int().min(1).max(200).default(100),
            offset: z.number().int().min(0).max(100000).default(0),
          })
          .optional()
      )
      .query(async ({ input }) => {
        const db = await dbOrFail();
        return db
          .select({
            id: customers.id,
            name: customers.name,
            phone: customers.phone,
            kind: customers.kind,
          })
          .from(customers)
          .orderBy(desc(customers.id))
          .limit(input?.limit ?? 100)
          .offset(input?.offset ?? 0);
      }),
  }),
  sales: router({
    list: protectedProcedure
      .input(
        z
          .object({
            branchId: id.optional(),
            limit: z.number().int().min(1).max(200).default(100),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const ids = await permittedBranches(ctx.user.id, ctx.user.role);
        const chosen = input?.branchId ? [input.branchId] : ids;
        if (chosen.some(x => !ids.includes(x)))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Branch access denied",
          });
        if (!chosen.length) return [];
        return db
          .select()
          .from(sales)
          .where(inArray(sales.branchId, chosen))
          .orderBy(desc(sales.soldAt))
          .limit(input?.limit ?? 100);
      }),
    create: protectedProcedure
      .input(
        z.object({
          transactionId: z.string().min(8).max(80),
          branchId: id,
          customerId: id.optional(),
          totalHalala: positiveMoney,
          subtotalHalala: positiveMoney.optional(),
          belowCostReason: z.string().trim().max(500).optional(),
          tradeIn: z
            .object({
              personName: z.string().trim().min(1).max(160),
              identityNumber: z.string().trim().min(1).max(64),
              imei,
              company: z.string().trim().min(1).max(100),
              model: z.string().trim().min(1).max(120),
              color: z.string().trim().min(1).max(60),
              capacity: z.string().trim().min(1).max(40),
              condition: z.enum(["new", "used"]),
              costHalala: positiveMoney,
              purchasedAt: z.coerce.date(),
            })
            .optional(),
          status: z.enum(["completed", "pending_sync"]).default("completed"),
          items: z
            .array(z.object({ imei, unitPriceHalala: positiveMoney }))
            .min(1)
            .max(30),
          payments: z
            .array(
              z.object({
                amountHalala: positiveMoney,
                method: z.enum([
                  "cash",
                  "card",
                  "bank_transfer",
                  "mada_model",
                  "tabby_model",
                  "tamara_model",
                  "emkan_model",
                  "other",
                ]),
              })
            )
            .min(1),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireBranch(ctx.user.id, ctx.user.role, input.branchId);
        const db = await dbOrFail();
        let itemsSubtotal: number;
        let paymentTotal: number;
        try {
          itemsSubtotal = sumMySqlInt(
            input.items.map(item => item.unitPriceHalala)
          );
          paymentTotal = sumMySqlInt(
            input.payments.map(payment => payment.amountHalala)
          );
        } catch {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Sale subtotal and payment totals must fit a MySQL signed integer.",
          });
        }
        const subtotal = input.subtotalHalala ?? itemsSubtotal;
        if (subtotal > MYSQL_INT_MAX || itemsSubtotal !== subtotal)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Sale item prices must equal subtotal exactly.",
          });
        if (input.totalHalala !== subtotal - (input.tradeIn?.costHalala ?? 0))
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Sale total must equal subtotal less trade-in cost exactly.",
          });
        if (input.tradeIn && input.totalHalala <= 0)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Sale total must remain positive when a trade-in is included.",
          });
        if (input.tradeIn && input.transactionId.length + 8 > 80)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Transaction ID is too long for the trade-in purchase suffix.",
          });
        if (paymentTotal !== input.totalHalala)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Payment total must equal sale total in halala",
          });
        if (new Set(input.items.map(x => x.imei)).size !== input.items.length)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Duplicate IMEI in sale",
          });
        if (
          input.tradeIn &&
          input.items.some(i => i.imei === input.tradeIn!.imei)
        )
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Trade-in IMEI cannot also be sold in this transaction.",
          });
        const requestHash = hashOperationInput("sale", input);
        try {
          return await db.transaction(async tx => {
            const [existing] = await tx
              .select({
                id: sales.id,
                transactionId: sales.transactionId,
                branchId: sales.branchId,
                createdBy: sales.createdBy,
              })
              .from(sales)
              .where(eq(sales.transactionId, input.transactionId))
              .limit(1);
            const [receipt] = await tx
              .select()
              .from(operationReceipts)
              .where(
                and(
                  eq(operationReceipts.kind, "sale"),
                  eq(operationReceipts.transactionId, input.transactionId)
                )
              )
              .limit(1);
            if (existing)
              await requireBranch(
                ctx.user.id,
                ctx.user.role,
                existing.branchId
              );
            if (existing || receipt)
              return {
                saleId: verifyOperationReplay({
                  kind: "sale",
                  transactionId: input.transactionId,
                  requestHash,
                  actorId: ctx.user.id,
                  branchId: input.branchId,
                  existing,
                  receipt,
                }),
                transactionId: input.transactionId,
                duplicate: true,
              };
            // Replay is verified before checking inventory, which may now be sold.
            const devices = await tx
              .select()
              .from(inventoryDevices)
              .where(
                inArray(
                  inventoryDevices.imei,
                  input.items.map(x => x.imei)
                )
              )
              .for("update");
            if (
              devices.length !== input.items.length ||
              devices.some(
                d => d.status !== "available" || d.branchId !== input.branchId
              )
            )
              throw new TRPCError({
                code: "CONFLICT",
                message:
                  "One or more IMEIs are missing, unavailable, or belong to another branch",
              });
            const belowCost = devices.filter(
              d =>
                input.items.find(i => i.imei === d.imei)!.unitPriceHalala <
                d.costHalala
            );
            if (belowCost.length) {
              if (ctx.user.role !== "admin") {
                const member = await tx
                  .select()
                  .from(branchUsers)
                  .where(
                    and(
                      eq(branchUsers.userId, ctx.user.id),
                      eq(branchUsers.branchId, input.branchId),
                      eq(branchUsers.active, 1),
                      eq(branchUsers.role, "manager")
                    )
                  )
                  .limit(1);
                if (!member.length)
                  throw new TRPCError({
                    code: "FORBIDDEN",
                    message:
                      "Only an authorized branch manager or admin may sell below cost",
                  });
              }
              if (!input.belowCostReason?.trim())
                throw new TRPCError({
                  code: "BAD_REQUEST",
                  message: "A reason is required for any sale below cost.",
                });
            }
            const [sale] = await tx
              .insert(sales)
              .values({
                transactionId: input.transactionId,
                branchId: input.branchId,
                customerId: input.customerId,
                totalHalala: input.totalHalala,
                status: input.status,
                createdBy: ctx.user.id,
              })
              .$returningId();
            for (const device of devices) {
              const item = input.items.find(
                candidate => candidate.imei === device.imei
              )!;
              await tx.insert(saleItems).values({
                saleId: sale.id,
                deviceId: device.id,
                imei: device.imei,
                unitPriceHalala: item.unitPriceHalala,
                costHalala: device.costHalala,
              });
              await tx
                .update(inventoryDevices)
                .set({ status: "sold" })
                .where(
                  and(
                    eq(inventoryDevices.id, device.id),
                    eq(inventoryDevices.status, "available")
                  )
                );
            }
            for (const payment of input.payments) {
              const externallyUnverified = [
                "card",
                "mada_model",
                "tabby_model",
                "tamara_model",
                "emkan_model",
              ].includes(payment.method);
              const explicitlyManual = ["cash", "bank_transfer"].includes(
                payment.method
              );
              await tx.insert(payments).values({
                saleId: sale.id,
                amountHalala: payment.amountHalala,
                method: payment.method,
                status:
                  input.status === "pending_sync" ||
                  externallyUnverified ||
                  !explicitlyManual
                    ? "pending"
                    : "completed",
              });
            }
            await tx.insert(auditEvents).values({
              branchId: input.branchId,
              entityType: "sale",
              entityId: sale.id,
              action: "created",
              actorId: ctx.user.id,
              details: JSON.stringify({
                transactionId: input.transactionId,
                ...(belowCost.length
                  ? { belowCostReason: input.belowCostReason }
                  : {}),
                ...(input.tradeIn
                  ? { tradeInTransactionId: `${input.transactionId}.tradein` }
                  : {}),
              }),
            });
            if (input.tradeIn) {
              const tradeIn = input.tradeIn;
              const purchaseTransactionId = `${input.transactionId}.tradein`;
              const [device] = await tx
                .insert(inventoryDevices)
                .values({
                  imei: tradeIn.imei,
                  company: tradeIn.company,
                  model: tradeIn.model,
                  color: tradeIn.color,
                  capacity: tradeIn.capacity,
                  condition: tradeIn.condition,
                  costHalala: tradeIn.costHalala,
                  priceHalala: tradeIn.costHalala,
                  branchId: input.branchId,
                  status: "available",
                })
                .$returningId();
              const [purchase] = await tx
                .insert(purchases)
                .values({
                  transactionId: purchaseTransactionId,
                  branchId: input.branchId,
                  personName: tradeIn.personName,
                  identityNumber: encryptIdentityNumber(tradeIn.identityNumber),
                  deviceId: device.id,
                  imei: tradeIn.imei,
                  costHalala: tradeIn.costHalala,
                  paymentMethod: "other",
                  status: input.status,
                  purchasedAt: tradeIn.purchasedAt,
                  createdBy: ctx.user.id,
                })
                .$returningId();
              await tx.insert(auditEvents).values({
                branchId: input.branchId,
                entityType: "purchase",
                entityId: purchase.id,
                action: "created",
                actorId: ctx.user.id,
                details: JSON.stringify({
                  transactionId: purchaseTransactionId,
                  relatedSaleTransactionId: input.transactionId,
                  tradeIn: true,
                }),
              });
            }
            await tx.insert(operationReceipts).values({
              kind: "sale",
              transactionId: input.transactionId,
              requestHash,
              actorId: ctx.user.id,
              branchId: input.branchId,
              resultId: sale.id,
            });
            return {
              saleId: sale.id,
              transactionId: input.transactionId,
              duplicate: false,
            };
          });
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "تعذر اعتماد البيع أو استُخدم معرّفه في عملية متزامنة. احتفظ بالعملية المحلية وأعد المحاولة بنفس المعرّف، أو اطلب من المدير مراجعة توفر IMEI والمعاملة الأصلية.",
          });
        }
      }),
  }),
  purchases: router({
    list: protectedProcedure
      .input(
        z
          .object({
            branchId: id.optional(),
            limit: z.number().int().min(1).max(200).default(100),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const ids = await permittedBranches(ctx.user.id, ctx.user.role);
        const chosen = input?.branchId ? [input.branchId] : ids;
        if (chosen.some(x => !ids.includes(x)))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Branch access denied",
          });
        if (!chosen.length) return [];
        return db
          .select({
            id: purchases.id,
            transactionId: purchases.transactionId,
            branchId: purchases.branchId,
            supplierId: purchases.supplierId,
            personName: purchases.personName,
            deviceId: purchases.deviceId,
            imei: purchases.imei,
            costHalala: purchases.costHalala,
            paymentMethod: purchases.paymentMethod,
            status: purchases.status,
            purchasedAt: purchases.purchasedAt,
            createdBy: purchases.createdBy,
          })
          .from(purchases)
          .where(inArray(purchases.branchId, chosen))
          .orderBy(desc(purchases.purchasedAt))
          .limit(input?.limit ?? 100);
      }),
    create: protectedProcedure
      .input(
        z.object({
          transactionId: z.string().min(8).max(80),
          branchId: id,
          supplierId: id.optional(),
          personName: z.string().trim().min(1).max(160),
          identityNumber: z.string().trim().min(1).max(64),
          purchasedAt: z.coerce.date(),
          imei,
          company: z.string().trim().min(1).max(100),
          model: z.string().trim().min(1).max(120),
          color: z.string().trim().min(1).max(60),
          capacity: z.string().trim().min(1).max(40),
          condition: z.enum(["new", "used"]),
          costHalala: positiveMoney,
          paymentMethod: z.enum(["cash", "card", "bank_transfer", "other"]),
          status: z.enum(["completed", "pending_sync"]).default("completed"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        await requireBranch(ctx.user.id, ctx.user.role, input.branchId);
        const db = await dbOrFail();
        const requestHash = hashOperationInput("purchase", input);
        try {
          return await db.transaction(async tx => {
            const [existing] = await tx
              .select({
                id: purchases.id,
                transactionId: purchases.transactionId,
                branchId: purchases.branchId,
                createdBy: purchases.createdBy,
              })
              .from(purchases)
              .where(eq(purchases.transactionId, input.transactionId))
              .limit(1);
            const [receipt] = await tx
              .select()
              .from(operationReceipts)
              .where(
                and(
                  eq(operationReceipts.kind, "purchase"),
                  eq(operationReceipts.transactionId, input.transactionId)
                )
              )
              .limit(1);
            if (existing)
              await requireBranch(
                ctx.user.id,
                ctx.user.role,
                existing.branchId
              );
            if (existing || receipt)
              return {
                purchaseId: verifyOperationReplay({
                  kind: "purchase",
                  transactionId: input.transactionId,
                  requestHash,
                  actorId: ctx.user.id,
                  branchId: input.branchId,
                  existing,
                  receipt,
                }),
                transactionId: input.transactionId,
                duplicate: true,
              };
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
                priceHalala: input.costHalala,
                branchId: input.branchId,
                status: "available",
              })
              .$returningId();
            const [purchase] = await tx
              .insert(purchases)
              .values({
                transactionId: input.transactionId,
                branchId: input.branchId,
                supplierId: input.supplierId,
                personName: input.personName,
                identityNumber: encryptIdentityNumber(input.identityNumber),
                deviceId: device.id,
                imei: input.imei,
                costHalala: input.costHalala,
                paymentMethod: input.paymentMethod,
                status: input.status,
                purchasedAt: input.purchasedAt,
                createdBy: ctx.user.id,
              })
              .$returningId();
            await tx.insert(auditEvents).values({
              branchId: input.branchId,
              entityType: "purchase",
              entityId: purchase.id,
              action: "created",
              actorId: ctx.user.id,
            });
            await tx.insert(operationReceipts).values({
              kind: "purchase",
              transactionId: input.transactionId,
              requestHash,
              actorId: ctx.user.id,
              branchId: input.branchId,
              resultId: purchase.id,
            });
            return {
              purchaseId: purchase.id,
              transactionId: input.transactionId,
              duplicate: false,
            };
          });
        } catch (e) {
          if (e instanceof TRPCError) throw e;
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "تعذر اعتماد الشراء أو استُخدم معرّفه في عملية متزامنة. احتفظ بالعملية المحلية وأعد المحاولة بنفس المعرّف، أو اطلب من المدير مراجعة المعاملة الأصلية وتفرّد IMEI.",
          });
        }
      }),
  }),
  dashboard: router({
    summary: protectedProcedure
      .input(
        z.object({
          branchId: id,
          start: z.coerce.date().optional(),
          end: z.coerce.date().optional(),
          // Backward-compatible aliases for the existing dashboard caller.
          startDate: z.coerce.date().optional(),
          endDate: z.coerce.date().optional(),
        })
      )
      .query(async ({ ctx, input }) => {
        await assertManagerBranch(await dbOrFail(), ctx.user, input.branchId);
        let range;
        try {
          range = resolveDashboardDateRange(
            input.start ?? input.startDate,
            input.end ?? input.endDate
          );
        } catch {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Dashboard reports support a bounded date range of up to 30 days.",
          });
        }
        return getDashboardSummary(await dbOrFail(), input.branchId, range);
      }),
  }),
  inventoryAdmin: router({
    updatePrice: adminProcedure
      .input(
        z.object({
          deviceId: id,
          priceHalala: money,
          reason: z.string().trim().min(1).max(500),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const [d] = await db
          .select()
          .from(inventoryDevices)
          .where(eq(inventoryDevices.id, input.deviceId))
          .limit(1);
        if (!d) throw new TRPCError({ code: "NOT_FOUND" });
        await requireBranch(ctx.user.id, ctx.user.role, d.branchId);
        await db.transaction(async tx => {
          await tx
            .update(inventoryDevices)
            .set({ priceHalala: input.priceHalala })
            .where(eq(inventoryDevices.id, d.id));
          await tx.insert(auditEvents).values({
            branchId: d.branchId,
            entityType: "inventory",
            entityId: d.id,
            action: "price_updated",
            actorId: ctx.user.id,
            details: JSON.stringify({
              before: d.priceHalala,
              after: input.priceHalala,
              reason: input.reason,
            }),
          });
        });
        return { success: true };
      }),
  }),
  salesReturns: router({
    list: protectedProcedure
      .input(
        z
          .object({
            branchId: id.optional(),
            limit: z.number().int().min(1).max(200).default(100),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const ids = await permittedBranches(ctx.user.id, ctx.user.role);
        const scope = input?.branchId ? [input.branchId] : ids;
        if (scope.some(x => !ids.includes(x)))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Branch access denied",
          });
        if (!scope.length) return [];
        return db
          .select({
            id: returns.id,
            saleId: returns.saleId,
            transactionId: sales.transactionId,
            imei: returns.imei,
            disposition: returns.disposition,
            createdAt: returns.createdAt,
            branchId: returns.branchId,
          })
          .from(returns)
          .innerJoin(sales, eq(returns.saleId, sales.id))
          .where(inArray(returns.branchId, scope))
          .orderBy(desc(returns.createdAt))
          .limit(input?.limit ?? 100);
      }),
    return: protectedProcedure
      .input(
        z.object({
          saleId: id,
          imei,
          reason: z.string().trim().min(1).max(1000),
          disposition: z.enum(["restock", "repair", "damaged"]),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const [sale] = await db
          .select()
          .from(sales)
          .where(eq(sales.id, input.saleId))
          .limit(1);
        if (!sale) throw new TRPCError({ code: "NOT_FOUND" });
        await requireBranch(ctx.user.id, ctx.user.role, sale.branchId);
        if (ctx.user.role !== "admin") {
          const [mgr] = await db
            .select()
            .from(branchUsers)
            .where(
              and(
                eq(branchUsers.userId, ctx.user.id),
                eq(branchUsers.branchId, sale.branchId),
                eq(branchUsers.active, 1),
                eq(branchUsers.role, "manager")
              )
            )
            .limit(1);
          if (!mgr) throw new TRPCError({ code: "FORBIDDEN" });
        }
        return db.transaction(async tx => {
          const [tradeInPurchase] = await tx
            .select({ id: purchases.id })
            .from(purchases)
            .where(eq(purchases.transactionId, `${sale.transactionId}.tradein`))
            .limit(1);
          if (tradeInPurchase)
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message:
                "إرجاع فاتورة تتضمن استبدالاً يحتاج تسوية مستقلة للنقد والائتمان؛ هذه التسوية غير متاحة حالياً.",
            });
          const [item] = await tx
            .select()
            .from(saleItems)
            .where(
              and(eq(saleItems.saleId, sale.id), eq(saleItems.imei, input.imei))
            )
            .limit(1);
          if (!item)
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "IMEI was not part of this sale",
            });
          const [device] = await tx
            .select()
            .from(inventoryDevices)
            .where(eq(inventoryDevices.id, item.deviceId))
            .limit(1)
            .for("update");
          if (!device || device.status !== "sold")
            throw new TRPCError({
              code: "CONFLICT",
              message: "Item is not currently sold",
            });
          const [latestSaleItem] = await tx
            .select({ id: saleItems.id })
            .from(saleItems)
            .where(eq(saleItems.deviceId, device.id))
            .orderBy(desc(saleItems.id))
            .limit(1);
          if (!latestSaleItem || latestSaleItem.id !== item.id)
            throw new TRPCError({
              code: "CONFLICT",
              message:
                "لا يمكن إرجاع بند من عملية بيع سابقة بعد إعادة بيع الجهاز.",
            });
          const [prior] = await tx
            .select({ id: returns.id })
            .from(returns)
            .where(eq(returns.saleItemId, item.id))
            .limit(1);
          if (prior)
            throw new TRPCError({
              code: "CONFLICT",
              message: "IMEI already returned",
            });
          const [r] = await tx
            .insert(returns)
            .values({
              saleId: sale.id,
              saleItemId: item.id,
              deviceId: device.id,
              imei: input.imei,
              branchId: sale.branchId,
              reason: input.reason,
              disposition: input.disposition,
              createdBy: ctx.user.id,
            })
            .$returningId();
          await tx
            .update(inventoryDevices)
            .set({
              status:
                input.disposition === "restock" ? "available" : "returned",
            })
            .where(eq(inventoryDevices.id, device.id));
          const remaining = await tx
            .select({ id: saleItems.id })
            .from(saleItems)
            .leftJoin(returns, eq(returns.saleItemId, saleItems.id))
            .where(and(eq(saleItems.saleId, sale.id), isNull(returns.id)));
          if (remaining.length === 0)
            await tx
              .update(sales)
              .set({ status: "returned" })
              .where(eq(sales.id, sale.id));
          await tx.insert(auditEvents).values({
            branchId: sale.branchId,
            entityType: "return",
            entityId: r.id,
            action: "created",
            actorId: ctx.user.id,
            details: JSON.stringify({
              saleId: sale.id,
              imei: input.imei,
              disposition: input.disposition,
              reason: input.reason,
            }),
          });
          return { returnId: r.id };
        });
      }),
  }),
  backup: router({
    export: ownerProcedure.query(async () => {
      const db = await dbOrFail();
      return db.transaction(
        async tx => {
          const [bs, bu, dev, cu, sa, si, pa, pu, ret, au, sc] =
            await Promise.all([
              tx.select().from(branches),
              tx.select().from(branchUsers),
              tx.select().from(inventoryDevices),
              tx.select().from(customers),
              tx.select().from(sales),
              tx.select().from(saleItems),
              tx.select().from(payments),
              tx.select().from(purchases),
              tx.select().from(returns),
              tx.select().from(auditEvents),
              tx.select().from(syncConflicts),
            ]);
          return {
            version: 3 as const,
            exportedAt: new Date().toISOString(),
            data: {
              branches: bs,
              branchUsers: bu,
              inventoryDevices: dev,
              customers: cu,
              sales: sa,
              saleItems: si,
              payments: pa,
              purchases: pu,
              returns: ret,
              auditEvents: au,
              syncConflicts: sc,
              ...(await exportOperationsBackup(tx)),
              ...(await exportStockBackup(tx)),
            },
          };
        },
        { isolationLevel: "repeatable read" }
      );
    }),
    restore: ownerProcedure
      .input(
        z
          .object({
            backup: backupRestoreSchema,
            confirmPhrase: z.literal("استعادة نسخة النظام"),
          })
          .strict()
      )
      .mutation(async ({ ctx, input }) => {
        const b = input.backup;
        const d = b.data;
        const total = Object.values(d).reduce((n, a) => n + a.length, 0);
        if (total > 50_000)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Backup exceeds the 50,000-record restore limit.",
          });
        for (const row of [...d.customers, ...d.purchases])
          if (
            row.identityNumber != null &&
            !row.identityNumber.startsWith("enc:v1:")
          )
            throw new TRPCError({
              code: "BAD_REQUEST",
              message:
                "Identity number is not encrypted (expected enc:v1: ciphertext); plaintext legacy identity values cannot be restored.",
            });
        const db = await dbOrFail();
        const existingUsers = await db.select({ id: users.id }).from(users);
        const userIds = new Set(existingUsers.map(u => u.id));
        validateBackupRelations(d, userIds);
        if (b.version === 2 || b.version === 3)
          validateOperationsBackupRelations(b.data, b.data, userIds);
        if (b.version === 3) validateStockBackupRelations(b.data, b.data, userIds);
        try {
          await db.transaction(
            async tx => {
              if (b.version === 1 && (await hasOperationsData(tx))) {
                throw new TRPCError({
                  code: "PRECONDITION_FAILED",
                  message:
                    "هذه النسخة القديمة لا تتضمن حركات الأجهزة والصندوق الموجودة. استخدم نسخة كاملة من الإصدار الثاني؛ لم تتغير البيانات.",
                });
              }
              if (b.version !== 3 && await hasStockData(tx)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "هذه النسخة لا تشمل إضافات المخزون الموجودة؛ استخدم نسخة كاملة من الإصدار الثالث. لم تتغير البيانات." });
              await deleteStockForRestore(tx);
              await deleteOperationsForRestore(tx);
              await tx.delete(returns);
              await tx.delete(payments);
              await tx.delete(saleItems);
              await tx.delete(sales);
              await tx.delete(purchases);
              await tx.delete(inventoryDevices);
              await tx.delete(customers);
              await tx.delete(branchUsers);
              await tx.delete(syncConflicts);
              await tx.delete(auditEvents);
              await tx.delete(branches);
              if (d.branches.length)
                await tx.insert(branches).values(d.branches);
              if (d.branchUsers.length)
                await tx.insert(branchUsers).values(d.branchUsers);
              if (d.inventoryDevices.length)
                await tx.insert(inventoryDevices).values(d.inventoryDevices);
              if (d.customers.length)
                await tx.insert(customers).values(d.customers);
              if (d.sales.length) await tx.insert(sales).values(d.sales);
              if (d.saleItems.length)
                await tx.insert(saleItems).values(d.saleItems);
              if (d.payments.length)
                await tx.insert(payments).values(d.payments);
              if (d.purchases.length)
                await tx.insert(purchases).values(d.purchases);
              if (d.returns.length) await tx.insert(returns).values(d.returns);
              if (d.syncConflicts.length)
                await tx.insert(syncConflicts).values(d.syncConflicts);
              if (d.auditEvents.length)
                await tx.insert(auditEvents).values(d.auditEvents);
              if (b.version === 2 || b.version === 3)
                await restoreOperationsAfterLegacy(tx, b.data);
              if (b.version === 3) await restoreStockAfterLegacy(tx, b.data);
              const counts = Object.fromEntries(
                Object.entries(d).map(([key, rows]) => [key, rows.length])
              );
              await tx.insert(auditEvents).values({
                branchId: d.branches[0]?.id ?? 0,
                entityType: "backup",
                entityId: 0,
                action: "restored",
                actorId: ctx.user.id,
                details: JSON.stringify({ counts, version: b.version }),
              });
            },
            { isolationLevel: "repeatable read" }
          );
        } catch (e) {
          if (e instanceof TRPCError) throw e;
          throw new TRPCError({
            code: "CONFLICT",
            message: "Backup restore failed; no changes were committed.",
          });
        }
        return {
          counts: Object.fromEntries(
            Object.entries(d).map(([key, rows]) => [key, rows.length])
          ),
        };
      }),
  }),
  syncConflicts: router({
    report: protectedProcedure
      .input(
        z
          .object({
            transactionId: z.string().min(8).max(80),
            branchId: id,
            kind: z.enum(["sale", "purchase", "stockAddition"]),
            operationId: z.string().uuid(),
            code: z.string().regex(/^[A-Z_]{1,32}$/),
          })
          .strict()
      )
      .mutation(async ({ ctx, input }) => {
        await requireBranch(ctx.user.id, ctx.user.role, input.branchId);
        const db = await dbOrFail();
        const safe = JSON.stringify({
          kind: input.kind,
          operationId: input.operationId,
          errorCode: input.code,
        });
        const rows = await db
          .select({ id: syncConflicts.id, payload: syncConflicts.payload })
          .from(syncConflicts)
          .where(
            and(
              eq(syncConflicts.transactionId, input.transactionId),
              eq(syncConflicts.branchId, input.branchId),
              eq(syncConflicts.status, "open")
            )
          );
        if (
          rows.some(r => {
            try {
              return JSON.parse(r.payload).operationId === input.operationId;
            } catch {
              return false;
            }
          })
        )
          return { success: true, duplicate: true };
        await db.transaction(async tx => {
          const [r] = await tx
            .insert(syncConflicts)
            .values({
              transactionId: input.transactionId,
              branchId: input.branchId,
              payload: safe,
              status: "open",
            })
            .$returningId();
          await tx.insert(auditEvents).values({
            branchId: input.branchId,
            entityType: "syncConflict",
            entityId: r.id,
            action: "reported",
            actorId: ctx.user.id,
            details: JSON.stringify({
              kind: input.kind,
              operationId: input.operationId,
              errorCode: input.code,
            }),
          });
        });
        return { success: true };
      }),
    list: protectedProcedure
      .input(z.object({ branchId: id.optional() }))
      .query(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const ids = await permittedBranches(ctx.user.id, ctx.user.role);
        const scope = input.branchId ? [input.branchId] : ids;
        if (scope.some(x => !ids.includes(x)))
          throw new TRPCError({ code: "FORBIDDEN" });
        if (!scope.length) return [];
        const rows = await db
          .select()
          .from(syncConflicts)
          .where(inArray(syncConflicts.branchId, scope))
          .orderBy(desc(syncConflicts.createdAt));
        return rows.map(({ payload, ...r }) => {
          let safe = {
            kind: "unknown",
            operationId: "",
            errorCode: "CONFLICT",
          };
          try {
            const p = JSON.parse(payload);
            safe = {
              kind: p.kind,
              operationId: p.operationId,
              errorCode: p.errorCode,
            };
          } catch {}
          return { ...r, ...safe };
        });
      }),
    resolve: protectedProcedure
      .input(
        z.object({
          conflictId: id,
          decision: z.enum(["resolved", "rejected"]),
          note: z.string().max(500).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const db = await dbOrFail();
        const [c] = await db
          .select()
          .from(syncConflicts)
          .where(eq(syncConflicts.id, input.conflictId))
          .limit(1);
        if (!c) throw new TRPCError({ code: "NOT_FOUND" });
        await requireBranch(ctx.user.id, ctx.user.role, c.branchId);
        if (ctx.user.role !== "admin") {
          const [m] = await db
            .select()
            .from(branchUsers)
            .where(
              and(
                eq(branchUsers.userId, ctx.user.id),
                eq(branchUsers.branchId, c.branchId),
                eq(branchUsers.active, 1),
                eq(branchUsers.role, "manager")
              )
            )
            .limit(1);
          if (!m) throw new TRPCError({ code: "FORBIDDEN" });
        }
        if (c.status !== "open") throw new TRPCError({ code: "CONFLICT" });
        await db.transaction(async tx => {
          await tx
            .update(syncConflicts)
            .set({ status: input.decision, reviewedBy: ctx.user.id })
            .where(eq(syncConflicts.id, c.id));
          await tx.insert(auditEvents).values({
            branchId: c.branchId,
            entityType: "syncConflict",
            entityId: c.id,
            action: input.decision,
            actorId: ctx.user.id,
            details: input.note,
          });
        });
        return { success: true };
      }),
  }),
  audit: router({
    list: adminProcedure
      .input(
        z
          .object({
            branchId: id.optional(),
            limit: z.number().int().min(1).max(200).default(100),
          })
          .optional()
      )
      .query(async ({ input }) => {
        const db = await dbOrFail();
        return db
          .select()
          .from(auditEvents)
          .where(
            input?.branchId
              ? eq(auditEvents.branchId, input.branchId)
              : undefined
          )
          .orderBy(desc(auditEvents.createdAt))
          .limit(input?.limit ?? 100);
      }),
  }),
});

export type AppRouter = typeof appRouter;
