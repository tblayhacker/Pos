import { randomBytes, createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";
import { AccountError } from "../account/security";

export const DEFAULT_GOOGLE_REDIRECT =
  "https://branchpos-ramusfwc.manus.space/api/google/callback";
export const GOOGLE_FLOW_MS = 10 * 60_000;
const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  {
    timeoutDuration: 10_000,
    cooldownDuration: 30_000,
  }
);
export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authOrigin: string;
};
export type GoogleIdentity = { subject: string; email: string };
export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.ATPOS_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.ATPOS_GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri =
    process.env.ATPOS_GOOGLE_REDIRECT_URI?.trim() || DEFAULT_GOOGLE_REDIRECT;
  if (
    !clientId ||
    !clientSecret ||
    !/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)
  )
    return null;
  try {
    const url = new URL(redirectUri);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/api/google/callback" ||
      url.href !== redirectUri
    )
      return null;
    return { clientId, clientSecret, redirectUri, authOrigin: url.origin };
  } catch {
    return null;
  }
}
export function randomFlowSecret(): string {
  return randomBytes(32).toString("base64url");
}
export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}
export function googleAuthorizationUrl(
  config: GoogleConfig,
  flow: { state: string; nonce: string; codeVerifier: string }
): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid email",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: codeChallenge(flow.codeVerifier),
    code_challenge_method: "S256",
    prompt: "select_account",
    access_type: "online",
  }).toString();
  return url.href;
}
export function googleIdentityFromClaims(
  payload: JWTPayload,
  nonce: string,
  clientId: string
): GoogleIdentity {
  if (
    payload.nonce !== nonce ||
    (payload.azp !== undefined && payload.azp !== clientId) ||
    !Number.isFinite(payload.exp) ||
    !Number.isFinite(payload.iat)
  )
    throw new AccountError(403, "تعذر التحقق من حساب Google");
  const email = z.email().max(320).safeParse(payload.email);
  if (
    payload.email_verified !== true ||
    !email.success ||
    typeof payload.sub !== "string" ||
    !/^[\x21-\x7e]{1,255}$/.test(payload.sub)
  )
    throw new AccountError(403, "تعذر التحقق من بريد Google");
  return { subject: payload.sub, email: email.data.toLowerCase() };
}
export async function exchangeGoogleCode(
  config: GoogleConfig,
  code: string,
  verifier: string,
  nonce: string
): Promise<GoogleIdentity> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new AccountError(403, "تعذر إكمال تسجيل Google");
  const tokens: unknown = await response.json();
  const token =
    tokens && typeof tokens === "object" && "id_token" in tokens
      ? (tokens as { id_token?: unknown }).id_token
      : null;
  if (typeof token !== "string" || token.length > 16_384)
    throw new AccountError(403, "استجابة Google غير صالحة");
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ["RS256"],
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: config.clientId,
    requiredClaims: ["exp", "iat", "sub", "nonce"],
  });
  return googleIdentityFromClaims(payload, nonce, config.clientId);
}
