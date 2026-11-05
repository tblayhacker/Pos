import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, uniqueIndex, index } from "drizzle-orm/mysql-core";

export { stockAdditions, stockAdditionPayments } from "../server/inventory/schema";
export { googleAccounts, googleLoginFlows } from "../server/google/schema";

export { deviceMovements, movementPayments, cashDays, cashEntries, cashClosings } from "../server/operations/schema";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const branches = mysqlTable("branches", {
  id: int("id").autoincrement().primaryKey(), name: varchar("name", {length:120}).notNull(), code: varchar("code",{length:32}).notNull().unique(), city: varchar("city",{length:100}), active: int("active").default(1).notNull(), createdAt: timestamp("createdAt").defaultNow().notNull(),
});
export const branchUsers = mysqlTable("branchUsers", {
  id:int("id").autoincrement().primaryKey(), userId:int("userId").notNull(), branchId:int("branchId").notNull(), role:mysqlEnum("role",["manager","employee"]).default("employee").notNull(), active:int("active").default(1).notNull(),
}, t=>[uniqueIndex("branchUsers_user_branch_uq").on(t.userId,t.branchId)]);
export const inventoryDevices = mysqlTable("inventoryDevices", {
  id:int("id").autoincrement().primaryKey(), imei:varchar("imei",{length:15}).notNull().unique(), company:varchar("company",{length:100}).notNull(), model:varchar("model",{length:120}).notNull(), color:varchar("color",{length:60}), capacity:varchar("capacity",{length:40}), condition:mysqlEnum("condition",["new","used"]).notNull(), costHalala:int("costHalala").notNull(), priceHalala:int("priceHalala").notNull(), branchId:int("branchId").notNull(), status:mysqlEnum("status",["available","sold","reserved","returned"]).default("available").notNull(), createdAt:timestamp("createdAt").defaultNow().notNull(),
}, t=>[index("inventory_branch_status_idx").on(t.branchId,t.status)]);
export const customers = mysqlTable("customers", {
  id:int("id").autoincrement().primaryKey(), name:varchar("name",{length:160}).notNull(), phone:varchar("phone",{length:32}), identityNumber:varchar("identityNumber",{length:256}), kind:mysqlEnum("kind",["customer","supplier"]).default("customer").notNull(), createdAt:timestamp("createdAt").defaultNow().notNull(),
});
export const sales = mysqlTable("sales", {
  id:int("id").autoincrement().primaryKey(), transactionId:varchar("transactionId",{length:80}).notNull().unique(), branchId:int("branchId").notNull(), customerId:int("customerId"), totalHalala:int("totalHalala").notNull(), status:mysqlEnum("status",["pending_sync","completed","returned","sync_conflict"]).default("completed").notNull(), soldAt:timestamp("soldAt").defaultNow().notNull(), createdBy:int("createdBy").notNull(),
}, t=>[index("sales_branch_date_idx").on(t.branchId,t.soldAt)]);
export const saleItems = mysqlTable("saleItems", { id:int("id").autoincrement().primaryKey(), saleId:int("saleId").notNull(), deviceId:int("deviceId").notNull(), imei:varchar("imei",{length:15}).notNull(), unitPriceHalala:int("unitPriceHalala").notNull(), costHalala:int("costHalala").notNull() }, t=>[uniqueIndex("saleItems_sale_imei_uq").on(t.saleId,t.imei)]);
export const payments = mysqlTable("payments", { id:int("id").autoincrement().primaryKey(), saleId:int("saleId").notNull(), amountHalala:int("amountHalala").notNull(), method:mysqlEnum("method",["cash","card","bank_transfer","mada_model","tabby_model","tamara_model","emkan_model","other"]).notNull(), status:mysqlEnum("status",["pending","completed","failed"]).default("completed").notNull() });
export const purchases = mysqlTable("purchases", { id:int("id").autoincrement().primaryKey(), transactionId:varchar("transactionId",{length:80}).notNull().unique(), branchId:int("branchId").notNull(), supplierId:int("supplierId"), personName:varchar("personName",{length:160}), identityNumber:varchar("identityNumber",{length:256}), deviceId:int("deviceId").notNull(), imei:varchar("imei",{length:15}).notNull(), costHalala:int("costHalala").notNull(), paymentMethod:varchar("paymentMethod",{length:40}).notNull(), status:mysqlEnum("status",["pending_sync","completed","sync_conflict"]).default("completed").notNull(), purchasedAt:timestamp("purchasedAt").defaultNow().notNull(), createdBy:int("createdBy").notNull() }, t=>[uniqueIndex("purchases_imei_uq").on(t.imei)]);
export const auditEvents = mysqlTable("auditEvents", { id:int("id").autoincrement().primaryKey(), branchId:int("branchId").notNull(), entityType:varchar("entityType",{length:40}).notNull(), entityId:int("entityId").notNull(), action:varchar("action",{length:40}).notNull(), actorId:int("actorId").notNull(), details:text("details"), createdAt:timestamp("createdAt").defaultNow().notNull() });
export const syncConflicts = mysqlTable("syncConflicts", { id:int("id").autoincrement().primaryKey(), transactionId:varchar("transactionId",{length:80}).notNull(), branchId:int("branchId").notNull(), payload:text("payload").notNull(), status:mysqlEnum("status",["open","resolved","rejected"]).default("open").notNull(), reviewedBy:int("reviewedBy"), createdAt:timestamp("createdAt").defaultNow().notNull() }, t=>[index("sync_conflicts_status_idx").on(t.status)]);

