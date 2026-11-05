import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import {
  hashSecret,
  newChallengeCode,
  newSessionToken,
  sha256,
  verifyOrDummy,
  verifySecret,
} from "./crypto";
import { accountSchemas, OWNER_EMAIL, strongPassword } from "./validation";
import {
  allowedRequestOrigins,
  assertExpectedPrincipal,
  assertSafeMutation,
  requestIp,
  requestBrowser,
} from "./security";
import {
  mayManageAccount,
  requireOwner,
  requireRoles,
  sanitizeUser,
  type AccountRole,
  type AppUser,
  type Credentials,
} from "./policy";
import { IDLE_MS, localToken, sessionIsLocked } from "./sessions";
import { throttleAllowed } from "./store";
import {
  adminProcedure,
  ownerProcedure,
  protectedProcedure,
  router,
} from "../_core/trpc";
import type { TrpcContext } from "../_core/context";
import type { User } from "../../drizzle/schema";

const randomPassword = () => `${randomBytes(24).toString("base64url")}A1!`;
function request(headers: Record<string, string> = {}): Request {
  const values = Object.fromEntries(
    Object.entries({
      host: "localhost:8328",
      "content-type": "application/json",
      "x-atpos-request": "1",
      "x-atpos-user": "17",
      origin: "http://localhost:8328",
      ...headers,
    }).map(([key, value]) => [key.toLowerCase(), value])
  );
  return {
    headers: values,
    get: (key: string) => values[key.toLowerCase()],
    is: (type: string) => values["content-type"]?.split(";")[0] === type,
    socket: { remoteAddress: "127.0.0.1" },
    ip: "127.0.0.1",
    method: "POST",
  } as unknown as Request;
}
const now = new Date();
const legacy: User = {
  id: 17,
  openId: "local:testing",
  name: "Test",
  email: "legacy@example.invalid",
  loginMethod: "local",
  role: "user",
  createdAt: now,
  updatedAt: now,
  lastSignedIn: now,
};
const credentials: Credentials = {
  userId: 17,
  username: "test.employee",
  email: "test@example.invalid",
  passwordHash: randomBytes(32).toString("hex"),
  pinHash: randomBytes(32).toString("hex"),
  accountRole: "employee",
  accountStatus: "active",
  emailVerifiedAt: now,
  createdAt: now,
  updatedAt: now,
};
const user = sanitizeUser(legacy, credentials);
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("salted slow hashes and random secrets", () => {
  it("salts independently, verifies the original, and rejects another secret", async () => {
    const secret = randomPassword();
    const first = await hashSecret(secret);
    const second = await hashSecret(secret);
    expect(first).not.toBe(second);
    expect(first).not.toContain(secret);
    expect(await verifySecret(secret, first)).toBe(true);
    expect(await verifySecret(randomPassword(), first)).toBe(false);
  });
  it("fails closed on malformed and untrusted scrypt parameters", async () => {
    expect(await verifySecret("", "scrypt$2147483647$8$1$00$00")).toBe(false);
    expect(await verifySecret("", null)).toBe(false);
    expect(await verifyOrDummy(randomPassword())).toBe(false);
  });
  it("uses high-entropy opaque tokens and six-digit CSPRNG codes", () => {
    const first = newSessionToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newSessionToken()).not.toBe(first);
    expect(sha256(first)).toHaveLength(64);
    expect(newChallengeCode()).toMatch(/^\d{6}$/);
  });
});

