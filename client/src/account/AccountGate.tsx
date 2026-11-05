import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Layers3,
  ShieldCheck,
  Store,
  UserPlus,
} from "lucide-react";
import {
  accountApi,
  accountErrorMessage,
  AccountApiError,
  formatRetryCountdown,
  retrySecondsRemaining,
  validateNewPassword,
  type AccountStatus,
} from "./api";
import { GoogleLoginButton } from "./GoogleLoginButton";
import {
  AccountBrand,
  AccountField,
  AccountNotice,
  AccountRights,
  MailWarning,
  SubmitButton,
} from "./ui";

export interface AccountGateProps {
  status: AccountStatus | null;
  /** Refresh the authoritative account status after successful auth; the shell decides access. */
  onAuthenticated: () => Promise<unknown> | void;
}

export const ACCOUNT_PUBLIC_PATHS = [
  "/login",
  "/register",
  "/forgot-password",
  "/forgot-username",
  "/reset-password",
  "/owner-setup",
] as const;

/** Wouter dispatch is internal; the outer shell must mount this for every public path. */
export function AccountGate({ status, onAuthenticated }: AccountGateProps) {
  const [location] = useLocation();
  const path = location.split("?")[0].replace(/\/$/, "") || "/login";
  return (
    <main className="atpos-auth" dir="rtl" lang="ar">
      <aside className="atpos-auth-story" aria-label="عن A.T POS">
        <AccountBrand />
        <div className="atpos-auth-story-copy">
          <span className="atpos-auth-eyebrow">
            <span /> نظام منشأتك. بطريقتك.
          </span>
          <h1>
            كل جهاز محسوب.
            <br />
            <em>كل عملية أوضح.</em>
          </h1>
          <p>
            مبيعات، مشتريات ومخزون فروعك في مساحة عربية واحدة. دخول مستقل،
            وصلاحية واضحة لكل شخص.
          </p>
          <div className="atpos-auth-features">
            <span>
              <Store size={20} /> فروعك في مساحة عمل واحدة
            </span>
            <span>
              <Layers3 size={20} /> من المخزون إلى نقطة البيع
            </span>
            <span>
              <ShieldCheck size={20} /> حساب شخصي وقفل آمن للخمول
            </span>
          </div>
        </div>
        <AccountRights />
      </aside>
      <section className="atpos-auth-form-pane" aria-label="الوصول إلى الحساب">
        <div className="atpos-auth-form-card">
          <GateView
            key={path}
            path={path}
            status={status}
            onAuthenticated={onAuthenticated}
          />
        </div>
        <div className="atpos-auth-pane-foot">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>وصول مستقل · لا توجد حسابات افتراضية</span>
        </div>
      </section>
    </main>
  );
}

function GateView({
  path,
  status,
  onAuthenticated,
}: AccountGateProps & { path: string }) {
  if (path === "/register")
    return <RegisterForm onAuthenticated={onAuthenticated} />;
  if (path === "/forgot-password" || path === "/forgot-username")
    return (
      <RecoveryForm
        purpose={path === "/forgot-username" ? "username" : "password"}
        mailConfigured={status?.mailConfigured}
      />
    );
  if (path === "/reset-password") return <ResetForm />;
  if (path === "/owner-setup")
    return <OwnerSetupForm status={status} onAuthenticated={onAuthenticated} />;
  return <LoginForm status={status} onAuthenticated={onAuthenticated} />;
}

function Heading({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <header className="atpos-auth-heading">
      <span className="atpos-auth-kicker">{eyebrow}</span>
      <h2>{title}</h2>
      <p>{children}</p>
    </header>
  );
}

async function finishAuthentication(
  onAuthenticated: AccountGateProps["onAuthenticated"]
) {
  const result = await onAuthenticated();
  if (result && typeof result === "object" && "data" in result) {
    const status = (result as { data?: AccountStatus }).data;
    if (status?.hasSession === false)
      throw new Error(
        "لم يحتفظ المتصفح بجلسة الدخول. افتح المعاينة في نافذة مستقلة أو اسمح بملفات تعريف الارتباط لهذا الموقع ثم أعد المحاولة."
      );
  }
}

