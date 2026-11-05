import { randomBytes, randomInt } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
vi.mock("./store", () => ({
  accountDatabase: vi.fn(),
  audit: vi.fn(),
  refundLoginThrottle: vi.fn(),
}));
vi.mock("../_core/sdk", () => ({
  sdk: {
    authenticateRequest: vi.fn(),
    verifySession: vi.fn(),
    getUserInfoWithJwt: vi.fn(),
  },
}));
vi.mock("./mailer", () => ({
  requireMailer: vi.fn(),
  reserveMailQuota: vi.fn(),
  sendChallengeEmail: vi.fn(),
}));
vi.mock("./sessions", async importOriginal => {
  const actual = await importOriginal<typeof import("./sessions")>();
  return { ...actual, issueSession: vi.fn(), revokeUserSessions: vi.fn() };
});

import { accountDatabase, audit, refundLoginThrottle } from "./store";
import { hashSecret } from "./crypto";
import { sdk } from "../_core/sdk";
import {
  bootstrapOwner,
  canonicalLoginIdentifier,
  changePassword,
  completeRecovery,
  eligibleBootstrapIdentity,
  loginAccount,
  requestRecovery,
  setPin,
  unlockSession,
} from "./service";
import {
  issueSession,
  revokeUserSessions,
  type LocalSession,
} from "./sessions";
import { requireMailer, reserveMailQuota, sendChallengeEmail } from "./mailer";
import { sanitizeUser } from "./policy";
import { OWNER_EMAIL } from "./validation";