describe("strict account input", () => {
  it("normalizes username and email, never accepts requested role", () => {
    const input = {
      name: "Test",
      username: " Test.Employee ",
      email: " TEST@EXAMPLE.INVALID ",
      password: randomPassword(),
    };
    expect(accountSchemas.register.parse(input)).toMatchObject({
      username: "test.employee",
      email: "test@example.invalid",
    });
    expect(
      accountSchemas.register.safeParse({ ...input, role: "owner" }).success
    ).toBe(false);
  });
  it("reserves the owner username and email on every public signup", () => {
    const input = {
      name: "Test",
      username: "test.employee",
      email: "test@example.invalid",
      password: randomPassword(),
    };
    expect(
      accountSchemas.register.safeParse({ ...input, username: " ATPOS.OWNER " })
        .success
    ).toBe(false);
    expect(
      accountSchemas.register.safeParse({
        ...input,
        email: OWNER_EMAIL.toUpperCase(),
      }).success
    ).toBe(false);
  });
  it.each(["aa", "a b", "User@Name", "أحمد", "a".repeat(41)])(
    "rejects invalid usernames: %s",
    username => {
      expect(
        accountSchemas.login.safeParse({ username, password: randomPassword() })
          .success
      ).toBe(false);
    }
  );
  it("rejects weak secrets, non-four-digit PIN, unexpected props, and missing branch", () => {
    expect(
      accountSchemas.login.parse({
        username: " PERSON@EXAMPLE.INVALID ",
        password: " secret ",
      })
    ).toEqual({ username: "person@example.invalid", password: " secret " });
    expect(
      accountSchemas.register.safeParse({
        name: "Test",
        username: "person@example.invalid",
        email: "person@example.invalid",
        password: randomPassword(),
      }).success
    ).toBe(false);
    expect(strongPassword.safeParse("a".repeat(12)).success).toBe(false);
    expect(
      accountSchemas.bootstrap.safeParse({
        password: randomPassword(),
        pin: "1".repeat(5),
      }).success
    ).toBe(false);
    expect(accountSchemas.empty.safeParse({ userId: 17 }).success).toBe(false);
    expect(
      accountSchemas.approve.safeParse({ userId: 18, role: "branch_manager" })
        .success
    ).toBe(false);
    expect(
      accountSchemas.approve.safeParse({ userId: 18, role: "general_manager" })
        .success
    ).toBe(true);
    expect(
      accountSchemas.approve.safeParse({ userId: 18, role: "owner" }).success
    ).toBe(false);
  });
});

describe("sanitized identity and team policy", () => {
  it("projects no hashes or tokens and preserves legacy ID", () => {
    expect(user).toMatchObject({
      id: legacy.id,
      email: credentials.email,
      hasPin: true,
      emailVerified: true,
      role: "user",
    });
    expect(Object.keys(user)).not.toContain("passwordHash");
    expect(Object.keys(user)).not.toContain("pinHash");
    expect(Object.keys(user)).not.toContain("tokenHash");
  });
  const roles: AccountRole[] = [
    "owner",
    "general_manager",
    "branch_manager",
    "employee",
  ];
  it.each(roles)("prevents %s changing the owner or self", role => {
    expect(
      mayManageAccount(
        { id: 1, accountRole: role },
        { id: 2, accountRole: "owner" }
      )
    ).toBe(false);
    expect(
      mayManageAccount(
        { id: 1, accountRole: role },
        { id: 1, accountRole: role }
      )
    ).toBe(false);
  });
  it("allows owner-only general grants and no ownership grants", () => {
    expect(
      mayManageAccount(
        { id: 1, accountRole: "owner" },
        { id: 2, accountRole: "employee" },
        "general_manager"
      )
    ).toBe(true);
    expect(
      mayManageAccount(
        { id: 1, accountRole: "general_manager" },
        { id: 2, accountRole: "employee" },
        "general_manager"
      )
    ).toBe(false);
    expect(
      mayManageAccount(
        { id: 1, accountRole: "general_manager" },
        { id: 2, accountRole: "general_manager" },
        "employee"
      )
    ).toBe(false);
    expect(
      mayManageAccount(
        { id: 1, accountRole: "general_manager" },
        { id: 2, accountRole: "employee" },
        "branch_manager"
      )
    ).toBe(true);
    expect(
      mayManageAccount(
        { id: 1, accountRole: "owner" },
        { id: 2, accountRole: "employee" },
        "owner"
      )
    ).toBe(false);
  });
  it("requires active status and explicit account role", () => {
    expect(() => requireOwner(user)).toThrow();
    expect(() =>
      requireRoles({ ...user, accountStatus: "pending" }, ["employee"])
    ).toThrow();
    expect(requireRoles(user, ["employee"])).toBe(user);
  });
});

describe("server idle lock and local token source", () => {
  it("locks at precisely five minutes without extending activity", () => {
    const time = Date.now();
    const session = { pinLocked: 0, lastActivity: new Date(time - IDLE_MS) };
    expect(sessionIsLocked(session, time - 1)).toBe(false);
    expect(sessionIsLocked(session, time)).toBe(true);
    expect(session.lastActivity.getTime()).toBe(time - IDLE_MS);
    expect(
      sessionIsLocked(
        { ...session, pinLocked: 1, lastActivity: new Date(time) },
        time
      )
    ).toBe(true);
  });
  it("ignores Preview bearer and token query, permits native bearer only explicitly", () => {
    const token = newSessionToken();
    expect(
      localToken(request({ authorization: `Bearer ${token}` }))
    ).toBeNull();
    expect(
      localToken(
        request({
          authorization: `Bearer ${token}`,
          "x-atpos-client": "native",
        })
      )
    ).toBe(token);
    expect(
      localToken(
        request({
          cookie: `atpos_session=${token}`,
          authorization: "Bearer untrusted",
        })
      )
    ).toBe(token);
    expect(localToken(request({ cookie: "atpos_session=invalid" }))).toBeNull();
  });
  it("enforces persisted-count boundaries without off-by-one", () => {
    expect(throttleAllowed(10, 10)).toBe(true);
    expect(throttleAllowed(11, 10)).toBe(false);
  });
});