function LoginForm({ status, onAuthenticated }: AccountGateProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryUntil, setRetryUntil] = useState(0);
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!retryUntil) return;
    const update = () => {
      const seconds = retrySecondsRemaining(retryUntil);
      setRemaining(seconds);
      if (!seconds) setRetryUntil(0);
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [retryUntil]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || retrySecondsRemaining(retryUntil) > 0) return;
    setError("");
    setBusy(true);
    try {
      await accountApi.login({ username: username.trim(), password });
      setPassword("");
      await finishAuthentication(onAuthenticated);
    } catch (cause) {
      if (
        cause instanceof AccountApiError &&
        cause.status === 429 &&
        cause.retryAfterSeconds
      ) {
        setRetryUntil(Date.now() + cause.retryAfterSeconds * 1000);
        setRemaining(cause.retryAfterSeconds);
      } else setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Heading eyebrow="مرحباً بعودتك" title="ادخل إلى مساحة عملك">
        استخدم بريد حسابك وكلمة مرور A.T POS. يمكنك أيضاً الدخول باسم المستخدم.
      </Heading>
      <form onSubmit={submit} className="atpos-auth-form" aria-busy={busy}>
        <fieldset disabled={busy} className="atpos-auth-fieldset">
          <AccountField
            label="البريد الإلكتروني أو اسم المستخدم"
            name="username"
            value={username}
            onChange={event => setUsername(event.target.value.toLowerCase())}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            required
            maxLength={320}
            autoFocus
          />
          <AccountField
            label="كلمة مرور A.T POS"
            name="password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            autoComplete="current-password"
            secret
            dir="ltr"
            required
            maxLength={128}
          />
        </fieldset>
        <div className="atpos-auth-link-row">
          <Link href="/forgot-password">نسيت كلمة المرور؟</Link>
          <Link href="/forgot-username">نسيت اسم المستخدم؟</Link>
        </div>
        {error && <AccountNotice tone="error">{error}</AccountNotice>}
        {remaining > 0 && (
          <AccountNotice tone="warning">
            محاولات كثيرة. {formatRetryCountdown(remaining)}. لا تحتاج إلى تكرار
            الطلب؛ القفل لا يمتد بمحاولة مرفوضة.
          </AccountNotice>
        )}
        <SubmitButton busy={busy} disabled={remaining > 0}>
          تسجيل الدخول <ArrowLeft size={18} />
        </SubmitButton>
      </form>
      <GoogleLoginButton disabled={busy} />
      <div className="atpos-auth-divider">
        <span>حساب جديد</span>
      </div>
      <Link
        href="/register"
        className="atpos-auth-button atpos-auth-button--secondary"
      >
        <UserPlus size={18} /> تسجيل حساب موظف
      </Link>
      <p className="atpos-auth-caption">
        حساب الموظف الجديد ينتظر اعتماد الإدارة وتحديد الفرع.
      </p>
      {status?.canBootstrapOwner && (
        <Link href="/owner-setup" className="atpos-auth-owner-link">
          <KeyRound size={15} /> تهيئة دخول المالك الموثق
        </Link>
      )}
    </>
  );
}