const secret = () => `${randomBytes(24).toString("base64url")}A1!`;
const pin = () => String(randomInt(0, 10_000)).padStart(4, "0");
let credentials: any;
let session: any;
let challenge: any;
let local: LocalSession;
let legacyUsers: any[];
let changes: { table: string; values: Record<string, unknown> }[];
const dialect = new MySqlDialect();
function fakeStore() {
  const db: any = {
    transaction: async (fn: (tx: any) => Promise<unknown>) => fn(db),
    select: () => {
      let table = "";
      let condition: ReturnType<MySqlDialect["sqlToQuery"]> | undefined;
      const query: any = {
        from: (value: any) => {
          table = getTableName(value);
          return query;
        },
        where: (where: SQL) => {
          condition = dialect.sqlToQuery(where);
          return query;
        },
        orderBy: () => query,
        limit: () => query,
        for: async () => queryRows(),
        then: (resolve: any, reject: any) =>
          Promise.resolve(queryRows()).then(resolve, reject),
      };
      const queryRows = () => {
        if (table === "accountCredentials") {
          if (condition && !condition.sql.includes(" or ")) {
            for (const column of ["email", "username"]) {
              if (
                condition.sql === `\`accountCredentials\`.\`${column}\` = ?` &&
                credentials?.[column] !== condition.params[0]
              )
                return [];
            }
          }
          return credentials ? [{ ...credentials }] : [];
        }
        if (table === "accountSessions") return session ? [{ ...session }] : [];
        if (table === "accountChallenges")
          return challenge && !challenge.consumedAt ? [{ ...challenge }] : [];
        if (table === "users") return legacyUsers.map(user => ({ ...user }));
        return [];
      };
      return query;
    },
    update: (value: any) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          const table = getTableName(value);
          changes.push({ table, values });
          if (table === "accountSessions") Object.assign(session, values);
          if (table === "accountCredentials")
            Object.assign(credentials, values);
          if (table === "accountChallenges" && challenge)
            Object.assign(challenge, values);
        },
      }),
    }),
  };
  return db;
}
beforeEach(() => {
  vi.clearAllMocks();
  changes = [];
  legacyUsers = [];
  const now = new Date();
  credentials = {
    userId: 17,
    username: "test.employee",
    email: "verified@example.invalid",
    passwordHash: "",
    pinHash: null,
    accountRole: "employee",
    accountStatus: "active",
    emailVerifiedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  session = {
    id: 1,
    userId: 17,
    pinLocked: 1,
    pinAttempts: 0,
    expiresAt: new Date(Date.now() + 60_000),
    lastActivity: now,
    revokedAt: null,
  };
  const user = sanitizeUser(
    {
      id: 17,
      openId: "local:test",
      name: "Test",
      email: credentials.email,
      role: "user",
      loginMethod: "local",
      createdAt: now,
      updatedAt: now,
      lastSignedIn: now,
    },
    credentials
  );
  local = { user, session, credentials, locked: true };
  challenge = null;
  vi.mocked(accountDatabase).mockResolvedValue(fakeStore());
  vi.mocked(issueSession).mockResolvedValue({
    token: randomBytes(32).toString("base64url"),
    id: 2,
  });
});

describe("local email and username login", () => {
  it("maps both known aliases to the existing username throttle bucket", async () => {
    expect(await canonicalLoginIdentifier(" VERIFIED@EXAMPLE.INVALID ")).toBe(
      credentials.username
    );
    expect(await canonicalLoginIdentifier(" TEST.EMPLOYEE ")).toBe(
      credentials.username
    );
    expect(await canonicalLoginIdentifier(" UNKNOWN@EXAMPLE.INVALID ")).toBe(
      "unknown@example.invalid"
    );
    credentials = null;
    expect(await canonicalLoginIdentifier(" UNKNOWN@EXAMPLE.INVALID ")).toBe(
      "unknown@example.invalid"
    );
  });
  it.each(["test.employee", " VERIFIED@EXAMPLE.INVALID "])(
    "issues an ordinary isolated session via %s without changing role, PIN or status",
    async identifier => {
      const original = secret();
      credentials.passwordHash = await hashSecret(original);
      legacyUsers = [
        { id: 17, role: "user", email: credentials.email, name: "Test" },
      ];
      const result = await loginAccount(identifier, original);
      expect(result.user).toMatchObject({
        id: 17,
        role: "user",
        accountRole: "employee",
        accountStatus: "active",
        hasPin: false,
      });
      expect(issueSession).toHaveBeenCalledWith(expect.anything(), 17);
      expect(changes).toEqual([
        { table: "users", values: { lastSignedIn: expect.any(Date) } },
      ]);
      expect(credentials.accountRole).toBe("employee");
      expect(credentials.pinHash).toBeNull();
      expect(result.user).not.toHaveProperty("passwordHash");
      expect(refundLoginThrottle).toHaveBeenCalledWith(
        expect.anything(),
        "test.employee",
        undefined
      );
    }
  );
  it("keeps pending login available for status/email verification and blocks suspended accounts generically", async () => {
    const original = secret();
    credentials.passwordHash = await hashSecret(original);
    credentials.accountStatus = "pending";
    legacyUsers = [
      { id: 17, role: "user", email: credentials.email, name: "Test" },
    ];
    expect(
      (await loginAccount(credentials.email, original)).user.accountStatus
    ).toBe("pending");
    vi.mocked(issueSession).mockClear();
    vi.mocked(refundLoginThrottle).mockClear();
    credentials.accountStatus = "suspended";
    const suspended = await loginAccount(credentials.email, original).catch(
      error => error
    );
    credentials = null;
    const unknown = await loginAccount(
      "unknown@example.invalid",
      original
    ).catch(error => error);
    expect(suspended.status).toBe(401);
    expect(unknown.message).toBe(suspended.message);
    expect(issueSession).not.toHaveBeenCalled();
    expect(refundLoginThrottle).not.toHaveBeenCalled();
  });
  it("never refunds failed passwords", async () => {
    credentials.passwordHash = await hashSecret(secret());
    await expect(
      loginAccount(credentials.email, secret())
    ).rejects.toMatchObject({ status: 401 });
    expect(refundLoginThrottle).not.toHaveBeenCalled();
    expect(issueSession).not.toHaveBeenCalled();
  });
  it("does not authenticate an unknown email even when another account has that password", async () => {
    const original = secret();
    credentials.passwordHash = await hashSecret(original);
    await expect(
      loginAccount("unknown@example.invalid", original)
    ).rejects.toMatchObject({ status: 401 });
    expect(issueSession).not.toHaveBeenCalled();
    expect(refundLoginThrottle).not.toHaveBeenCalled();
  });
});

describe("transactional PIN and credentials", () => {
  it("persists four wrong PIN attempts and revokes on the fifth", async () => {
    const original = pin();
    const wrong = original === "0".repeat(4) ? "1".repeat(4) : "0".repeat(4);
    credentials.pinHash = await hashSecret(original);
    for (let attempt = 1; attempt <= 4; attempt++) {
      await expect(unlockSession(local, wrong)).rejects.toMatchObject({
        status: 401,
      });
      expect(session.pinAttempts).toBe(attempt);
      expect(session.revokedAt).toBeNull();
    }
    await expect(unlockSession(local, wrong)).resolves.toEqual({
      success: false,
      reauthRequired: true,
    });
    expect(session.pinAttempts).toBe(5);
    expect(session.revokedAt).toBeInstanceOf(Date);
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      17,
      17,
      "pin_reauthentication_required"
    );
  });
  it("correct PIN clears attempts and updates explicit unlock activity", async () => {
    const original = pin();
    credentials.pinHash = await hashSecret(original);
    session.pinAttempts = 4;
    await expect(unlockSession(local, original)).resolves.toEqual({
      success: true,
      reauthRequired: false,
    });
    expect(session.pinAttempts).toBe(0);
    expect(session.pinLocked).toBe(0);
    expect(session.revokedAt).toBeNull();
  });
  it("still verifies PIN and persists wrong attempts when the canonical session is already unlocked", async () => {
    const original = "1".repeat(4);
    credentials.pinHash = await hashSecret(original);
    session.pinLocked = 0;
    await expect(
      unlockSession({ ...local, locked: false }, "2".repeat(4))
    ).rejects.toMatchObject({ status: 401 });
    expect(session.pinAttempts).toBe(1);
    expect(session.pinLocked).toBe(1);
    await expect(unlockSession(local, original)).resolves.toEqual({
      success: true,
      reauthRequired: false,
    });
    expect(session.pinAttempts).toBe(0);
    expect(session.pinLocked).toBe(0);
  });
  it("missing PIN requires complete login instead of allowing an empty PIN", async () => {
    await expect(unlockSession(local, pin())).resolves.toEqual({
      success: false,
      reauthRequired: true,
    });
    expect(session.revokedAt).toBeInstanceOf(Date);
  });
  it("requires the current password for changing a password or PIN", async () => {
    session.pinLocked = 0;
    credentials.passwordHash = await hashSecret(secret());
    await expect(
      changePassword({ ...local, locked: false }, secret(), secret())
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      setPin({ ...local, locked: false }, secret(), pin())
    ).rejects.toMatchObject({ status: 401 });
    expect(changes).toHaveLength(0);
    expect(issueSession).not.toHaveBeenCalled();
  });
  it("revokes every prior session and outstanding code after a password change", async () => {
    session.pinLocked = 0;
    const original = secret();
    credentials.passwordHash = await hashSecret(original);
    await changePassword({ ...local, locked: false }, original, secret());
    expect(revokeUserSessions).toHaveBeenCalledWith(expect.anything(), 17);
    expect(issueSession).toHaveBeenCalledWith(expect.anything(), 17);
    expect(
      changes.some(
        change =>
          change.table === "accountChallenges" &&
          change.values.consumedAt instanceof Date
      )
    ).toBe(true);
  });
});

