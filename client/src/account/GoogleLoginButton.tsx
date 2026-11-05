import { useEffect, useState } from "react";
import { AccountNotice } from "./ui";
import { accountErrorMessage } from "./api";
import "./google-login.css";

type GoogleStatus = { configured: boolean; authOrigin: string };
const messages: Record<string, string> = {
  expired:
    "انتهى تحقق Google أو لم يحتفظ المتصفح بملف التحقق. ابدأ الدخول مجدداً في نافذة مستقلة.",
  denied:
    "لم يكتمل دخول Google. يلزم حساب POS نشط وبريد موثق مطابق؛ لم تُغيّر صلاحياتك أو كلمة مرورك.",
  unavailable:
    "تعذر الاتصال بخدمة Google أو الحسابات. يبقى الدخول بالبريد وكلمة المرور متاحاً.",
  not_configured: "دخول Google غير مهيأ بعد؛ استخدم بريدك وكلمة مرور A.T POS.",
};
export function GoogleLoginButton({
  disabled = false,
}: {
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const failure = new URLSearchParams(window.location.search).get(
      "google_error"
    );
    if (failure) {
      setError(messages[failure] || messages.denied);
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname
      );
    }
    fetch("/api/google/status", {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data: unknown) => {
        if (
          data &&
          typeof data === "object" &&
          "configured" in data &&
          "authOrigin" in data &&
          typeof data.configured === "boolean" &&
          typeof data.authOrigin === "string"
        )
          setStatus(data as GoogleStatus);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "تعذر التحقق من حالة Google. استخدم الدخول بالبريد وكلمة المرور."
          );
      });
    return () => controller.abort();
  }, []);
  const start = async () => {
    if (!status?.configured || busy || disabled) return;
    if (window.location.origin !== status.authOrigin) {
      window.location.assign(`${status.authOrigin}/login`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/google/start", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-ATPOS-Request": "1" },
        body: "{}",
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.error === "string" ? data.error : "تعذر بدء تسجيل Google"
        );
      const url = new URL(data.authorizationUrl);
      if (
        url.origin !== "https://accounts.google.com" ||
        url.pathname !== "/o/oauth2/v2/auth"
      )
        throw new Error("استجابة Google غير صالحة");
      window.location.assign(url.href);
    } catch (cause) {
      setError(accountErrorMessage(cause));
      setBusy(false);
    }
  };
  return (
    <section className="atpos-google-login" aria-label="الدخول باستخدام Google">
      <div className="atpos-auth-divider">
        <span>أو بحساب Google المرتبط</span>
      </div>
      <button
        type="button"
        className="atpos-auth-button atpos-auth-button--secondary"
        disabled={disabled || busy || !status?.configured}
        onClick={start}
        aria-busy={busy}
      >
        <span className="atpos-google-g" aria-hidden="true">
          G
        </span>
        {busy ? "جارٍ الاتصال بـ Google…" : "الدخول باستخدام Google"}
      </button>
      <p className="atpos-auth-caption">
        {status?.configured
          ? window.location.origin === status.authOrigin
            ? "للحسابات الموجودة فقط وبريد موثق مطابق؛ تبقى الصلاحيات كما هي."
            : "يفتح Google على الموقع المنشور. جلسة المعاينة تبقى مستقلة."
          : status === null
            ? "جارٍ التحقق من إعداد Google…"
            : "Google غير مهيأ بعد. الدخول بالبريد وكلمة مرور النظام متاح."}
      </p>
      <p className="atpos-auth-caption">
        <a href="/privacy">ما البيانات المستخدمة عند الدخول بـGoogle؟</a>
      </p>
      {error && <AccountNotice tone="error">{error}</AccountNotice>}
    </section>
  );
}