function RegisterForm({
  onAuthenticated,
}: Pick<AccountGateProps, "onAuthenticated">) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const invalid = validateNewPassword(password, confirmation);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await accountApi.register({
        name: name.trim(),
        username: username.trim(),
        email: email.trim(),
        password,
      });
      setPassword("");
      setConfirmation("");
      setDone(true);
      await onAuthenticated();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <>
        <div className="atpos-auth-success-mark">
          <Check size={28} />
        </div>
        <Heading
          eyebrow="تم إنشاء الحساب"
          title="الخطوة التالية: اعتماد الإدارة"
        >
          حسابك بانتظار الموافقة. لن تتمكن من الدخول إلى المبيعات أو المخزون حتى
          تحدد الإدارة دورك وفرعك.
        </Heading>
        <AccountNotice>
          سجّل الدخول باسم المستخدم الذي اخترته لمتابعة حالة حسابك وتوثيق بريدك.
          إنشاء الحساب لا يعني إرسال رسالة بريد.
        </AccountNotice>
        {error && <AccountNotice tone="error">{error}</AccountNotice>}
        <Link
          href="/login"
          className="atpos-auth-button atpos-auth-button--primary"
        >
          الانتقال إلى تسجيل الدخول <ArrowLeft size={18} />
        </Link>
      </>
    );
  return (
    <>
      <BackToLogin />
      <Heading eyebrow="انضم إلى فريق المنشأة" title="حساب شخصي. صلاحية واضحة.">
        أدخل بياناتك الحقيقية. تعتمد الإدارة حسابك وتخصص لك الفرع المناسب؛ لا
        يختار التسجيل أي صلاحية إدارية.
      </Heading>
      <form onSubmit={submit} className="atpos-auth-form" aria-busy={busy}>
        <fieldset disabled={busy} className="atpos-auth-fieldset">
          <AccountField
            label="الاسم الكامل"
            name="name"
            value={name}
            onChange={event => setName(event.target.value)}
            autoComplete="name"
            required
            maxLength={160}
          />
          <AccountField
            label="اسم المستخدم"
            name="username"
            value={username}
            onChange={event => setUsername(event.target.value.toLowerCase())}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            required
            minLength={3}
            maxLength={40}
            pattern="[a-z0-9._-]{3,40}"
            hint="3–40 حرفاً إنجليزياً صغيراً أو رقماً أو . _ -، وليس البريد الإلكتروني."
          />
          <AccountField
            label="البريد الإلكتروني"
            name="email"
            type="email"
            value={email}
            onChange={event => setEmail(event.target.value)}
            autoComplete="email"
            dir="ltr"
            required
            maxLength={320}
            hint="يُستخدم للتحقق واستعادة الوصول بعد توثيقه."
          />
          <AccountField
            label="كلمة المرور"
            name="password"
            secret
            dir="ltr"
            value={password}
            onChange={event => setPassword(event.target.value)}
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
            hint="12–128 محرفاً بمزيج أحرف وأرقام ورموز، أو عبارة متنوعة من 20 محرفاً فأكثر."
          />
          <AccountField
            label="تأكيد كلمة المرور"
            name="password-confirmation"
            secret
            dir="ltr"
            value={confirmation}
            onChange={event => setConfirmation(event.target.value)}
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
          />
        </fieldset>
        {error && <AccountNotice tone="error">{error}</AccountNotice>}
        <SubmitButton busy={busy}>
          إنشاء حساب بانتظار الموافقة <ArrowLeft size={18} />
        </SubmitButton>
      </form>
      <p className="atpos-auth-caption">
        لا تُنشأ كلمات مرور بواسطة المدير. أنت المسؤول عن بيانات دخولك.
      </p>
    </>
  );
}

