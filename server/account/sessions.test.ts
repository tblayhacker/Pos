import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { Request } from "express";
import { newSessionToken } from "./crypto";

vi.mock("./store", () => ({ accountDatabase: vi.fn() }));
import { accountDatabase } from "./store";
import { readLocalSession } from "./sessions";

let row: any;
let branchRows: any[];
let queries: {
  table: string;
  projection: any;
  predicate?: SQL;
  joins: string[];
}[];
let db: any;
const req = () =>
  ({
    headers: { cookie: `atpos_session=${newSessionToken()}` },
    get: () => undefined,
  }) as unknown as Request;

beforeEach(() => {
  vi.clearAllMocks();
  const now = new Date();
  row = {
    session: {
      id: 2,
      userId: 17,
      tokenHash: "private-token-hash",
      pinLocked: 0,
      pinAttempts: 0,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      lastActivity: now,
      createdAt: now,
    },
    credentials: {
      userId: 17,
      username: "branch.employee",
      email: "employee@example.invalid",
      passwordHash: "private-password-hash",
      pinHash: "private-pin-hash",
      emailVerifiedAt: now,
      accountRole: "employee",
      accountStatus: "active",
      createdAt: now,
      updatedAt: now,
    },
    legacyUser: {
      id: 17,
      openId: "local:employee",
      name: "Branch Employee",
      email: "employee@example.invalid",
      loginMethod: "local",
      role: "user",
      createdAt: now,
      updatedAt: now,
      lastSignedIn: now,
    },
  };
  branchRows = [
    {
      branchId: 3,
      branchName: "فرع الاختبار",
      membershipId: 90,
      privateExtra: "not-public",
    },
  ];
  queries = [];
  db = {
    select: (projection: any) => {
      const info: (typeof queries)[number] = {
        table: "",
        projection,
        joins: [],
      };
      const query: any = {
        from: (table: any) => {
          info.table = getTableName(table);
          queries.push(info);
          return query;
        },
        innerJoin: (table: any) => {
          info.joins.push(getTableName(table));
          return query;
        },
        where: (predicate: SQL) => {
          info.predicate = predicate;
          return query;
        },
        orderBy: () => query,
        limit: () => query,
        then: (resolve: any, reject: any) =>
          Promise.resolve(
            info.table === "accountSessions" ? (row ? [row] : []) : branchRows
          ).then(resolve, reject),
      };
      return query;
    },
    update: vi.fn(),
    insert: vi.fn(),
  };
  vi.mocked(accountDatabase).mockResolvedValue(db);
});

describe("local session branch status projection", () => {
  it.each(["employee", "branch_manager"])(
    "joins only active membership and active branch for %s",
    async role => {
      row.credentials.accountRole = role;
      const local = await readLocalSession(req());
      expect(local?.user).toMatchObject({
        id: 17,
        accountRole: role,
        branchId: 3,
        branchName: "فرع الاختبار",
      });
      const membership = queries.find(query => query.table === "branchUsers");
      expect(membership?.joins).toEqual(["branches"]);
      expect(Object.keys(membership!.projection)).toEqual([
        "branchId",
        "branchName",
      ]);
      const sql = new MySqlDialect().sqlToQuery(membership!.predicate!);
      expect(sql.sql).toContain("`branchUsers`.`userId`");
      expect(sql.sql).toContain("`branchUsers`.`active`");
      expect(sql.sql).toContain("`branches`.`active`");
      expect(sql.params).toEqual([17, 1, 1]);
      const publicJson = JSON.stringify(local?.user);
      for (const privateField of [
        "passwordHash",
        "pinHash",
        "tokenHash",
        "membershipId",
        "privateExtra",
        "private-password-hash",
        "private-pin-hash",
        "private-token-hash",
      ])
        expect(publicJson).not.toContain(privateField);
      expect(db.insert).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(row.session.lastActivity).toBe(local?.session.lastActivity);
    }
  );
  it("omits branch fields when there is no active assignment", async () => {
    branchRows = [];
    const local = await readLocalSession(req());
    expect(local?.user).not.toHaveProperty("branchId");
    expect(local?.user).not.toHaveProperty("branchName");
  });
  it.each(["owner", "general_manager"])(
    "does not expose a misleading assigned branch or query membership for %s",
    async role => {
      row.credentials.accountRole = role;
      const local = await readLocalSession(req());
      expect(local?.user).not.toHaveProperty("branchId");
      expect(local?.user).not.toHaveProperty("branchName");
      expect(queries.map(query => query.table)).toEqual(["accountSessions"]);
    }
  );
  it("does not look up branch membership for missing or suspended sessions", async () => {
    row.credentials.accountStatus = "suspended";
    expect(await readLocalSession(req())).toBeNull();
    expect(queries.map(query => query.table)).toEqual(["accountSessions"]);
    row = null;
    expect(await readLocalSession(req())).toBeNull();
    expect(queries.map(query => query.table)).toEqual([
      "accountSessions",
      "accountSessions",
    ]);
  });
});
