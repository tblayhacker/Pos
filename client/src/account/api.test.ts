import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountApiError, accountApi, validateNewPassword } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("account frontend contract", () => {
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
      vi
        .fn()
        .mockResolvedValue(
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
