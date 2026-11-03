import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  MailWarning as MailWarningIcon,
  ShieldCheck,
} from "lucide-react";
import "./account.css";

export function AccountField({
  label,
  hint,
  secret = false,
  className = "",
  id: suppliedId,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  secret?: boolean;
}) {
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const [visible, setVisible] = useState(false);
  return (
    <div className={`atpos-auth-field ${className}`}>
      <label htmlFor={id}>
        {label}
        {props.required && (
          <span className="atpos-auth-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      <div className="atpos-auth-input-wrap">
        <input
          {...props}
          id={id}
          type={
            secret ? (visible ? "text" : "password") : (props.type ?? "text")
          }
          aria-describedby={hint ? `${id}-hint` : props["aria-describedby"]}
          className={secret ? "atpos-auth-secret-input" : undefined}
        />
        {secret && (
          <button
            className="atpos-auth-reveal"
            type="button"
            aria-label={visible ? `إخفاء ${label}` : `إظهار ${label}`}
            aria-pressed={visible}
            onClick={() => setVisible(value => !value)}
            disabled={props.disabled}
          >
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
      {hint && (
        <small id={`${id}-hint`} className="atpos-auth-hint">
          {hint}
        </small>
      )}
    </div>
  );
}

export function AccountNotice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warning" | "error" | "success";
}) {
  const Icon =
    tone === "error"
      ? AlertCircle
      : tone === "success"
        ? CheckCircle2
        : ShieldCheck;
  return (
    <div
      className={`atpos-auth-notice atpos-auth-notice--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <Icon size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

export function MailWarning({
  configured,
}: {
  configured: boolean | undefined;
}) {
  if (configured !== false) return null;
  return (
    <div className="atpos-auth-notice atpos-auth-notice--warning" role="status">
      <MailWarningIcon size={19} aria-hidden="true" />
      <div>
        <strong>البريد الإلكتروني غير مهيأ حالياً</strong>
        <span>
          لا يمكن إرسال رموز الاستعادة أو التحقق الآن. لم تُرسل أي رسالة؛ تواصل
          مع مسؤول المنشأة لتهيئة البريد.
        </span>
      </div>
    </div>
  );
}

export function SubmitButton({
  busy,
  children,
  disabled = false,
}: {
  busy: boolean;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      className="atpos-auth-button atpos-auth-button--primary"
      type="submit"
      disabled={busy || disabled}
    >
      {busy ? (
        <>
          <Loader2
            size={18}
            className="atpos-auth-spinner"
            aria-hidden="true"
          />{" "}
          جارٍ التحقق…
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function AccountBrand({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`atpos-auth-brand ${compact ? "atpos-auth-brand--compact" : ""}`}
    >
      <img src="/m-mark.svg" alt="شعار M" width="48" height="48" />
      <div>
        <strong dir="ltr">A.T POS</strong>
        <span>نقاط البيع وإدارة الفروع</span>
      </div>
    </div>
  );
}

export function AccountRights() {
  return (
    <footer className="atpos-auth-rights">
      <b dir="ltr">ENG.AMOOODI</b>
      <span>جميع حقوق التطوير محفوظة</span>
    </footer>
  );
}
