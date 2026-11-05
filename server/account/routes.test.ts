import express from "express";
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("./service", () => ({
  eligibleBootstrapIdentity: vi.fn(),
  bootstrapOwner: vi.fn(),
  registerAccount: vi.fn(),
  loginAccount: vi.fn(),
  canonicalLoginIdentifier: vi.fn(),
  logoutSession: vi.fn(),
  requestRecovery: vi.fn(),
  completeRecovery: vi.fn(),
  requestEmailVerification: vi.fn(),
  confirmEmail: vi.fn(),
  lockSession: vi.fn(),
  touchActivity: vi.fn(),
  unlockSession: vi.fn(),
  setPin: vi.fn(),
  changePassword: vi.fn(),
  listTeam: vi.fn(),
  manageTeam: vi.fn(),
}));
vi.mock("./store", () => ({
  consumeThrottle: vi.fn(),
  accountDatabase: vi.fn(() => {
    throw new Error("No database in route tests");
  }),
}));
vi.mock("./sessions", async importOriginal => {
  const actual = await importOriginal<typeof import("./sessions")>();
  return { ...actual, readLocalSession: vi.fn() };
});
vi.mock("./mailer", () => ({ mailConfigured: vi.fn(() => false) }));

import { createAccountRouter } from "./routes";
import * as service from "./service";
import { AccountError } from "./security";
import { readLocalSession } from "./sessions";
import type { LocalSession } from "./sessions";
import { consumeThrottle } from "./store";

let server: Server;
let base: string;
const token = randomBytes(32).toString("base64url");
const password = () => `${randomBytes(24).toString("base64url")}A1!`;
const user = {
  id: 17,
  name: "Test",
  accountRole: "owner",
  accountStatus: "active",
  hasPin: true,
};
const local = {
  user,
  credentials: { emailVerifiedAt: new Date() },
  session: { id: 1 },
  locked: false,
} as LocalSession;
async function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-ATPOS-Request": "1",
      "X-ATPOS-Client": "native",
      "X-ATPOS-User": String(user.id),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
beforeAll(async () => {
  const app = express();
  app.use("/api/account", createAccountRouter());
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No test address");
  base = `http://127.0.0.1:${address.port}/api/account`;
});
afterAll(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    )
);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readLocalSession).mockResolvedValue(null);
  vi.mocked(service.eligibleBootstrapIdentity).mockResolvedValue(null);
  vi.mocked(service.canonicalLoginIdentifier).mockImplementation(
    async identifier => identifier
  );
  vi.mocked(consumeThrottle).mockResolvedValue([]);
});

