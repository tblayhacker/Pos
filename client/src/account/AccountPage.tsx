import { useState, type FormEvent } from "react";
import {
  BadgeCheck,
  Check,
  Clock3,
  KeyRound,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import {
  accountApi,
  accountErrorMessage,
  accountRoleLabels,
  accountStateLabels,
  validateNewPassword,
  type AccountUser,
} from "./api";
import { AccountField, AccountNotice, MailWarning, SubmitButton } from "./ui";

export interface AccountPageProps {
  user: AccountUser;
  mailConfigured: boolean;
  onChanged: () => Promise<unknown> | void;
  /** Optional on the standalone pending/PIN-setup view. Does not clear local operations. */
  onLogout?: () => Promise<unknown> | void;
}

/** Safe to show to pending users; it never mounts or requests any domain data. */
export function AccountPage({
  user,
  mailConfigured,
  onChanged,
  onLogout,
}: AccountPageProps) {
  const [logoutError, setLogoutError] = useState("");
  return (
    <div className="atpos-account" dir="rtl" lang="ar">
      <header className="atpos-account-heading">
        <div>
          <span className="atpos-auth-kicker">حسابك في A.T POS</span>
          <h2>هويتك وأمان الوصول</h2>
          <p>
            بيانات شخصية مستقلة. لا تشارك كلمة المرور أو رمز القفل مع الفريق.
          </p>
        </div>
        <span
          className={`atpos-account-badge atpos-account-badge--${user.accountStatus}`}
        >
          {user.accountStatus === "pending" ? (
            <Clock3 size={15} />
          ) : (
            <ShieldCheck size={15} />
          )}
          {accountStateLabels[user.accountStatus]}
        </span>
      </header>
      {user.accountStatus === "pending" && (
        <AccountNotice tone="warning">
          <strong>تم تسجيل حسابك؛ بانتظار موافقة الإدارة</strong>
          <span>
            لا تملك صلاحية الوصول إلى المبيعات أو المخزون الآن. ستعتمد الإدارة
            الحساب وتحدد دورك والفرع، ويمكنك هنا توثيق بريدك وإعداد أمان الحساب.
          </span>
        </AccountNotice>
      )}
      {user.accountStatus === "suspended" && (
        <AccountNotice tone="error">
          <strong>الحساب موقوف</strong>
          <span>
            الوصول إلى شاشات التشغيل غير متاح. راجع إدارة المنشأة؛ تغيير كلمة
            المرور لا يرفع الإيقاف.
          </span>
        </AccountNotice>
      )}
      {!user.hasPin && (
        <AccountNotice tone="warning">
          <strong>أكمل إعداد PIN قبل فتح مساحة العمل</strong>
          <span>
            اختر رمزاً شخصياً من 4 أرقام في قسم القفل أدناه. تُقفل الجلسة بعد 5
            دقائق خمول، ويحتاج فتح القفل إلى التحقق عبر الإنترنت.
          </span>
        </AccountNotice>
      )}
      {logoutError && <AccountNotice tone="error">{logoutError}</AccountNotice>}
      <div className="atpos-account-grid">
        <section className="atpos-account-card atpos-account-identity">
          <div className="atpos-account-section-heading">
            <span className="atpos-account-icon">
              <UserRound size={20} />
            </span>
            <div>
              <h3>الهوية الشخصية</h3>
              <p>بيانات حسابك المسجلة لدى المنشأة</p>
            </div>
          </div>
          <div className="atpos-account-avatar" aria-hidden="true">
            {(user.name || user.username).slice(0, 1)}
          </div>
          <h4>{user.name || user.username}</h4>
          <span className="atpos-account-username" dir="ltr">
            {user.username}
          </span>
          <dl className="atpos-account-details">
            <div>
              <dt>الدور</dt>
              <dd>
                {user.accountStatus === "pending"
                  ? "لم يُعتمد الدور بعد"
                  : accountRoleLabels[user.accountRole]}
              </dd>
            </div>
            <div>
              <dt>البريد الإلكتروني</dt>
              <dd dir="ltr">{user.email || "غير مسجل"}</dd>
            </div>
            <div>
              <dt>حالة البريد</dt>
              <dd
                className={
                  user.emailVerified ? "atpos-account-text-success" : ""
                }
              >
                {user.emailVerified ? "موثق" : "غير موثق"}
              </dd>
            </div>
            <div>
              <dt>رمز القفل</dt>
              <dd>{user.hasPin ? "مُعدّ · 4 أرقام" : "لم يُعدّ بعد"}</dd>
            </div>
            {user.branchName && (
              <div>
                <dt>الفرع المخصص</dt>
                <dd>{user.branchName}</dd>
              </div>
            )}
          </dl>
          <div className="atpos-auth-caption">
            تعديل الدور أو الفرع من اختصاص الإدارة. البريد للقراءة فقط؛ لا يتوفر
            تغيير البريد في هذا الإصدار.
          </div>
          {onLogout && (
            <button
              type="button"
              className="atpos-auth-button atpos-auth-button--secondary"
              onClick={() => {
                setLogoutError("");
                void Promise.resolve()
                  .then(onLogout)
                  .catch(error => setLogoutError(accountErrorMessage(error)));
              }}
            >
              تسجيل الخروج
            </button>
          )}
        </section>
        <div className="atpos-account-security">
          <EmailVerification
            user={user}
            mailConfigured={mailConfigured}
            onChanged={onChanged}
          />
          <PinSettings user={user} onChanged={onChanged} />
          <PasswordSettings onChanged={onChanged} />
        </div>
      </div>
      <div className="atpos-account-policy">
        <ShieldCheck size={18} />
        <span>
          قفل بعد 5 دقائق خمول · 5 محاولات PIN خاطئة تستلزم الدخول الكامل ·
          العمليات المعلقة تبقى محفوظة ولا تُحذف عند القفل أو تبديل الحساب.
        </span>
      </div>
    </div>
  );
}

function PasswordSettings({ onChanged }: Pick<AccountPageProps, "onChanged">) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const invalid = validateNewPassword(password, confirmation);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const result = await accountApi.password({
        currentPassword,
        newPassword: password,
      });
      setCurrentPassword("");
      setPassword("");
      setConfirmation("");
      setMessage(
        result.message ||
          "تم تغيير كلمة المرور وإلغاء الجلسات السابقة. قد يُطلب منك تسجيل الدخول مجدداً؛ استخدم كلمة المرور الجديدة."
      );
      await onChanged();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="atpos-account-card">
      <div className="atpos-account-section-heading">
        <span className="atpos-account-icon">
          <KeyRound size={20} />
        </span>
        <div>
          <h3>تغيير كلمة المرور</h3>
          <p>تحديثها يلغي الجلسات السابقة، وقد يتطلب دخولاً جديداً.</p>
        </div>
      </div>
      <form onSubmit={submit} className="atpos-auth-form">
        <fieldset className="atpos-auth-fieldset" disabled={busy}>
          <AccountField
            label="كلمة المرور الحالية"
            name="current-password"
            secret
            dir="ltr"
            autoComplete="current-password"
            value={currentPassword}
            onChange={event => setCurrentPassword(event.target.value)}
            required
            maxLength={128}
          />
          <div className="atpos-account-form-columns">
            <AccountField
              label="كلمة المرور الجديدة"
              name="new-password"
              secret
              dir="ltr"
              autoComplete="new-password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
              minLength={12}
              maxLength={128}
              hint="12–128 محرفاً بمزيج أحرف وأرقام ورموز، أو عبارة متنوعة من 20 محرفاً فأكثر."
            />
            <AccountField
              label="تأكيد كلمة المرور الجديدة"
              name="new-password-confirmation"
              secret
              dir="ltr"
              autoComplete="new-password"
              value={confirmation}
              onChange={event => setConfirmation(event.target.value)}
              required
              minLength={12}
              maxLength={128}
            />
          </div>
        </fieldset>
        {error && <AccountNotice tone="error">{error}</AccountNotice>}
        {message && <AccountNotice tone="success">{message}</AccountNotice>}
        <SubmitButton busy={busy}>تحديث كلمة المرور</SubmitButton>
      </form>
    </section>
  );
}

