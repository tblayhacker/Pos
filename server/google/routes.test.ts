import express from "express";
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
vi.mock("../account/store", () => ({ consumeThrottle: vi.fn() }));
vi.mock("./store", () => ({
  createGoogleFlow: vi.fn(),
  consumeGoogleFlow: vi.fn(),
  loginExistingGoogleAccount: vi.fn(),
}));
vi.mock("./provider", async original => ({
  ...(await original<typeof import("./provider")>()),
  exchangeGoogleCode: vi.fn(),
}));
import { createGoogleRouter } from "./routes";
import {
  consumeGoogleFlow,
  createGoogleFlow,
  loginExistingGoogleAccount,
} from "./store";
import { exchangeGoogleCode } from "./provider";
import { consumeThrottle } from "../account/store";
import { AccountError } from "../account/security";
let server: Server, base: string;
const origin = "https://branchpos-ramusfwc.manus.space";
const state = randomBytes(32).toString("base64url");
const browser = randomBytes(32).toString("base64url");
const token = randomBytes(32).toString("base64url");
const flow = {
  state,
  nonce: randomBytes(32).toString("base64url"),
  codeVerifier: randomBytes(32).toString("base64url"),
};
const identity = { email: "member@example.com", subject: "stable-google-sub" };
beforeAll(async () => {
  const app = express();
  app.use("/api/google", createGoogleRouter());
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  base = `http://127.0.0.1:${address.port}/api/google`;
});
afterAll(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    )
);
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ATPOS_GOOGLE_CLIENT_ID", "123-test.apps.googleusercontent.com");
  vi.stubEnv("ATPOS_GOOGLE_CLIENT_SECRET", "fake-secret-only-in-tests");
  vi.stubEnv("ATPOS_GOOGLE_REDIRECT_URI", "");
  vi.mocked(createGoogleFlow).mockResolvedValue(flow);
  vi.mocked(consumeGoogleFlow).mockResolvedValue(flow);
  vi.mocked(exchangeGoogleCode).mockResolvedValue(identity);
  vi.mocked(loginExistingGoogleAccount).mockResolvedValue({
    token,
    id: 1,
    user: { id: 17 } as never,
  });
});
function post(body: unknown = {}, headers: Record<string, string> = {}) {
  return fetch(`${base}/start`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-ATPOS-Request": "1",
      Origin: origin,
      ...headers,
    },
    body: JSON.stringify(body),
    redirect: "manual",
  });
}
function callback(
  query: string,
  cookie = `__Host-atpos_google_flow=${browser}`
) {
  return fetch(`${base}/callback?${query}`, {
    headers: { Cookie: cookie },
    redirect: "manual",
  });
}
describe("Google login REST contract", () => {
  it("reports actual configuration without disclosing credentials", async () => {
    const response = await fetch(`${base}/status`);
    expect(await response.json()).toEqual({
      configured: true,
      authOrigin: origin,
    });
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_SECRET", "");
    expect(await (await fetch(`${base}/status`)).json()).toEqual({
      configured: false,
      authOrigin: origin,
    });
    expect((await post()).status).toBe(503);
    expect(createGoogleFlow).not.toHaveBeenCalled();
  });
  it("rejects cross-site, missing custom header, and unexpected data", async () => {
    expect(
      (await post({}, { Origin: "https://attacker.invalid" })).status
    ).toBe(403);
    expect((await post({}, { "X-ATPOS-Request": "" })).status).toBe(403);
    expect((await post({ role: "owner" })).status).toBe(400);
    expect(createGoogleFlow).not.toHaveBeenCalled();
  });
  it("uses only bound browser flow cookie and returns Google auth URL, not tokens", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain("__Host-atpos_google_flow=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    const data = await response.json();
    expect(new URL(data.authorizationUrl).searchParams.get("state")).toBe(
      state
    );
    expect(Object.keys(data)).toEqual(["authorizationUrl"]);
    expect(consumeThrottle).toHaveBeenCalledTimes(1);
  });
  it("missing cookie or malformed callback never contacts Google or issues a session", async () => {
    const response = await callback(`state=${state}&code=test`, "");
    expect(response.headers.get("location")).toBe(
      "/login?google_error=expired"
    );
    expect(
      (await callback("state=bad&code=test")).headers.get("location")
    ).toBe("/login?google_error=expired");
    expect(exchangeGoogleCode).not.toHaveBeenCalled();
    expect(loginExistingGoogleAccount).not.toHaveBeenCalled();
  });
  it("consumes state before exchange, sets isolated POS cookie, redirects to a fixed local path", async () => {
    const response = await callback(`state=${state}&code=test`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/");
    expect(consumeGoogleFlow).toHaveBeenCalledWith(state, browser);
    expect(exchangeGoogleCode).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: "123-test.apps.googleusercontent.com",
      }),
      "test",
      flow.codeVerifier,
      flow.nonce
    );
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain(`atpos_session=${token}`);
    expect(cookie).toContain("SameSite=None");
    expect(cookie).toContain("Secure");
    expect(await response.text()).not.toContain(token);
    expect(
      vi.mocked(consumeGoogleFlow).mock.invocationCallOrder[0]
    ).toBeLessThan(vi.mocked(exchangeGoogleCode).mock.invocationCallOrder[0]);
  });
  it("expired/replayed state and rejected local account cannot issue a POS cookie", async () => {
    vi.mocked(consumeGoogleFlow).mockRejectedValueOnce(
      new AccountError(403, "expired")
    );
    const expired = await callback(`state=${state}&code=test`);
    expect(expired.headers.get("location")).toBe("/login?google_error=denied");
    expect(exchangeGoogleCode).not.toHaveBeenCalled();
    vi.mocked(loginExistingGoogleAccount).mockRejectedValueOnce(
      new AccountError(403, "suspended")
    );
    const denied = await callback(`state=${state}&code=test`);
    expect(denied.headers.get("location")).toBe("/login?google_error=denied");
    expect(denied.headers.get("set-cookie")).not.toContain("atpos_session=");
  });
  it("cancellation consumes the state without token exchange; arbitrary redirects are rejected", async () => {
    expect(
      (await callback(`state=${state}&error=access_denied`)).headers.get(
        "location"
      )
    ).toBe("/login?google_error=denied");
    expect(consumeGoogleFlow).toHaveBeenCalled();
    expect(exchangeGoogleCode).not.toHaveBeenCalled();
    expect(
      (
        await callback(`state=${state}&code=test&next=https://attacker.invalid`)
      ).headers.get("location")
    ).toBe("/login?google_error=expired");
  });
});