describe("account REST contract", () => {
  it("accepts email and username aliases with one canonical account budget and preserves session headers", async () => {
    vi.mocked(service.canonicalLoginIdentifier).mockResolvedValue(
      "test.employee"
    );
    vi.mocked(service.loginAccount).mockResolvedValue({
      user,
      token,
      id: 1,
    } as never);
    const browser = randomBytes(32).toString("base64url");
    for (const username of [" Test.Employee ", " EMPLOYEE@EXAMPLE.INVALID "]) {
      const response = await post(
        "/login",
        { username, password: password() },
        {
          Cookie: `atpos_browser=${browser}`,
          "X-Forwarded-For": "1.2.3.4",
        }
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ user, locked: false });
      expect(response.headers.get("set-cookie")).toMatch(
        /atpos_session=.*HttpOnly.*Secure.*SameSite=None/
      );
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(consumeThrottle).toHaveBeenLastCalledWith("login", [
        { scope: "identifier", value: "test.employee", limit: 10 },
        { scope: "browser", value: browser, limit: 60 },
      ]);
    }
  });
  it("gives clients behind the same proxy independent browser buckets, ignoring spoofed IPs", async () => {
    vi.mocked(service.loginAccount).mockResolvedValue({
      user,
      token,
      id: 1,
    } as never);
    const first = await fetch(`${base}/status`);
    const second = await fetch(`${base}/status`);
    const cookieA = first.headers.get("set-cookie")!.split(";")[0];
    const cookieB = second.headers.get("set-cookie")!.split(";")[0];
    expect(cookieA).not.toBe(cookieB);
    expect(first.headers.get("set-cookie")).toMatch(
      /HttpOnly.*Secure.*SameSite=None/
    );
    await post(
      "/login",
      { username: "test.first", password: password() },
      { Cookie: cookieA }
    );
    await post(
      "/login",
      { username: "test.second", password: password() },
      { Cookie: cookieB, "X-Forwarded-For": "7.8.9.10" }
    );
    const calls = vi.mocked(consumeThrottle).mock.calls;
    expect(calls[0][1][1].scope).toBe("browser");
    expect(calls[0][1][1].value).not.toBe(calls[1][1][1].value);
    expect(
      calls.flatMap(call => call[1]).some(scope => scope.scope === "ip")
    ).toBe(false);
  });
  it("returns precise Retry-After with private error headers and no authenticated cookie", async () => {
    vi.mocked(consumeThrottle).mockRejectedValueOnce(
      new AccountError(429, "محاولات كثيرة", 137)
    );
    const response = await post("/login", {
      username: "unknown@example.invalid",
      password: password(),
    });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("137");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("set-cookie")).not.toContain("atpos_session=");
    expect(await response.json()).toEqual({
      error: "محاولات كثيرة",
      retryAfterSeconds: 137,
    });
    expect(service.loginAccount).not.toHaveBeenCalled();
  });
  it("requires the expected principal on every private account mutation, including native calls", async () => {
    vi.mocked(readLocalSession).mockResolvedValue(local);
    const authenticated: [string, unknown][] = [
      ["/logout", {}],
      ["/verify-email/request", {}],
      ["/verify-email/confirm", { code: "1".repeat(6) }],
      ["/lock", {}],
      ["/activity", {}],
      ["/unlock", { pin: "1".repeat(4) }],
      ["/pin", { password: password(), pin: "1".repeat(4) }],
      ["/password", { currentPassword: password(), newPassword: password() }],
      ["/team/approve", { userId: 18, role: "employee", branchId: 1 }],
      ["/team/suspend", { userId: 18 }],
    ];
    for (const [path, body] of authenticated) {
      for (const expected of ["", "18", "17.0"]) {
        const response = await post(path, body, { "X-ATPOS-User": expected });
        expect(response.status, `${path} principal ${expected}`).toBe(409);
        expect(response.headers.get("set-cookie")).toBeNull();
      }
    }
    for (const operation of [
      service.logoutSession,
      service.requestEmailVerification,
      service.confirmEmail,
      service.lockSession,
      service.touchActivity,
      service.unlockSession,
      service.setPin,
      service.changePassword,
      service.manageTeam,
    ])
      expect(operation).not.toHaveBeenCalled();
  });
  it("binds team reads to the expected principal but leaves status unbound to detect a switch", async () => {
    vi.mocked(readLocalSession).mockResolvedValue(local);
    expect((await fetch(`${base}/team`)).status).toBe(409);
    expect(
      (await fetch(`${base}/team`, { headers: { "X-ATPOS-User": "18" } }))
        .status
    ).toBe(409);
    expect(service.listTeam).not.toHaveBeenCalled();
    vi.mocked(service.listTeam).mockResolvedValue([]);
    expect(
      (
        await fetch(`${base}/team`, {
          headers: { "X-ATPOS-User": String(user.id) },
        })
      ).status
    ).toBe(200);
    expect(service.listTeam).toHaveBeenCalledWith(user);
    const status = await fetch(`${base}/status`, {
      headers: { "X-ATPOS-User": "18" },
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ user });
  });
  it("projects only the sanitized assigned branch fields supplied by local sessions", async () => {
    vi.mocked(readLocalSession).mockResolvedValue({
      ...local,
      user: {
        ...local.user,
        accountRole: "employee",
        branchId: 3,
        branchName: "فرع الاختبار",
      },
    });
    const response = await fetch(`${base}/status`);
    expect(await response.json()).toMatchObject({
      user: { id: user.id, branchId: 3, branchName: "فرع الاختبار" },
    });
  });
  it("returns anonymous status without exposing a legacy identity", async () => {
    const response = await fetch(`${base}/status`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      user: null,
      locked: false,
      hasSession: false,
      canBootstrapOwner: false,
      mailConfigured: false,
      pinLength: 4,
      idleMinutes: 5,
    });
  });
  it("shows only bootstrap eligibility, never creates the owner in GET status", async () => {
    vi.mocked(service.eligibleBootstrapIdentity).mockResolvedValue({
      id: 17,
    } as never);
    const response = await fetch(`${base}/status`);
    expect(await response.json()).toMatchObject({
      user: null,
      canBootstrapOwner: true,
      hasSession: false,
    });
    expect(service.bootstrapOwner).not.toHaveBeenCalled();
  });
  it("denies unverified owner bootstrap without creating credentials", async () => {
    const response = await post("/bootstrap", { password: password() });
    expect(response.status).toBe(403);
    expect(service.bootstrapOwner).not.toHaveBeenCalled();
  });
  it("bootstraps verified original ID with a secure isolated cookie and no response token", async () => {
    const legacy = { id: 17 } as never;
    vi.mocked(service.eligibleBootstrapIdentity).mockResolvedValue(legacy);
    vi.mocked(service.bootstrapOwner).mockResolvedValue({
      user,
      token,
      id: 1,
    } as never);
    const response = await post("/bootstrap", { password: password() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user });
    expect(response.headers.get("set-cookie")).toContain("atpos_session=");
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/);
    expect(response.headers.get("set-cookie")).toMatch(/Secure/);
    expect(response.headers.get("set-cookie")).toMatch(/SameSite=None/);
    expect(service.bootstrapOwner).toHaveBeenCalledWith(
      legacy,
      expect.any(String),
      undefined
    );
  });
  it("requires separate explicit native token-return opt-in", async () => {
    vi.mocked(service.loginAccount).mockResolvedValue({
      user,
      token,
      id: 1,
    } as never);
    const ordinary = await post("/login", {
      username: "test.owner",
      password: password(),
    });
    expect(await ordinary.json()).toEqual({ user, locked: false });
    const native = await post(
      "/login",
      { username: "test.owner", password: password() },
      { "X-ATPOS-Return-Token": "1" }
    );
    expect(await native.json()).toEqual({ user, locked: false, token });
  });
  it("rejects unexpected fields, URL tokens, missing CSRF headers, and oversized bodies", async () => {
    expect(
      (
        await post("/login", {
          username: "test.owner",
          password: password(),
          role: "owner",
        })
      ).status
    ).toBe(400);
    expect(
      (
        await post("/login?token=untrusted", {
          username: "test.owner",
          password: password(),
        })
      ).status
    ).toBe(400);
    expect((await post("/logout", {}, { "X-ATPOS-Request": "" })).status).toBe(
      403
    );
    expect(
      (
        await post("/login", {
          username: "test.owner",
          password: "x".repeat(9000),
        })
      ).status
    ).toBe(413);
    expect(service.loginAccount).not.toHaveBeenCalled();
  });
  it("keeps a locked user available to the lockscreen, not to team operations", async () => {
    vi.mocked(readLocalSession).mockResolvedValue({ ...local, locked: true });
    const status = await fetch(`${base}/status`);
    expect(await status.json()).toMatchObject({
      user,
      locked: true,
      hasSession: true,
    });
    expect(
      (
        await fetch(`${base}/team`, {
          headers: { "X-ATPOS-User": String(user.id) },
        })
      ).status
    ).toBe(423);
    expect(service.listTeam).not.toHaveBeenCalled();
  });
  it("allows pending email verification but not team/domain administration", async () => {
    vi.mocked(readLocalSession).mockResolvedValue({
      ...local,
      user: {
        ...local.user,
        accountRole: "employee",
        accountStatus: "pending",
      },
    });
    vi.mocked(service.requestEmailVerification).mockResolvedValue({
      message: "generic",
    });
    expect((await post("/verify-email/request", {})).status).toBe(200);
    expect(
      (
        await fetch(`${base}/team`, {
          headers: { "X-ATPOS-User": String(user.id) },
        })
      ).status
    ).toBe(403);
    expect(service.listTeam).not.toHaveBeenCalled();
  });
  it("revokes the actual session and clears only the local account cookie", async () => {
    vi.mocked(readLocalSession).mockResolvedValue(local);
    const response = await post("/logout", {});
    expect(await response.json()).toEqual({ success: true });
    expect(service.logoutSession).toHaveBeenCalledWith(local);
    expect(response.headers.get("set-cookie")).toContain("atpos_session=");
  });
  it("clears the cookie when PIN failures require full reauthentication", async () => {
    vi.mocked(readLocalSession).mockResolvedValue({ ...local, locked: true });
    vi.mocked(service.unlockSession).mockResolvedValue({
      success: false,
      reauthRequired: true,
    });
    const response = await post("/unlock", { pin: "0".repeat(4) });
    expect(await response.json()).toEqual({
      success: false,
      reauthRequired: true,
    });
    expect(response.headers.get("set-cookie")).toContain("atpos_session=");
  });
  it("does not renew activity from status polling, only explicit activity", async () => {
    vi.mocked(readLocalSession).mockResolvedValue(local);
    await fetch(`${base}/status`);
    expect(service.touchActivity).not.toHaveBeenCalled();
    vi.mocked(service.touchActivity).mockResolvedValue({ success: true });
    expect((await post("/activity", {})).status).toBe(200);
    expect(service.touchActivity).toHaveBeenCalledWith(local);
  });
  it("returns actionable 503 for unconfigured recovery mail without a fake sent claim", async () => {
    vi.mocked(service.requestRecovery).mockRejectedValue(
      new AccountError(503, "البريد غير مهيأ")
    );
    const response = await post("/recovery", {
      email: "unknown@example.invalid",
      purpose: "password",
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "البريد غير مهيأ" });
  });
  it("never serializes unexpected database/provider exceptions", async () => {
    vi.mocked(service.loginAccount).mockRejectedValue(
      new Error(`sensitive-internal-${token}`)
    );
    const response = await post("/login", {
      username: "test.owner",
      password: password(),
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(token);
  });
});