function PinSettings({
  user,
  onChanged,
}: Pick<AccountPageProps, "user" | "onChanged">) {
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{4}$/.test(pin)) {
      setError("أدخل PIN من 4 أرقام بالضبط.");
      return;
    }
    if (pin !== confirmation) {
      setError("رمزا PIN غير متطابقين.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await accountApi.pin({ password, pin });
      setPassword("");
      setPin("");
      setConfirmation("");
      setMessage(
        result.message || "تم حفظ رمز القفل الشخصي. لا يُعرض الرمز مجدداً."
      );
      await onChanged();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="atpos-account-card" id="account-pin">
      <div className="atpos-account-section-heading">
        <span className="atpos-account-icon">
          <ShieldCheck size={20} />
        </span>
        <div>
          <h3>{user.hasPin ? "تغيير PIN الشخصي" : "إعداد PIN الشخصي"}</h3>
          <p>4 أرقام لفتح قفل الخمول، وليست بديلاً عن كلمة المرور.</p>
        </div>
      </div>
      <form onSubmit={submit} className="atpos-auth-form">
        <fieldset className="atpos-auth-fieldset" disabled={busy}>
          <AccountField
            label="كلمة المرور لتأكيد هويتك"
            name="pin-password"
            secret
            dir="ltr"
            autoComplete="current-password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            required
            maxLength={128}
          />
          <div className="atpos-account-form-columns">
            <AccountField
              label="PIN الجديد"
              name="new-pin"
              secret
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              value={pin}
              onChange={event =>
                setPin(event.target.value.replace(/\D/g, "").slice(0, 4))
              }
              required
              minLength={4}
              maxLength={4}
              pattern="[0-9]{4}"
            />
            <AccountField
              label="تأكيد PIN"
              name="confirm-pin"
              secret
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              value={confirmation}
              onChange={event =>
                setConfirmation(
                  event.target.value.replace(/\D/g, "").slice(0, 4)
                )
              }
              required
              minLength={4}
              maxLength={4}
              pattern="[0-9]{4}"
            />
          </div>
        </fieldset>
        {error && <AccountNotice tone="error">{error}</AccountNotice>}
        {message && <AccountNotice tone="success">{message}</AccountNotice>}
        <SubmitButton busy={busy}>
          {user.hasPin ? "تحديث رمز القفل" : "حفظ رمز القفل"}
        </SubmitButton>
      </form>
      <p className="atpos-auth-caption">
        عند نسيان الرمز، سجّل الدخول بكلمة المرور ثم حدّثه هنا. لا يمكن فتح
        القفل محلياً دون التحقق من الخادم.
      </p>
    </section>
  );
}

