import { principalHeaders, notifyOtherTabs } from "../lib/principal";
export type AccountRole =
  | "owner"
  | "general_manager"
  | "branch_manager"
  | "employee";
export type AccountState = "pending" | "active" | "suspended";

/** Safe server projection only; never contains password hashes, PINs or challenges. */
export interface AccountUser {
  id: number;
  name: string | null;
  email: string | null;
  role: "user" | "admin";
  username: string;
  accountRole: AccountRole;
  accountStatus: AccountState;
  emailVerified: boolean;
  hasPin: boolean;
  branchId?: number | null;
  branchName?: string | null;
  branches?: { branchId: number; role: "employee" | "manager" }[];
}

export interface AccountStatus {
  user: AccountUser | null;
  locked: boolean;
  hasSession: boolean;
  canBootstrapOwner: boolean;
  mailConfigured: boolean;
  pinLength: 4;
  idleMinutes: 5;
}

export interface AccountMessage {
  message?: string;
}

export interface AccountRequestOptions {
  /** Abort optional requests when the calling view unmounts. */
  signal?: AbortSignal;
  requestAbort?: AbortSignal;
}

export class AccountApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly requiresLogin = false,
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "AccountApiError";
  }
}

export const ACCOUNT_STATUS_KEY = ["account", "status"] as const;
export const ACCOUNT_TEAM_KEY = ["account", "team"] as const;