export const returns = mysqlTable("returns", { id:int("id").autoincrement().primaryKey(), saleId:int("saleId").notNull(), saleItemId:int("saleItemId").notNull(), deviceId:int("deviceId").notNull(), imei:varchar("imei",{length:15}).notNull(), branchId:int("branchId").notNull(), reason:text("reason").notNull(), disposition:mysqlEnum("disposition",["restock","repair","damaged"]).notNull(), createdBy:int("createdBy").notNull(), createdAt:timestamp("createdAt").defaultNow().notNull() }, t=>[index("returns_sale_idx").on(t.saleId),uniqueIndex("returns_sale_item_uq").on(t.saleItemId)]);

// A.T POS credentials are deliberately separate from legacy Manus identities.
export const accountCredentials = mysqlTable("accountCredentials", {
  userId: int("userId").primaryKey(),
  username: varchar("username", { length: 40 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  passwordHash: varchar("passwordHash", { length: 256 }).notNull(),
  pinHash: varchar("pinHash", { length: 256 }),
  accountRole: mysqlEnum("accountRole", ["owner", "general_manager", "branch_manager", "employee"]).default("employee").notNull(),
  accountStatus: mysqlEnum("accountStatus", ["pending", "active", "suspended"]).default("pending").notNull(),
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, t => [uniqueIndex("account_username_uq").on(t.username), uniqueIndex("account_email_uq").on(t.email)]);

export const accountSessions = mysqlTable("accountSessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  lastActivity: timestamp("lastActivity").defaultNow().notNull(),
  pinLocked: int("pinLocked").default(0).notNull(),
  pinAttempts: int("pinAttempts").default(0).notNull(),
  revokedAt: timestamp("revokedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, t => [uniqueIndex("account_session_token_uq").on(t.tokenHash), index("account_sessions_user_idx").on(t.userId)]);

export const accountChallenges = mysqlTable("accountChallenges", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  purpose: mysqlEnum("purpose", ["password", "username", "verify_email"]).notNull(),
  codeHash: varchar("codeHash", { length: 256 }).notNull(),
  attempts: int("attempts").default(0).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, t => [index("account_challenges_user_purpose_idx").on(t.userId, t.purpose)]);

export const accountThrottles = mysqlTable("accountThrottles", {
  keyHash: varchar("keyHash", { length: 64 }).primaryKey(),
  windowStart: timestamp("windowStart").notNull(),
  attempts: int("attempts").default(0).notNull(),
});

export const accountMailQuota = mysqlTable("accountMailQuota", {
  day: varchar("day", { length: 10 }).primaryKey(),
  attempts: int("attempts").default(0).notNull(),
});

export const accountAudit = mysqlTable("accountAudit", {
  id: int("id").autoincrement().primaryKey(),
  actorId: int("actorId").notNull(),
  targetId: int("targetId").notNull(),
  action: varchar("action", { length: 64 }).notNull(),
  details: text("details"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, t => [index("account_audit_target_idx").on(t.targetId, t.createdAt)]);

// Fingerprints bind a committed logical operation to its authenticated creator.
// The unique key and domain writes must be committed in the same transaction.
export const operationReceipts = mysqlTable("operationReceipts", {
  id: int("id").autoincrement().primaryKey(),
  kind: mysqlEnum("kind", ["sale", "purchase"]).notNull(),
  transactionId: varchar("transactionId", { length: 80 }).notNull(),
  requestHash: varchar("requestHash", { length: 64 }).notNull(),
  actorId: int("actorId").notNull(),
  branchId: int("branchId").notNull(),
  resultId: int("resultId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, t => [uniqueIndex("operation_receipts_kind_transaction_uq").on(t.kind, t.transactionId)]);