function EmailVerification({
  user,
  mailConfigured,
  onChanged,
}: Pick<AccountPageProps, "user" | "mailConfigured" | "onChanged">) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const request = async () => {
    if (busy || !mailConfigured) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await accountApi.requestEmailVerification();
      setMessage(
        result.message ||
          "تم قبول طلب التحقق. راجع بريد الحساب إذا كان مؤهلاً للإرسال."
      );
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
    setMessage("");
    try {
      const result = await accountApi.confirmEmailVerification({
        code: code.trim(),
      });
      setCode("");
      setMessage(result.message || "تم توثيق البريد الإلكتروني.");
      await onChanged();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="atpos-account-card">
      <div className="atpos-account-section-heading">
        <span className="atpos-account-icon">
          {user.emailVerified ? <BadgeCheck size={20} /> : <Mail size={20} />}
        </span>
        <div>
          <h3>توثيق البريد الإلكتروني</h3>
          <p>توثيق البريد ضروري لاستعادة اسم المستخدم أو كلمة المرور.</p>
        </div>
      </div>
      {user.emailVerified ? (
        <div className="atpos-account-verified">
          <Check size={18} />
          <span>بريدك موثق</span>
          <b dir="ltr">{user.email}</b>
        </div>
      ) : (
        <>
          <MailWarning configured={mailConfigured} />
          <button
            type="button"
            className="atpos-auth-button atpos-auth-button--secondary"
            onClick={() => void request()}
            disabled={busy || !mailConfigured || !user.email}
          >
            <Mail size={17} />
            {busy ? "جارٍ التحقق…" : "طلب رمز توثيق البريد"}
          </button>
          <form
            className="atpos-auth-form atpos-auth-challenge"
            onSubmit={confirm}
          >
            <AccountField
              label="رمز التوثيق من بريدك"
              name="email-code"
              value={code}
              onChange={event =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
              }
              inputMode="numeric"
              dir="ltr"
              autoComplete="one-time-code"
              required
              maxLength={6}
              minLength={6}
              pattern="[0-9]{6}"
              disabled={busy}
              hint="يظهر الرمز في بريدك فقط. أدخله هنا قبل انتهاء صلاحيته."
            />
            <SubmitButton busy={busy}>تأكيد البريد</SubmitButton>
          </form>
        </>
      )}
      {error && <AccountNotice tone="error">{error}</AccountNotice>}
      {message && <AccountNotice tone="success">{message}</AccountNotice>}
    </section>
  );
}

export default AccountPage;