describe("CSRF and trustworthy request metadata", () => {
  it("creates 256-bit host-only HttpOnly browser cookies, preserving valid cookies and replacing malformed ones", () => {
    const cookie = vi.fn();
    const first = requestBrowser(
      request({ cookie: "atpos_browser=not-a-token" }),
      { cookie } as never
    );
    const second = requestBrowser(request(), { cookie } as never);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
    expect(cookie).toHaveBeenCalledWith("atpos_browser", first, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/",
      maxAge: 30 * 24 * 60 * 60_000,
    });
    cookie.mockClear();
    expect(
      requestBrowser(
        request({
          cookie: `atpos_browser=${first}`,
          "x-forwarded-for": "untrusted",
        }),
        { cookie } as never
      )
    ).toBe(first);
    expect(cookie).not.toHaveBeenCalled();
  });
  it.each([
    "",
    "0",
    "-17",
    "17.0",
    "1e1",
    "017",
    " 17",
    "17, 17",
    "9007199254740993",
    "18",
  ])(
    "rejects a missing, malformed, unsafe, or different expected principal: %s",
    expected => {
      expect(() =>
        assertExpectedPrincipal(request({ "X-ATPOS-User": expected }), 17)
      ).toThrow(expect.objectContaining({ status: 409 }));
    }
  );
  it("accepts an exact positive integer only as consistency binding, not as authentication", () => {
    expect(() => assertExpectedPrincipal(request(), 17)).not.toThrow();
    expect(() => assertExpectedPrincipal(request(), -1)).toThrow();
    expect(() => assertExpectedPrincipal(request(), Number.NaN)).toThrow();
    expect(() =>
      assertExpectedPrincipal(request({ "X-ATPOS-Client": "native" }), 17)
    ).not.toThrow();
    expect(() =>
      assertExpectedPrincipal(
        request({ "X-ATPOS-Client": "native", "X-ATPOS-User": "" }),
        17
      )
    ).toThrow();
  });
  it("permits matching origin and required JSON custom header", () => {
    expect(() => assertSafeMutation(request())).not.toThrow();
    expect(() =>
      assertSafeMutation(request({ "sec-fetch-site": "cross-site" }))
    ).toThrow();
    expect(() =>
      assertSafeMutation(request({ origin: "https://attacker.invalid" }))
    ).toThrow();
    expect(() =>
      assertSafeMutation(request({ "x-atpos-request": "" }))
    ).toThrow();
    expect(() =>
      assertSafeMutation(request({ "content-type": "text/plain" }))
    ).toThrow();
  });
  it("requires browser Origin; explicit native clients may omit it", () => {
    expect(() => assertSafeMutation(request({ origin: "" }))).toThrow();
    expect(() =>
      assertSafeMutation(request({ origin: "", "x-atpos-client": "native" }))
    ).not.toThrow();
    expect(() =>
      assertSafeMutation(
        request({ origin: "null", "x-atpos-client": "native" })
      )
    ).toThrow();
  });
  it("uses explicit public origin behind a proxy, ignores arbitrary forwarding", () => {
    vi.stubEnv("ATPOS_PUBLIC_ORIGIN", "https://pos.example.invalid");
    expect(() =>
      assertSafeMutation(
        request({
          origin: "https://pos.example.invalid",
          "x-forwarded-host": "attacker.invalid",
        })
      )
    ).not.toThrow();
    expect(() =>
      assertSafeMutation(
        request({
          origin: "https://attacker.invalid",
          "x-forwarded-host": "attacker.invalid",
        })
      )
    ).toThrow();
  });
  it("allows the published app origin and anchored Preview with configured origins", () => {
    vi.stubEnv("ATPOS_PUBLIC_ORIGIN", "https://pos.example.invalid");
    expect(() =>
      assertSafeMutation(
        request({ origin: "https://branchpos-ramusfwc.manus.space" })
      )
    ).not.toThrow();
    expect(() =>
      assertSafeMutation(
        request({
          origin: "https://8328-example.sg2.manus.computer",
          "x-forwarded-host": "8328-example.sg2.manus.computer",
        })
      )
    ).not.toThrow();
    expect(() =>
      assertSafeMutation(
        request({
          origin: "https://attacker.invalid",
          "x-forwarded-host": "attacker.invalid",
        })
      )
    ).toThrow();
  });
  it("supports only anchored Preview forwarding and rejects suffix tricks", () => {
    expect(
      allowedRequestOrigins(
        request({ "x-forwarded-host": "8328-example.sg2.manus.computer" })
      ).has("https://8328-example.sg2.manus.computer")
    ).toBe(true);
    expect(
      allowedRequestOrigins(
        request({
          "x-forwarded-host":
            "8328-example.sg2.manus.computer.attacker.invalid",
        })
      ).has("https://8328-example.sg2.manus.computer.attacker.invalid")
    ).toBe(false);
    expect(
      allowedRequestOrigins(
        request({ "x-forwarded-host": "trusted.invalid,attacker.invalid" })
      ).has("https://attacker.invalid")
    ).toBe(false);
    expect(requestIp(request({ "x-forwarded-for": "1.2.3.4" }))).toBe(
      "127.0.0.1"
    );
  });
});

