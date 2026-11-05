import { randomBytes } from "node:crypto";
import { getTableName } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../account/store", () => ({
  accountDatabase: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("../account/sessions", () => ({ issueSession: vi.fn() }));
import { accountDatabase, audit } from "../account/store";
import { issueSession } from "../account/sessions";
import { sha256 } from "../account/crypto";
import {
  consumeGoogleFlow,
  createGoogleFlow,
  loginExistingGoogleAccount,
} from "./store";
const state = randomBytes(32).toString("base64url"),
  browser = randomBytes(32).toString("base64url");
const identity = { subject: "stable-sub", email: "verified@example.com" };
let credential: any, flow: any, link: any, user: any;
let inserts: { table: string; values: any }[],
  updates: { table: string; values: any }[];
function database() {
  // Serial transactions model the row locks; this fixture never touches MySQL.
  let tail = Promise.resolve();
  const db: any = {
    transaction: (fn: (tx: any) => Promise<unknown>) => {
      const operation = tail.then(() => fn(db));
      tail = operation.then(
        () => undefined,
        () => undefined
      );
      return operation;
    },
    select: () => {
      let table = "";
      const rows = () =>
        table === "googleLoginFlows"
          ? flow
            ? [{ ...flow }]
            : []
          : table === "accountCredentials"
            ? credential
              ? [{ ...credential }]
              : []
            : table === "users"
              ? user
                ? [{ ...user }]
                : []
              : table === "googleAccounts"
                ? link
                  ? [{ ...link }]
                  : []
                : [];
      const query: any = {
        from: (value: any) => {
          table = getTableName(value);
          return query;
        },
        where: () => query,
        limit: () => query,
        for: async () => rows(),
        then: (resolve: any, reject: any) =>
          Promise.resolve(rows()).then(resolve, reject),
      };
      return query;
    },
    insert: (value: any) => ({
      values: async (values: any) => {
        const table = getTableName(value);
        inserts.push({ table, values });
        if (table === "googleAccounts") link = { ...values };
        if (table === "googleLoginFlows")
          flow = { ...values, consumedAt: null };
        return [{ insertId: 1 }];
      },
    }),
    update: (value: any) => ({
      set: (values: any) => ({
        where: async () => {
          const table = getTableName(value);
          updates.push({ table, values });
          if (table === "googleLoginFlows") Object.assign(flow, values);
        },
      }),
    }),
  };
  return db;
}
beforeEach(() => {
  vi.clearAllMocks();
  inserts = [];
  updates = [];
  link = null;
  const now = new Date();
  credential = {
    userId: 17,
    username: "existing",
    email: identity.email,
    accountRole: "employee",
    accountStatus: "active",
    emailVerifiedAt: now,
    pinHash: "not-exposed",
    passwordHash: "not-exposed",
    createdAt: now,
    updatedAt: now,
  };
  user = {
    id: 17,
    openId: "local:existing",
    name: "Member",
    role: "user",
    email: identity.email,
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };
  flow = {
    stateHash: sha256(state),
    browserHash: sha256(browser),
    nonce: "n".repeat(43),
    codeVerifier: "v".repeat(43),
    expiresAt: new Date(Date.now() + 600_000),
    consumedAt: null,
  };
  vi.mocked(accountDatabase).mockResolvedValue(database());
  vi.mocked(issueSession).mockResolvedValue({
    token: randomBytes(32).toString("base64url"),
    id: 1,
  });
});
describe("persisted Google state", () => {
  it("stores hashed state/browser with a finite expiry and distinct PKCE and nonce", async () => {
    const created = await createGoogleFlow(browser);
    expect(inserts[0].values.stateHash).toBe(sha256(created.state));
    expect(inserts[0].values.browserHash).toBe(sha256(browser));
    expect(created.nonce).not.toBe(created.codeVerifier);
    expect(inserts[0].values.expiresAt.getTime() - Date.now()).toBeGreaterThan(
      590_000
    );
  });
  it("consumes once and erases verifier; replay cannot exchange again", async () => {
    expect(await consumeGoogleFlow(state, browser)).toEqual({
      nonce: "n".repeat(43),
      codeVerifier: "v".repeat(43),
    });
    expect(flow.codeVerifier).toBe("consumed");
    await expect(consumeGoogleFlow(state, browser)).rejects.toThrow();
  });
  it("admits only one of two concurrent callbacks", async () => {
    const results = await Promise.allSettled([
      consumeGoogleFlow(state, browser),
      consumeGoogleFlow(state, browser),
    ]);
    expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
  });
  it.each(["expired", "wrong-browser", "wrong-state", "consumed"])(
    "rejects %s without updates",
    async scenario => {
      if (scenario === "expired") flow.expiresAt = new Date(Date.now() - 1);
      if (scenario === "wrong-browser") flow.browserHash = sha256("other");
      if (scenario === "wrong-state") flow.stateHash = sha256("other");
      if (scenario === "consumed") flow.consumedAt = new Date();
      await expect(consumeGoogleFlow(state, browser)).rejects.toThrow();
      expect(updates).toHaveLength(0);
    }
  );
});
describe("existing-only Google linking", () => {
  it("links the stable subject and issues POS session without new users, roles or credential changes", async () => {
    const result = await loginExistingGoogleAccount(identity);
    expect(inserts.map(row => row.table)).toEqual(["googleAccounts"]);
    expect(updates.map(row => row.table)).toEqual(["users"]);
    expect(result.user.id).toBe(17);
    expect(result.user.accountRole).toBe("employee");
    expect(result.user).not.toHaveProperty("passwordHash");
    expect(result.user).not.toHaveProperty("pinHash");
    expect(issueSession).toHaveBeenCalledWith(expect.anything(), 17);
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      17,
      17,
      "google_account_linked"
    );
  });
  it.each([
    "unknown",
    "pending",
    "suspended",
    "unverified",
    "different-email",
    "different-sub",
    "missing-user",
  ])("denies %s without issuing sessions", async scenario => {
    if (scenario === "unknown") credential = null;
    if (scenario === "pending" || scenario === "suspended")
      credential.accountStatus = scenario;
    if (scenario === "unverified") credential.emailVerifiedAt = null;
    if (scenario === "different-email") credential.email = "other@example.com";
    if (scenario === "different-sub")
      link = { userId: 17, subject: "other-sub" };
    if (scenario === "missing-user") user = null;
    await expect(loginExistingGoogleAccount(identity)).rejects.toThrow();
    expect(issueSession).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
  });
  it("uses the existing matching sub link without re-creating it", async () => {
    link = { userId: 17, subject: identity.subject };
    await loginExistingGoogleAccount(identity);
    expect(inserts).toHaveLength(0);
    expect(issueSession).toHaveBeenCalledTimes(1);
  });
});