function RecoveryForm({
  purpose,
  mailConfigured,
}: {
  purpose: "username" | "password";
  mailConfigured: boolean | undefined;
}) {
  const usernameRecovery = purpose === "username";
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [recovered, setRecovered] = useState("");
  const request = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || mailConfigured === false) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await accountApi.recovery({
        email: email.trim(),
        purpose,
      });
      setMessage(
        result.message ||
          "إذا كان البريد مرتبطاً بحساب موثق ومؤهلاً للاستعادة، فستصلك تعليمات المتابعة. لا تكشف هذه الرسالة وجود حساب."
      );
      setChallenge(true);
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await accountApi.recoverUsername({
        email: email.trim(),
        code: code.trim(),
      });
      setRecovered(result.username);
      setCode("");
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <BackToLogin />
      <Heading
        eyebrow="استعادة الوصول"
        title={usernameRecovery ? "نسيت اسم المستخدم؟" : "نسيت كلمة المرور؟"}
      >
        أدخل بريد الحساب الموثق. الاستعادة تتطلب رمزاً صالحاً يُرسل عبر البريد؛
        لا يكفي معرفة البريد وحده.
      </Heading>
      <MailWarning configured={mailConfigured} />
      {recovered ? (
        <>
          <AccountNotice tone="success">
            <strong>تم التحقق من الرمز</strong>
            <span>اسم المستخدم الخاص بحسابك:</span>
            <b className="atpos-auth-recovered" dir="ltr">
              {recovered}
            </b>
          </AccountNotice>
          <Link
            href="/login"
            className="atpos-auth-button atpos-auth-button--primary"
          >
            تسجيل الدخول <ArrowLeft size={18} />
          </Link>
        </>
      ) : (
        <>
          <form onSubmit={request} className="atpos-auth-form">
            <AccountField
              label="البريد الإلكتروني الموثق"
              type="email"
              name="email"
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={event => {
                setEmail(event.target.value);
                setMessage("");
                setCode("");
                setChallenge(false);
              }}
              required
              maxLength={320}
              disabled={busy}
            />
            <SubmitButton busy={busy} disabled={mailConfigured === false}>
              طلب رمز الاستعادة <ArrowLeft size={18} />
            </SubmitButton>
          </form>
          {message && <AccountNotice>{message}</AccountNotice>}
          {usernameRecovery ? (
            <>
              {!challenge && (
                <button
                  type="button"
                  className="atpos-auth-text-button"
                  onClick={() => setChallenge(true)}
                >
                  لدي رمز تحقق بالفعل
                </button>
              )}
              {challenge && (
                <form
                  onSubmit={confirm}
                  className="atpos-auth-form atpos-auth-challenge"
                >
                  <h3>تحقق من بريدك</h3>
                  <AccountField
                    label="رمز استعادة اسم المستخدم"
                    name="code"
                    value={code}
                    onChange={event =>
                      setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    dir="ltr"
                    required
                    maxLength={6}
                    minLength={6}
                    pattern="[0-9]{6}"
                    disabled={busy}
                    hint="أدخل الرمز الذي وصل إلى البريد أعلاه. لن يظهر اسم المستخدم قبل التحقق."
                  />
                  <SubmitButton busy={busy} disabled={!email.trim()}>
                    التحقق وإظهار اسم المستخدم
                  </SubmitButton>
                </form>
              )}
            </>
          ) : (
            <Link
              href="/reset-password"
              className="atpos-auth-button atpos-auth-button--secondary"
            >
              لدي رمز؛ تعيين كلمة مرور جديدة
            </Link>
          )}
        </>
      )}
      {error && <AccountNotice tone="error">{error}</AccountNotice>}
    </>
  );
}

function ResetForm() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const invalid = validateNewPassword(password, confirmation);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await accountApi.reset({
        email: email.trim(),
        code: code.trim(),
        password,
      });
      setPassword("");
      setConfirmation("");
      setCode("");
      setDone(true);
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <BackToLogin />
      <Heading
        eyebrow="استعادة كلمة المرور"
        title={done ? "تم تحديث كلمة المرور" : "ابدأ بكلمة مرور جديدة"}
      >
        {done
          ? "سجّل الدخول مجدداً بكلمة المرور الجديدة. تُلغى الجلسات السابقة لحماية الحساب."
          : "الرمز قصير الصلاحية ويُستخدم مرة واحدة. لا تشاركه مع أي شخص."}
      </Heading>
      {done ? (
        <Link
          href="/login"
          className="atpos-auth-button atpos-auth-button--primary"
        >
          تسجيل الدخول <ArrowLeft size={18} />
        </Link>
      ) : (
        <form onSubmit={submit} className="atpos-auth-form">
          <fieldset disabled={busy} className="atpos-auth-fieldset">
            <AccountField
              label="البريد الإلكتروني الموثق"
              name="email"
              type="email"
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={event => setEmail(event.target.value)}
              required
              maxLength={320}
            />
            <AccountField
              label="رمز الاستعادة من البريد"
              name="code"
              autoComplete="one-time-code"
              dir="ltr"
              inputMode="numeric"
              value={code}
              onChange={event =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              required
              maxLength={6}
              minLength={6}
              pattern="[0-9]{6}"
            />
            <AccountField
              label="كلمة المرور الجديدة"
              name="password"
              secret
              dir="ltr"
              autoComplete="new-password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
              minLength={12}
              maxLength={128}
              hint="امزج أحرفاً وأرقاماً ورموزاً (12–128 محرفاً)، أو عبارة متنوعة من 20 محرفاً فأكثر."
            />
            <AccountField
              label="تأكيد كلمة المرور الجديدة"
              name="password-confirmation"
              secret
              dir="ltr"
              autoComplete="new-password"
              value={confirmation}
              onChange={event => setConfirmation(event.target.value)}
              required
              minLength={12}
              maxLength={128}
            />
          </fieldset>
          {error && <AccountNotice tone="error">{error}</AccountNotice>}
          <SubmitButton busy={busy}>حفظ كلمة المرور الجديدة</SubmitButton>
        </form>
      )}
      {!done && (
        <Link href="/forgot-password" className="atpos-auth-inline-link">
          طلب رمز جديد
        </Link>
      )}
    </>
  );
}

