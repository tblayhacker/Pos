import {
  index,
  int,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

// Account links are authentication metadata, never included in operational backups.
export const googleAccounts = mysqlTable(
  "googleAccounts",
  {
    userId: int("userId").primaryKey(),
    subject: varchar("subject", { length: 255 }).notNull(),
    emailAtLink: varchar("emailAtLink", { length: 320 }).notNull(),
    linkedAt: timestamp("linkedAt").defaultNow().notNull(),
  },
  t => [uniqueIndex("google_accounts_subject_uq").on(t.subject)]
);

// Only a browser-bound, short-lived, unconsumed flow can reach the token exchange.
export const googleLoginFlows = mysqlTable(
  "googleLoginFlows",
  {
    stateHash: varchar("stateHash", { length: 64 }).primaryKey(),
    browserHash: varchar("browserHash", { length: 64 }).notNull(),
    nonce: varchar("nonce", { length: 43 }).notNull(),
    codeVerifier: varchar("codeVerifier", { length: 43 }).notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
  },
  t => [index("google_flows_expiry_idx").on(t.expiresAt)]
);
