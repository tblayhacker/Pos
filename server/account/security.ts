import type { Request, Response, NextFunction } from "express";
import { parse as parseCookie } from "cookie";
import { newSessionToken } from "./crypto";

export class AccountError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
  }
}
export const isNativeClient = (req: Request): boolean =>
  req.get("X-ATPOS-Client") === "native";

/** Consistency binding only: this header never authenticates or grants access. */
export function assertExpectedPrincipal(req: Request, userId: number): void {
  const expected = req.get("X-ATPOS-User");
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !expected ||
    !/^[1-9]\d*$/.test(expected) ||
    !Number.isSafeInteger(Number(expected)) ||
    Number(expected) !== userId
  )
    throw new AccountError(
      409,
      "تغير الحساب أو تعذر تأكيد هويته؛ حدّث حالة الجلسة ثم أعد المحاولة"
    );
}

export function configuredPublicOrigins(): Set<string> {
  const origins = new Set<string>();
  for (const raw of (process.env.ATPOS_PUBLIC_ORIGIN || "").split(",")) {
    if (!raw.trim()) continue;
    try {
      const parsed = new URL(raw.trim());
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.pathname === "/" &&
        !parsed.search &&
        !parsed.hash
      )
        origins.add(parsed.origin);
    } catch {
      /* Invalid configuration fails closed instead of trusting it. */
    }
  }
  return origins;
}

const publishedAppOrigin = "https://branchpos-ramusfwc.manus.space";
const manusPreviewHost = /^[a-z0-9-]+\.sg\d+\.manus\.computer(?::443)?$/i;

/** Never trust arbitrary forwarded host/proto headers. With a reverse proxy,
 * configure ATPOS_PUBLIC_ORIGIN to exact additional public origins. The current
 * published app origin is explicit; Preview accepts only an anchored
 * platform-owned hostname. Direct HTTPS/local development retain their prior rules. */
export function allowedRequestOrigins(req: Request): Set<string> {
  const configured = configuredPublicOrigins();
  const allowed = new Set(configured);
  allowed.add(publishedAppOrigin);

  const forwardedHost = req.get("x-forwarded-host");
  if (forwardedHost && manusPreviewHost.test(forwardedHost)) {
    allowed.add(`https://${forwardedHost.toLowerCase().replace(/:443$/, "")}`);
  }
  const host = req.get("host");
  if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(host))
    return allowed;
  const tls = Boolean(
    (req.socket as typeof req.socket & { encrypted?: boolean })?.encrypted
  );
  if (!configured.size && tls) allowed.add(`https://${host}`);
  // Preview TLS terminates at the platform, but host names must match the
  // platform's anchored DNS suffix, not an arbitrary forwarded value.
  if (manusPreviewHost.test(host))
    allowed.add(`https://${host.toLowerCase().replace(/:443$/, "")}`);
  if (
    !configured.size &&
    process.env.NODE_ENV !== "production" &&
    /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)
  )
    allowed.add(`http://${host}`);
  return allowed;
}
export function assertSafeMutation(req: Request): void {
  if (!req.is("application/json") || req.get("X-ATPOS-Request") !== "1")
    throw new AccountError(403, "يلزم طلب JSON موثوق");
  const fetchSite = req.get("Sec-Fetch-Site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site")
    throw new AccountError(403, "الطلب من مصدر غير مسموح");
  const origin = req.get("Origin");
  if (origin) {
    let canonical: string;
    try {
      const parsed = new URL(origin);
      canonical = parsed.origin;
      if (canonical !== origin) throw new Error();
    } catch {
      throw new AccountError(403, "مصدر الطلب غير صالح");
    }
    if (!allowedRequestOrigins(req).has(canonical))
      throw new AccountError(403, "مصدر الطلب غير مسموح");
  } else if (!isNativeClient(req)) {
    // Only explicit native clients may omit the browser Origin header.
    throw new AccountError(403, "مصدر المتصفح مطلوب");
  }
}
export function accountResponseHeaders(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  res.set({
    "Cache-Control": "no-store, private",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  next();
}
export function requestIp(req: Request): string {
  // Express trust proxy remains disabled; do not parse X-Forwarded-For here.
  return req.ip || req.socket?.remoteAddress || "unknown";
}

export const THROTTLE_COOKIE = "atpos_browser";
/** Random host-only cookie is a fairness bucket, NEVER identity/authentication.
 * Clearing/forging it does not bypass the separate canonical account limiter.
 * No shared reverse-proxy address or attacker-controlled forwarded IP is used. */
export function requestBrowser(req: Request, res: Response): string {
  let browser: string | undefined;
  try {
    browser = parseCookie(req.headers.cookie || "")[THROTTLE_COOKIE];
  } catch {
    /* Malformed cookies receive a fresh non-authenticating bucket. */
  }
  if (browser && /^[A-Za-z0-9_-]{43}$/.test(browser)) return browser;
  browser = newSessionToken();
  res.cookie(THROTTLE_COOKIE, browser, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: 30 * 24 * 60 * 60_000,
  });
  return browser;
}