describe("single-use recovery challenges", () => {
  async function prepare(code: string, expiry = Date.now() + 60_000) {
    challenge = {
      id: 9,
      userId: 17,
      purpose: "username",
      codeHash: await hashSecret(code),
      expiresAt: new Date(expiry),
      attempts: 0,
      consumedAt: null,
    };
  }
  it("consumes a valid username code exactly once", async () => {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await prepare(code);
    await expect(
      completeRecovery(credentials.email, code, "username")
    ).resolves.toEqual({ username: credentials.username });
    expect(challenge.consumedAt).toBeInstanceOf(Date);
    await expect(
      completeRecovery(credentials.email, code, "username")
    ).rejects.toMatchObject({ status: 400 });
  });
  it("persists failed attempts and invalidates the challenge after five", async () => {
    const code = "1".repeat(6);
    await prepare(code);
    for (let attempt = 1; attempt <= 5; attempt++) {
      await expect(
        completeRecovery(credentials.email, "2".repeat(6), "username")
      ).rejects.toMatchObject({ status: 400 });
      expect(challenge.attempts).toBe(attempt);
    }
    expect(challenge.consumedAt).toBeInstanceOf(Date);
    await expect(
      completeRecovery(credentials.email, code, "username")
    ).rejects.toMatchObject({ status: 400 });
  });
  it("rejects expired or unverified-email challenges", async () => {
    const code = "3".repeat(6);
    await prepare(code, Date.now() - 1);
    await expect(
      completeRecovery(credentials.email, code, "username")
    ).rejects.toMatchObject({ status: 400 });
    await prepare(code);
    credentials.emailVerifiedAt = null;
    await expect(
      completeRecovery(credentials.email, code, "username")
    ).rejects.toMatchObject({ status: 400 });
    expect(challenge.consumedAt).toBeNull();
  });
  it("reset revokes all sessions without issuing an automatically authenticated session", async () => {
    const code = "4".repeat(6);
    await prepare(code);
    challenge.purpose = "password";
    await expect(
      completeRecovery(credentials.email, code, "password", secret())
    ).resolves.toEqual({ success: true });
    expect(revokeUserSessions).toHaveBeenCalledWith(expect.anything(), 17);
    expect(issueSession).not.toHaveBeenCalled();
  });
  it("rejects unconfigured mail globally before looking up an account", async () => {
    vi.mocked(requireMailer).mockImplementationOnce(() => {
      throw new Error("mail unconfigured");
    });
    await expect(
      requestRecovery(credentials.email, "password")
    ).rejects.toThrow("mail unconfigured");
    expect(reserveMailQuota).not.toHaveBeenCalled();
    expect(sendChallengeEmail).not.toHaveBeenCalled();
  });
  it("reserves a quota attempt for unknown addresses but never sends to them", async () => {
    credentials = null;
    await expect(
      requestRecovery("unknown@example.invalid", "username")
    ).resolves.toHaveProperty("message");
    expect(reserveMailQuota).toHaveBeenCalledOnce();
    expect(sendChallengeEmail).not.toHaveBeenCalled();
  });
});

