import {
  bigint,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const deviceMovements = mysqlTable(
  "deviceMovements",
  {
    id: int("id").autoincrement().primaryKey(),
    requestId: varchar("requestId", { length: 80 }).notNull(),
    requestHash: varchar("requestHash", { length: 64 }).notNull(),
    deviceId: int("deviceId").notNull(),
    imei: varchar("imei", { length: 15 }).notNull(),
    branchId: int("branchId").notNull(),
    destinationBranchId: int("destinationBranchId"),
    kind: mysqlEnum("kind", [
      "transfer",
      "custody",
      "pending_sale",
      "repair",
    ]).notNull(),
    status: mysqlEnum("status", [
      "open",
      "received",
      "returned",
      "sold",
      "cancelled",
    ])
      .default("open")
      .notNull(),
    recipientName: varchar("recipientName", { length: 160 }).notNull(),
    reason: text("reason").notNull(),
    dueAt: timestamp("dueAt"),
    dispatchedAt: timestamp("dispatchedAt").defaultNow().notNull(),
    createdBy: int("createdBy").notNull(),
    closedAt: timestamp("closedAt"),
    closedBy: int("closedBy"),
    saleId: int("saleId"),
    expectedAmountHalala: int("expectedAmountHalala"),
    costHalala: int("costHalala").notNull(),
  },
  t => [
    uniqueIndex("movement_request_uq").on(t.requestId),
    uniqueIndex("movement_sale_uq").on(t.saleId),
    index("movement_branch_status_idx").on(t.branchId, t.status),
    index("movement_destination_idx").on(t.destinationBranchId, t.status),
    index("movement_device_idx").on(t.deviceId),
  ]
);

export const movementPayments = mysqlTable(
  "movementPayments",
  {
    id: int("id").autoincrement().primaryKey(),
    requestId: varchar("requestId", { length: 80 }).notNull(),
    requestHash: varchar("requestHash", { length: 64 }).notNull(),
    movementId: int("movementId").notNull(),
    method: mysqlEnum("method", [
      "cash",
      "card",
      "mada_model",
      "bank_transfer",
      "tabby_model",
      "tamara_model",
      "emkan_model",
      "other",
    ]).notNull(),
    amountHalala: int("amountHalala").notNull(),
    status: mysqlEnum("status", [
      "recorded",
      "manual_confirmed",
      "provider_confirmed",
      "failed",
    ])
      .default("recorded")
      .notNull(),
    paidAt: timestamp("paidAt").defaultNow().notNull(),
    createdBy: int("createdBy").notNull(),
    confirmedBy: int("confirmedBy"),
    reference: varchar("reference", { length: 160 }),
  },
  t => [
    uniqueIndex("movement_payment_request_uq").on(t.requestId),
    index("movement_payment_idx").on(t.movementId, t.paidAt),
    index("movement_payment_date_idx").on(t.paidAt),
  ]
);

export const cashDays = mysqlTable(
  "cashDays",
  {
    id: int("id").autoincrement().primaryKey(),
    branchId: int("branchId").notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    openingHalala: int("openingHalala").notNull(),
    status: mysqlEnum("status", ["open", "closed"]).default("open").notNull(),
    revision: int("revision").default(0).notNull(),
    currentClosingId: int("currentClosingId"),
    openedBy: int("openedBy").notNull(),
    openedAt: timestamp("openedAt").defaultNow().notNull(),
    reopenedBy: int("reopenedBy"),
    reopenedAt: timestamp("reopenedAt"),
    reopenReason: text("reopenReason"),
  },
  t => [uniqueIndex("cash_day_branch_date_uq").on(t.branchId, t.date)]
);

export const cashEntries = mysqlTable(
  "cashEntries",
  {
    id: int("id").autoincrement().primaryKey(),
    requestId: varchar("requestId", { length: 80 }).notNull(),
    requestHash: varchar("requestHash", { length: 64 }).notNull(),
    branchId: int("branchId").notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    category: mysqlEnum("category", [
      "expense",
      "refund",
      "deposit",
      "withdrawal",
    ]).notNull(),
    method: mysqlEnum("method", [
      "cash",
      "card",
      "mada_model",
      "bank_transfer",
      "tabby_model",
      "tamara_model",
      "emkan_model",
      "other",
    ]).notNull(),
    amountHalala: int("amountHalala").notNull(),
    reason: text("reason").notNull(),
    movementId: int("movementId"),
    createdBy: int("createdBy").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  t => [
    uniqueIndex("cash_entry_request_uq").on(t.requestId),
    index("cash_entry_branch_date_idx").on(t.branchId, t.date),
    index("cash_entry_movement_idx").on(t.movementId),
  ]
);

/** Append-only: reopening changes cashDays and appends auditEvents, never this table. */
export const cashClosings = mysqlTable(
  "cashClosings",
  {
    id: int("id").autoincrement().primaryKey(),
    cashDayId: int("cashDayId").notNull(),
    branchId: int("branchId").notNull(),
    date: varchar("date", { length: 10 }).notNull(),
    revision: int("revision").notNull(),
    openingHalala: int("openingHalala").notNull(),
    expectedHalala: bigint("expectedHalala", { mode: "number" }).notNull(),
    countedHalala: int("countedHalala").notNull(),
    varianceHalala: bigint("varianceHalala", { mode: "number" }).notNull(),
    sourceFingerprint: varchar("sourceFingerprint", { length: 64 }).notNull(),
    snapshot: text("snapshot").notNull(),
    closedAt: timestamp("closedAt").defaultNow().notNull(),
    closedBy: int("closedBy").notNull(),
    note: text("note"),
  },
  t => [
    uniqueIndex("cash_closing_revision_uq").on(t.cashDayId, t.revision),
    index("cash_closing_branch_date_idx").on(t.branchId, t.date),
  ]
);

export type DeviceMovement = typeof deviceMovements.$inferSelect;
export type MovementPayment = typeof movementPayments.$inferSelect;
export type CashDay = typeof cashDays.$inferSelect;
export type CashEntry = typeof cashEntries.$inferSelect;
export type CashClosing = typeof cashClosings.$inferSelect;
