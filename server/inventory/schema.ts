import {
  int,
  mysqlTable,
  timestamp,
  varchar,
  index,
  uniqueIndex,
  mysqlEnum,
} from "drizzle-orm/mysql-core";

/** Device source + replay receipt in one immutable row; never a customer purchase. */
export const stockAdditions = mysqlTable(
  "stockAdditions",
  {
    id: int("id").autoincrement().primaryKey(),
    source: mysqlEnum("source", ["stockAddition"])
      .default("stockAddition")
      .notNull(),
    transactionId: varchar("transactionId", { length: 80 }).notNull(),
    requestHash: varchar("requestHash", { length: 64 }).notNull(),
    branchId: int("branchId").notNull(),
    deviceId: int("deviceId").notNull(),
    imei: varchar("imei", { length: 15 }).notNull(),
    costHalala: int("costHalala").notNull(),
    suggestedPriceHalala: int("suggestedPriceHalala"),
    reason: varchar("reason", { length: 1000 }).notNull(),
    addedAt: timestamp("addedAt").notNull(),
    createdBy: int("createdBy").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  t => [
    uniqueIndex("stock_additions_transaction_uq").on(t.transactionId),
    uniqueIndex("stock_additions_device_uq").on(t.deviceId),
    uniqueIndex("stock_additions_imei_uq").on(t.imei),
    index("stock_additions_branch_date_idx").on(t.branchId, t.addedAt),
  ]
);

export const stockAdditionPayments = mysqlTable(
  "stockAdditionPayments",
  {
    id: int("id").autoincrement().primaryKey(),
    stockAdditionId: int("stockAdditionId").notNull(),
    method: mysqlEnum("method", ["cash", "bank_transfer", "other"]).notNull(),
    amountHalala: int("amountHalala").notNull(),
  },
  t => [index("stock_addition_payments_parent_idx").on(t.stockAdditionId)]
);