describe("verified original owner bootstrap eligibility", () => {
  const identity = {
    openId: "verified-legacy",
    appId: "project",
    name: "Owner",
  };
  const stored = {
    id: 17,
    email: OWNER_EMAIL,
    role: "admin",
    openId: identity.openId,
  };
  function request(cookie?: string, authorization = "Bearer verified-token") {
    return {
      headers: { cookie },
      get: (key: string) =>
        key === "Authorization" ? authorization : undefined,
    } as never;
  }
  beforeEach(() => {
    credentials = null;
    legacyUsers = [stored];
    vi.mocked(sdk.verifySession).mockResolvedValue(identity);
    vi.mocked(sdk.getUserInfoWithJwt).mockResolvedValue({
      openId: identity.openId,
      projectId: identity.appId,
      name: identity.name,
      email: OWNER_EMAIL,
    });
  });
  it("never calls the write-capable authenticator, inserts, promotes, or updates during eligibility", async () => {
    const db = fakeStore();
    db.insert = vi.fn();
    db.update = vi.fn();
    vi.mocked(accountDatabase).mockResolvedValue(db);
    await expect(eligibleBootstrapIdentity(request())).resolves.toEqual(stored);
    expect(sdk.verifySession).toHaveBeenCalledWith("verified-token");
    expect(sdk.getUserInfoWithJwt).toHaveBeenCalledWith("verified-token");
    expect(sdk.authenticateRequest).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(issueSession).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
  it("requires a valid signed session before remote identity or database lookup", async () => {
    vi.mocked(sdk.verifySession).mockResolvedValueOnce(null);
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    expect(sdk.getUserInfoWithJwt).not.toHaveBeenCalled();
    expect(accountDatabase).not.toHaveBeenCalled();
  });
  it("prefers the signed OAuth cookie over Preview bearer without using app_session_id", async () => {
    await eligibleBootstrapIdentity(
      request("webdev_app_session=signed-cookie; app_session_id=other")
    );
    expect(sdk.verifySession).toHaveBeenCalledWith("signed-cookie");
    vi.mocked(sdk.verifySession).mockClear();
    await expect(
      eligibleBootstrapIdentity(request("app_session_id=other", ""))
    ).resolves.toBeNull();
    expect(sdk.verifySession).not.toHaveBeenCalled();
  });
  it.each([
    { email: "other@example.invalid" },
    { email: OWNER_EMAIL.toUpperCase() },
    { openId: "replacement" },
    { projectId: "other-project" },
    { taskUid: "scheduled-task" },
  ])("refuses a remote identity mismatch: %j", async mismatch => {
    vi.mocked(sdk.getUserInfoWithJwt).mockResolvedValueOnce({
      openId: identity.openId,
      projectId: identity.appId,
      name: identity.name,
      email: OWNER_EMAIL,
      ...mismatch,
    });
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    expect(accountDatabase).not.toHaveBeenCalled();
  });
  it("fails closed on unavailable remote verification and cron identities", async () => {
    vi.mocked(sdk.getUserInfoWithJwt).mockRejectedValueOnce(
      new Error("provider unavailable")
    );
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    vi.mocked(sdk.verifySession).mockResolvedValueOnce({
      ...identity,
      openId: "cron_task",
    });
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    expect(accountDatabase).not.toHaveBeenCalled();
  });
  it.each([
    { role: "user" },
    { email: "other@example.invalid" },
    { email: OWNER_EMAIL.toUpperCase() },
    { openId: "replacement" },
    { id: -1 },
  ])(
    "requires exact stored approved email, existing openId, and existing admin role: %j",
    async mismatch => {
      legacyUsers = [{ ...stored, ...mismatch }];
      await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
      expect(changes).toHaveLength(0);
    }
  );
  it("never inserts a missing legacy owner", async () => {
    legacyUsers = [];
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    expect(sdk.authenticateRequest).not.toHaveBeenCalled();
    expect(issueSession).not.toHaveBeenCalled();
  });
  it("refuses duplicate approved-email candidates rather than bootstrapping a new OAuth ID", async () => {
    legacyUsers = [stored, { ...stored, id: 99, openId: "replacement" }];
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    vi.mocked(sdk.verifySession).mockResolvedValueOnce({
      ...identity,
      openId: "replacement",
    });
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
    expect(issueSession).not.toHaveBeenCalled();
  });
  it("refuses an already provisioned owner credential", async () => {
    credentials = { userId: 17, accountRole: "owner", username: "atpos.owner" };
    await expect(eligibleBootstrapIdentity(request())).resolves.toBeNull();
  });
  it("rechecks duplicate candidates inside bootstrap transaction before any credential insert", async () => {
    legacyUsers = [stored, { ...stored, id: 99, openId: "replacement" }];
    await expect(
      bootstrapOwner(stored as never, secret())
    ).rejects.toMatchObject({ status: 403 });
    expect(issueSession).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
    expect(changes).toHaveLength(0);
  });
});
