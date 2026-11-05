import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AccountApiError,
  accountApi,
  formatRetryCountdown,
  retrySecondsRemaining,
  validateNewPassword,
} from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("account frontend contract", () => {
  it("carries email using the backward-compatible username field", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await accountApi.login({
      username: "person@example.invalid",
      password: "not-stored",
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      username: "person@example.invalid",
      password: "not-stored",
    });
  });
  it("uses precise server remaining time for 429, never a new hard-coded 15 minutes", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: "محاولات كثيرة", retryAfterSeconds: 900 }),
            { status: 429, headers: { "Retry-After": "137" } }
          )
        )
    );
    const error = await accountApi
      .login({ username: "test", password: "not-stored" })
      .catch(error => error);
    expect(error).toBeInstanceOf(AccountApiError);
    expect(error.retryAfterSeconds).toBe(137);
    expect(error.requiresLogin).toBe(false);
    const deadline = 100_000 + error.retryAfterSeconds * 1000;
    expect(retrySecondsRemaining(deadline, 100_000)).toBe(137);
    expect(retrySecondsRemaining(deadline, deadline - 1)).toBe(1);
    expect(retrySecondsRemaining(deadline, deadline)).toBe(0);
    expect(retrySecondsRemaining(deadline, deadline + 60_000)).toBe(0);
    expect(formatRetryCountdown(137)).toBe(
      "يمكنك إعادة المحاولة بعد ٢ دقيقة و١٧ ثانية"
    );
  });
  it("uses the JSON fallback only for valid positive retry seconds", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ error: "محاولات كثيرة", retryAfterSeconds: 61 }),
            { status: 429 }
          )
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    const error = await accountApi.activity().catch(error => error);
    expect(error.retryAfterSeconds).toBe(61);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "محاولات كثيرة", retryAfterSeconds: "900" }),
        { status: 429 }
      )
    );
    expect(
      (await accountApi.activity().catch(error => error)).retryAfterSeconds
    ).toBeUndefined();
  });
  it("matches server password minimum, strength, passphrase and maximum", () => {
    expect(validateNewPassword("short")).not.toBeNull();
    expect(validateNewPassword("aaaaaaaaaaaa")).not.toBeNull();
    expect(validateNewPassword("ordinarypassword")).not.toBeNull();
    expect(validateNewPassword("A!7mixed-phrase")).toBeNull();
    expect(
      validateNewPassword("a diverse and long personal phrase")
    ).toBeNull();
    expect(validateNewPassword("A!7".repeat(50))).not.toBeNull();
    expect(validateNewPassword("A!7mixed-phrase", "different")).not.toBeNull();
  });

  it("uses same-origin credentials and the required safe mutation header", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ message: "ok" }), { status: 200 })
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("sessionStorage", { getItem: () => "legacy-test-token" });
    await accountApi.login({ username: "someone", password: "not-stored" });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/account/login");
    expect(options.credentials).toBe("include");
    expect(options.headers["Content-Type"]).toBe("application/json");
    expect(options.headers["X-ATPOS-Request"]).toBe("1");
    expect(options.headers.Authorization).toBeUndefined();
  });

  it("attaches legacy identity ONLY to status and bootstrap", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response("{}", { status: 200 }))
      );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("sessionStorage", { getItem: () => "legacy-test-token" });
    await accountApi.status();
    await accountApi.bootstrap({ password: "never-prefilled" });
    await accountApi.activity();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      "Bearer legacy-test-token"
    );
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe(
      "Bearer legacy-test-token"
    );
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBeUndefined();
  });

  it("does not treat a wrong PIN 401 as an immediate full-login requirement", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "رمز PIN غير صحيح" }), {
          status: 401,
        })
      )
    );
    const error = await accountApi
      .unlock({ pin: "1234" })
      .catch(error => error);
    expect(error).toBeInstanceOf(AccountApiError);
    expect(error.requiresLogin).toBe(false);
  });

  it("never treats server fifth-attempt revocation as a successful unlock", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ success: false, reauthRequired: true }),
            { status: 200 }
          )
        )
    );
    const error = await accountApi
      .unlock({ pin: "1234" })
      .catch(error => error);
    expect(error).toBeInstanceOf(AccountApiError);
    expect(error.requiresLogin).toBe(true);
  });

  it("reports network failure without pretending the request succeeded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const error = await accountApi.activity().catch(error => error);
    expect(error).toBeInstanceOf(AccountApiError);
    expect(error.status).toBe(0);
  });
});
