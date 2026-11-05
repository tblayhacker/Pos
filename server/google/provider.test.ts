import { afterEach, describe, expect, it, vi } from "vitest";
import {
  codeChallenge,
  googleAuthorizationUrl,
  googleConfig,
  googleIdentityFromClaims,
  randomFlowSecret,
} from "./provider";
import { mayLinkGoogle } from "./store";

afterEach(() => vi.unstubAllEnvs());
const clientId = "123456-test.apps.googleusercontent.com";
const identity = { subject: "google-account-123", email: "owner@example.com" };
describe("Google code flow configuration", () => {
  it("stays unconfigured without credentials; rejects unsafe redirects", () => {
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_ID", "");
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_SECRET", "");
    expect(googleConfig()).toBeNull();
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_ID", clientId);
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_SECRET", "test-not-a-real-secret");
    for (const redirect of [
      "http://attacker.invalid/api/google/callback",
      "https://site.test/api/google/callback?next=evil",
      "https://user:pass@site.test/api/google/callback",
      "https://site.test/other",
    ]) {
      vi.stubEnv("ATPOS_GOOGLE_REDIRECT_URI", redirect);
      expect(googleConfig()).toBeNull();
    }
  });
  it("uses explicit callback with state nonce PKCE and minimal scopes", () => {
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_ID", clientId);
    vi.stubEnv("ATPOS_GOOGLE_CLIENT_SECRET", "test-not-a-real-secret");
    vi.stubEnv("ATPOS_GOOGLE_REDIRECT_URI", "");
    const config = googleConfig()!;
    const state = randomFlowSecret(),
      nonce = randomFlowSecret(),
      codeVerifier = randomFlowSecret();
    expect(state).toHaveLength(43);
    expect(state).not.toBe(nonce);
    const url = new URL(
      googleAuthorizationUrl(config, { state, nonce, codeVerifier })
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe("openid email");
    expect(url.searchParams.get("state")).toBe(state);
    expect(url.searchParams.get("nonce")).toBe(nonce);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(
      codeChallenge(codeVerifier)
    );
    expect(url.searchParams.get("access_type")).toBe("online");
    expect(url.href).not.toContain("test-not-a-real-secret");
  });
});
describe("Google verified identity to existing POS account", () => {
  const claims = {
    sub: identity.subject,
    email: identity.email.toUpperCase(),
    email_verified: true,
    nonce: "expected",
    iat: 1,
    exp: 2,
  };
  it("normalizes the verified email only after signature checks", () => {
    expect(googleIdentityFromClaims(claims, "expected", clientId)).toEqual(
      identity
    );
  });
  it.each([
    { ...claims, email_verified: false },
    { ...claims, email_verified: "true" },
    { ...claims, email: "bad" },
    { ...claims, nonce: "other" },
    { ...claims, azp: "different-client" },
    { ...claims, exp: undefined },
    { ...claims, sub: "" },
  ])("rejects incomplete/unverified identity", payload => {
    expect(() =>
      googleIdentityFromClaims(payload, "expected", clientId)
    ).toThrow();
  });
  const credentials = {
    email: identity.email,
    accountStatus: "active",
    emailVerifiedAt: new Date(),
  };
  it("requires existing active account and both verified emails, never trusts a requested role", () => {
    expect(mayLinkGoogle(undefined, identity)).toBe(false);
    expect(mayLinkGoogle(credentials, identity)).toBe(true);
    expect(
      mayLinkGoogle({ ...credentials, accountStatus: "pending" }, identity)
    ).toBe(false);
    expect(
      mayLinkGoogle({ ...credentials, accountStatus: "suspended" }, identity)
    ).toBe(false);
    expect(
      mayLinkGoogle({ ...credentials, emailVerifiedAt: null }, identity)
    ).toBe(false);
    expect(
      mayLinkGoogle({ ...credentials, email: "another@example.com" }, identity)
    ).toBe(false);
  });
  it("pins the Google stable subject instead of relinking by email", () => {
    expect(mayLinkGoogle(credentials, identity, identity.subject)).toBe(true);
    expect(mayLinkGoogle(credentials, identity, "another-google-account")).toBe(
      false
    );
  });
});