describe("protected/admin/owner local gates", () => {
  const testRouter = router({
    read: protectedProcedure.query(() => true),
    write: protectedProcedure.mutation(() => true),
    admin: adminProcedure.query(() => true),
    owner: ownerProcedure.query(() => true),
  });
  function context(overrides: Partial<TrpcContext> = {}): TrpcContext {
    return {
      req: request(),
      res: {} as TrpcContext["res"],
      user,
      localAuth: {
        hasSession: true,
        locked: false,
        accountStatus: "active",
        sessionId: 1,
      },
      ...overrides,
    };
  }
  it("rejects missing/stale expected principals on every real authenticated read and write", async () => {
    for (const expected of ["", "18", "17.0", "17, 17"]) {
      const caller = testRouter.createCaller(
        context({
          user: { ...user, accountRole: "owner" },
          req: request({ "X-ATPOS-User": expected }),
        })
      );
      for (const operation of [
        caller.read,
        caller.write,
        caller.admin,
        caller.owner,
      ]) {
        await expect(operation()).rejects.toMatchObject({
          code: "UNAUTHORIZED",
        });
      }
    }
  });
  it("does not make the expected header an authentication grant", async () => {
    await expect(
      testRouter.createCaller(context({ user: null })).read()
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(testRouter.createCaller(context()).read()).resolves.toBe(true);
  });
  it("preserves historical unit fixtures without real localAuth metadata", async () => {
    await expect(
      testRouter
        .createCaller(
          context({
            localAuth: undefined,
            req: request({ "X-ATPOS-User": "" }),
          })
        )
        .read()
    ).resolves.toBe(true);
  });
  it("denies all protected and admin access when locked, pending, or sessionless", async () => {
    for (const localAuth of [
      { hasSession: true, locked: true, accountStatus: "active", sessionId: 1 },
      {
        hasSession: true,
        locked: false,
        accountStatus: "pending",
        sessionId: 1,
      },
      {
        hasSession: false,
        locked: false,
        accountStatus: null,
        sessionId: null,
      },
    ] as NonNullable<TrpcContext["localAuth"]>[]) {
      const caller = testRouter.createCaller(
        context({
          user: { ...user, role: "admin", accountRole: "owner" },
          localAuth,
        })
      );
      await expect(caller.read()).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });
      await expect(caller.admin()).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });
      await expect(caller.owner()).rejects.toMatchObject({
        code: "UNAUTHORIZED",
      });
    }
  });
  it("requires PIN setup even for owner and applies CSRF to domain mutations", async () => {
    await expect(
      testRouter
        .createCaller(
          context({ user: { ...user, accountRole: "owner", hasPin: false } })
        )
        .owner()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      testRouter
        .createCaller(
          context({ req: request({ origin: "https://attacker.invalid" }) })
        )
        .write()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(testRouter.createCaller(context()).write()).resolves.toBe(
      true
    );
  });
  it("uses accountRole rather than legacy admin and reserves owner operations", async () => {
    await expect(
      testRouter
        .createCaller(context({ user: { ...user, role: "admin" } }))
        .admin()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      testRouter
        .createCaller(
          context({ user: { ...user, accountRole: "general_manager" } })
        )
        .admin()
    ).resolves.toBe(true);
    await expect(
      testRouter
        .createCaller(
          context({ user: { ...user, accountRole: "general_manager" } })
        )
        .owner()
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      testRouter
        .createCaller(context({ user: { ...user, accountRole: "owner" } }))
        .owner()
    ).resolves.toBe(true);
  });
});