function OwnerSetupForm({ status, onAuthenticated }: AccountGateProps) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !status?.canBootstrapOwner) return;
    const invalid = validateNewPassword(password, confirmation);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (pin && !/^\d{4}$/.test(pin)) {
      setError("يجب أن يتكون PIN من 4 أرقام بالضبط.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await accountApi.bootstrap({ password, ...(pin ? { pin } : {}) });
      setPassword("");
      setConfirmation("");
      setPin("");
      await onAuthenticated();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <BackToLogin />
      <Heading
        eyebrow="تهيئة المالك لمرة واحدة"
        title="احتفظ بهويتك. أمّن دخولك."
      >
        هذا المسار متاح فقط عندما يتحقق الخادم من هوية المالك السابقة. معرفة
        البريد أو اسم المستخدم لا تمنح الوصول.
      </Heading>
      {!status?.canBootstrapOwner ? (
        <AccountNotice tone="warning">
          تهيئة المالك غير متاحة لهذه الجلسة. استخدم بيانات دخولك المستقلة، أو
          افتح المسار من جلسة المالك الموثقة.
        </AccountNotice>
      ) : (
        <>
          <dl className="atpos-auth-owner-identity">
            <div>
              <dt>اسم دخول المالك</dt>
              <dd dir="ltr">atpos.owner</dd>
            </div>
            <div>
              <dt>البريد المعتمد</dt>
              <dd dir="ltr">smroon.ar@gmail.com</dd>
            </div>
          </dl>
          <form onSubmit={submit} className="atpos-auth-form">
            <fieldset disabled={busy} className="atpos-auth-fieldset">
              <AccountField
                label="كلمة مرور جديدة للمالك"
                name="password"
                secret
                dir="ltr"
                autoComplete="new-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                required
                minLength={12}
                maxLength={128}
                hint="12–128 محرفاً بمزيج أحرف وأرقام ورموز، أو عبارة متنوعة من 20 محرفاً فأكثر. لا توجد كلمة مرور افتراضية."
              />
              <AccountField
                label="تأكيد كلمة المرور"
                name="password-confirmation"
                secret
                dir="ltr"
                autoComplete="new-password"
                value={confirmation}
                onChange={event => setConfirmation(event.target.value)}
                required
                minLength={12}
                maxLength={128}
              />
              <AccountField
                label="PIN شخصي للقفل (اختياري الآن)"
                name="pin"
                secret
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onChange={event =>
                  setPin(event.target.value.replace(/\D/g, "").slice(0, 4))
                }
                pattern="[0-9]{4}"
                maxLength={4}
                hint="4 أرقام بالضبط. يلزم إعداده قبل فتح شاشات التشغيل."
              />
            </fieldset>
            {error && <AccountNotice tone="error">{error}</AccountNotice>}
            <SubmitButton busy={busy}>
              تفعيل الدخول المستقل <ArrowLeft size={18} />
            </SubmitButton>
          </form>
        </>
      )}
    </>
  );
}

function BackToLogin() {
  return (
    <Link href="/login" className="atpos-auth-back">
      <ArrowRight size={16} /> العودة لتسجيل الدخول
    </Link>
  );
}

export default AccountGate;