export async function accountRequest<T>(
  path: string,
  body?: object,
  options: AccountRequestOptions = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...principalHeaders(),
    "Content-Type": "application/json",
    "X-ATPOS-Request": "1",
  };
  // Legacy identity is accepted ONLY for server-verified, one-time owner migration.
  // Never attach it to login, local-account actions, or domain requests.
  if (
    (path === "/status" && body === undefined) ||
    (path === "/bootstrap" && body !== undefined)
  ) {
    try {
      const legacyToken = sessionStorage.getItem("manus-cookie");
      if (legacyToken) headers.Authorization = `Bearer ${legacyToken}`;
    } catch {
      /* Cookie-only mode when browser storage is unavailable. */
    }
  }
  let response: Response;
  try {
    response = await fetch(`/api/account${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "include",
      cache: "no-store",
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: options.signal ?? options.requestAbort,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new AccountApiError(
      "تعذر الاتصال بالخادم. تحقق من الشبكة وأعد المحاولة؛ لم يتم تأكيد العملية.",
      0
    );
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (
      [409, 423].includes(response.status) &&
      headers["X-ATPOS-User"] &&
      !["/register", "/login", "/recovery", "/reset", "/bootstrap"].includes(
        path
      ) &&
      typeof window !== "undefined"
    )
      window.dispatchEvent(new Event("atpos-session-check"));
    const payload =
      data && typeof data === "object" ? (data as Record<string, unknown>) : {};
    throw new AccountApiError(
      typeof payload.error === "string"
        ? payload.error
        : "تعذر إتمام الطلب. أعد المحاولة أو سجّل الدخول مجدداً.",
      response.status,
      (response.status === 401 && path !== "/unlock") ||
        payload.requiresLogin === true ||
        payload.reauthRequired === true,
      response.status === 429
        ? parseRetryAfter(
            response.headers.get("Retry-After"),
            payload.retryAfterSeconds
          )
        : undefined
    );
  }
  if (data === null && response.status !== 204) {
    throw new AccountApiError(
      "استجابة الخادم غير مكتملة. أعد المحاولة دون إعادة إرسال عمليات مالية.",
      response.status
    );
  }
  if (
    body !== undefined &&
    [
      "/login",
      "/logout",
      "/bootstrap",
      "/password",
      "/pin",
      "/lock",
      "/unlock",
      "/reset",
      "/team/approve",
      "/team/suspend",
    ].includes(path)
  )
    notifyOtherTabs("session");
  return (data ?? {}) as T;
}

/** Use the server's remaining time, never restart a hard-coded 15-minute delay. */
function parseRetryAfter(
  header: string | null,
  payload: unknown
): number | undefined {
  const value = header && /^\d+$/.test(header) ? Number(header) : payload;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : undefined;
}
export function retrySecondsRemaining(
  deadline: number,
  now = Date.now()
): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}
const arabicInteger = new Intl.NumberFormat("ar-SA", { useGrouping: false });
export function formatRetryCountdown(seconds: number): string {
  const bounded = Math.max(0, Math.ceil(seconds));
  return `يمكنك إعادة المحاولة بعد ${arabicInteger.format(Math.floor(bounded / 60))} دقيقة و${arabicInteger.format(bounded % 60)} ثانية`;
}

export const accountApi = {
  status: (options?: AccountRequestOptions) =>
    accountRequest<AccountStatus>("/status", undefined, options),
  login: (
    // Kept for compatibility: username carries an email OR a username.
    body: { username: string; password: string },
    options?: AccountRequestOptions
  ) => accountRequest<AccountMessage>("/login", body, options),
  register: (
    body: { name: string; username: string; email: string; password: string },
    options?: AccountRequestOptions
  ) => accountRequest<AccountMessage>("/register", body, options),
  logout: () => accountRequest<AccountMessage>("/logout", {}),
  lock: () => accountRequest<AccountMessage>("/lock", {}),
  activity: () => accountRequest<AccountMessage>("/activity", {}),
  unlock: async (body: { pin: string }) => {
    const result = await accountRequest<{
      success: boolean;
      reauthRequired: boolean;
      message?: string;
    }>("/unlock", body);
    // The backend commits revocation before returning this successful HTTP response.
    // It is NOT a successful unlock and must never remove the secure cover.
    if (result.reauthRequired)
      throw new AccountApiError(
        "استُنفدت محاولات PIN أو يلزم تحقق جديد. أدخل كلمة المرور لتسجيل الدخول الكامل.",
        401,
        true
      );
    if (!result.success)
      throw new AccountApiError(
        "تعذر فتح القفل. أعد المحاولة أو استخدم كلمة المرور.",
        401
      );
    return result;
  },
  recovery: (body: { email: string; purpose: "password" | "username" }) =>
    accountRequest<AccountMessage>("/recovery", body),
  reset: (body: { email: string; code: string; password: string }) =>
    accountRequest<AccountMessage>("/reset", body),
  recoverUsername: (body: { email: string; code: string }) =>
    accountRequest<{ username: string }>("/recover-username", body),
  bootstrap: (body: { password: string; pin?: string }) =>
    accountRequest<AccountMessage>("/bootstrap", body),
  password: (body: { currentPassword: string; newPassword: string }) =>
    accountRequest<AccountMessage>("/password", body),
  pin: (body: { password: string; pin: string }) =>
    accountRequest<AccountMessage>("/pin", body),
  requestEmailVerification: () =>
    accountRequest<AccountMessage>("/verify-email/request", {}),
  confirmEmailVerification: (body: { code: string }) =>
    accountRequest<AccountMessage>("/verify-email/confirm", body),
  team: async (options?: AccountRequestOptions): Promise<AccountUser[]> => {
    const result = await accountRequest<
      AccountUser[] | { users: AccountUser[] }
    >("/team", undefined, options);
    return Array.isArray(result) ? result : result.users;
  },
  approve: (body: {
    userId: number;
    role: Exclude<AccountRole, "owner">;
    branchId?: number;
  }) => accountRequest<AccountMessage>("/team/approve", body),
  suspend: (body: { userId: number }) =>
    accountRequest<AccountMessage>("/team/suspend", body),
};

export const accountRoleLabels: Record<AccountRole, string> = {
  owner: "مالك المنشأة",
  general_manager: "مدير عام",
  branch_manager: "مدير فرع",
  employee: "موظف",
};
export const accountStateLabels: Record<AccountState, string> = {
  pending: "بانتظار الموافقة",
  active: "نشط",
  suspended: "موقوف",
};

export function accountErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "تعذر إتمام الطلب. أعد المحاولة.";
}

/** Match the server minimum; secrets are never trimmed, generated or stored locally. */
export function validateNewPassword(
  password: string,
  confirmation?: string
): string | null {
  if (password.length < 12 || password.length > 128)
    return "استخدم كلمة مرور من 12 إلى 128 محرفاً.";
  const groups = [
    /[a-z]/i.test(password),
    /\d/.test(password),
    /[^a-z0-9\s]/i.test(password),
    /[a-z]/.test(password) && /[A-Z]/.test(password),
  ].filter(Boolean).length;
  const diversePassphrase =
    password.length >= 20 && new Set(password).size >= 8;
  if (/^(.)\1+$/.test(password) || (groups < 3 && !diversePassphrase))
    return "امزج أحرفاً وأرقاماً ورموزاً في 12 محرفاً على الأقل، أو استخدم عبارة مرور متنوعة من 20 محرفاً فأكثر.";
  if (confirmation !== undefined && password !== confirmation)
    return "كلمتا المرور غير متطابقتين.";
  return null;
}
