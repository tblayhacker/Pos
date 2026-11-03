import { useEffect, useState, type FormEvent } from "react";
import {
  KeyRound,
  LockKeyhole,
  LogOut,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import {
  AccountApiError,
  accountApi,
  accountErrorMessage,
  type AccountUser,
} from "./api";
import {
  AccountBrand,
  AccountField,
  AccountNotice,
  AccountRights,
  SubmitButton,
} from "./ui";

export interface LockScreenProps {
  user: AccountUser;
  /** Must refresh server status. Clear any local idle cover only after it succeeds. */
  onUnlocked: () => Promise<unknown> | void;
  onLogout: () => Promise<unknown> | void;
  /** Force full password login, e.g. when the backend requires reauthentication. */
  reauth?: boolean;
  /** Optional error from useIdleLock().lockError. */
  reason?: string | null;
}

export function LockScreen({
  user,
  onUnlocked,
  onLogout,
  reauth = false,
  reason,
}: LockScreenProps) {
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [fullLogin, setFullLogin] = useState(reauth || !user.hasPin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(
    () => typeof navigator === "undefined" || navigator.onLine
  );
  useEffect(() => {
    if (reauth || !user.hasPin) setFullLogin(true);
  }, [reauth, user.hasPin]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !online) return;
    if (!fullLogin && !/^\d{4}$/.test(pin)) {
      setError("أدخل رمز القفل الشخصي من 4 أرقام بالضبط.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (fullLogin)
        await accountApi.login({ username: user.username, password });
      else await accountApi.unlock({ pin });
      setPin("");
      setPassword("");
      await onUnlocked();
    } catch (cause) {
      setError(accountErrorMessage(cause));
      setPin("");
      if (!fullLogin && cause instanceof AccountApiError && cause.status > 0) {
        const next = attempts + 1;
        setAttempts(next);
        if (next >= 5 || cause.requiresLogin || cause.status === 429)
          setFullLogin(true);
      }
    } finally {
      setBusy(false);
    }
  };
  const logout = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onLogout();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="atpos-lock" dir="rtl" lang="ar">
      <div className="atpos-lock-top">
        <AccountBrand />
        <span>
          <ShieldCheck size={16} /> حماية جلسة العمل
        </span>
      </div>
      <section className="atpos-lock-card" aria-labelledby="atpos-lock-title">
        <div className="atpos-lock-symbol">
          <LockKeyhole size={29} />
        </div>
        <span className="atpos-auth-kicker">A.T POS · جلسة مقفلة</span>
        <h1 id="atpos-lock-title">مساحة عملك محمية</h1>
        <p>
          مرحباً {user.name || user.username}،{" "}
          {fullLogin
            ? "أدخل كلمة مرور حسابك للمتابعة."
            : "أدخل PIN الشخصي لفتح القفل بعد الخمول."}
        </p>
        <span className="atpos-lock-user" dir="ltr">
          {user.username}
        </span>
        {reason && <AccountNotice tone="warning">{reason}</AccountNotice>}
        {!online && (
          <AccountNotice tone="warning">
            <strong>
              <WifiOff size={16} /> يلزم اتصال لفتح القفل
            </strong>
            <span>
              لا يمكن التحقق من PIN دون الخادم. العمليات المعلقة محفوظة، ولن
              تُحذف؛ أعد الاتصال ثم تابع.
            </span>
          </AccountNotice>
        )}
        {fullLogin && (
          <AccountNotice>
            يلزم تسجيل دخول كامل عند طلب الخادم، أو بعد 5 محاولات PIN خاطئة.
            يمكنك أيضاً استخدام كلمة المرور إذا نسيت الرمز.
          </AccountNotice>
        )}
        <form className="atpos-auth-form" onSubmit={submit} aria-busy={busy}>
          {fullLogin ? (
            <AccountField
              key="password"
              label="كلمة المرور"
              name="password"
              secret
              value={password}
              onChange={event => setPassword(event.target.value)}
              autoComplete="current-password"
              dir="ltr"
              required
              maxLength={128}
              disabled={busy}
              autoFocus
            />
          ) : (
            <AccountField
              key="pin"
              label="PIN الشخصي"
              name="pin"
              secret
              value={pin}
              onChange={event =>
                setPin(event.target.value.replace(/\D/g, "").slice(0, 4))
              }
              autoComplete="off"
              inputMode="numeric"
              dir="ltr"
              required
              minLength={4}
              maxLength={4}
              pattern="[0-9]{4}"
              disabled={busy}
              className="atpos-lock-pin"
              hint="4 أرقام · لا تشارك رمزك مع أحد"
              autoFocus
            />
          )}
          {error && <AccountNotice tone="error">{error}</AccountNotice>}
          <SubmitButton busy={busy} disabled={!online}>
            {fullLogin ? (
              <>
                <KeyRound size={18} /> التحقق بكلمة المرور
              </>
            ) : (
              <>
                <LockKeyhole size={18} /> فتح قفل الجلسة
              </>
            )}
          </SubmitButton>
        </form>
        {!fullLogin && (
          <button
            type="button"
            className="atpos-auth-text-button"
            onClick={() => {
              setPin("");
              setError("");
              setFullLogin(true);
            }}
            disabled={busy}
          >
            نسيت PIN؟ استخدم كلمة المرور
          </button>
        )}
        <button
          type="button"
          className="atpos-lock-logout"
          onClick={() => void logout()}
          disabled={busy}
        >
          <LogOut size={16} /> تسجيل الخروج / تبديل الحساب
        </button>
        <p className="atpos-auth-caption">
          القفل لا يحذف مسوداتك أو عملياتك المحفوظة محلياً. فتح القفل يخضع
          دائماً لتحقق الخادم.
        </p>
      </section>
      <AccountRights />
    </main>
  );
}

/** Alias for shells that use the session-lock naming. */
export const SessionLock = LockScreen;
export default LockScreen;
