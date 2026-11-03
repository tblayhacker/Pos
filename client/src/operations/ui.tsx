import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const operationMethodLabels: Record<string, string> = {
  cash: "نقد",
  mada_model: "مدى",
  card: "فيزا",
  bank_transfer: "تحويل بنكي",
  tabby_model: "تابي",
  tamara_model: "تمارا",
  emkan_model: "إمكان",
  other: "أخرى",
};
export const operationKindLabels: Record<string, string> = {
  transfer: "تحويل فرع",
  custody: "عهدة خارجية",
  pending_sale: "بيع معلق",
  repair: "صيانة",
};
export const operationStatusLabels: Record<string, string> = {
  open: "خارج المحل / قيد المتابعة",
  received: "استلمه الفرع",
  returned: "عاد للمحل",
  sold: "بيع مكتمل",
  cancelled: "ملغاة",
  recorded: "مسجل دون تأكيد",
  manual_confirmed: "راجعها المدير يدوياً",
  provider_confirmed: "مؤكد من المزود",
  failed: "غير مقبول",
};
export function saudiToday() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (key: Intl.DateTimeFormatPartTypes) =>
    parts.find(part => part.type === key)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function queryDate() {
  const value = new URLSearchParams(window.location.search).get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return saudiToday();
  const parsed = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
    ? value
    : saudiToday();
}
export const operationDate = (value: string | Date | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("ar-SA", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Riyadh",
        calendar: "gregory",
      }).format(new Date(value))
    : "—";
export function OpsField({
  label,
  children,
  full = false,
}: {
  label: string;
  children: ReactNode;
  full?: boolean;
}) {
  return (
    <label className={`form-field ops-field ${full ? "full" : ""}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}
export function OpsDialog({
  title,
  description,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={value => {
        if (!value && !busy) onClose();
      }}
    >
      <DialogContent className="ops-dialog" dir="rtl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function OpsFeedback({
  error,
  success,
}: {
  error?: string | null;
  success?: string | null;
}) {
  if (error)
    return (
      <div className="error-inline" role="alert">
        <AlertCircle size={17} />
        {error}
      </div>
    );
  return success ? (
    <div className="notice" role="status">
      <CheckCircle2 size={17} />
      {success}
    </div>
  ) : null;
}
export function OpsConnection({ online }: { online: boolean }) {
  return !online ? (
    <div className="notice warning">
      <AlertCircle size={18} />
      <div>
        <strong>لا يوجد اتصال</strong>التسجيل والتحصيل والتقفيل يحتاج تحققاً
        مركزياً. البيانات المعروضة آخر قراءة فقط، ولن تُنشأ حركة محلية غير
        مؤكدة.
      </div>
    </div>
  ) : null;
}
export function OpsRefresh({
  onClick,
  busy,
  disabled,
}: {
  onClick: () => void;
  busy: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="button"
      onClick={onClick}
      disabled={disabled || busy}
    >
      <RefreshCw size={16} className={busy ? "ops-spinning" : undefined} />
      تحديث
    </button>
  );
}
