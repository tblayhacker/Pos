import { formatSar } from "@/lib/money";

export const TIMEZONE = "Asia/Riyadh";
export const MIN_REPORT_DATE = "2000-01-01";
export const MAX_REPORT_DATE = "2099-12-31";
export type ReportTab =
  | "overview"
  | "sales"
  | "purchases"
  | "movements"
  | "returns"
  | "cash";
export type ReportRange = { from: string; to: string };
export type Preset = "today" | "yesterday" | "week" | "month" | "custom";
export const tabs: { id: ReportTab; label: string }[] = [
  { id: "overview", label: "نظرة عامة" },
  { id: "sales", label: "المبيعات" },
  { id: "purchases", label: "المشتريات" },
  { id: "movements", label: "حركة الأجهزة" },
  { id: "returns", label: "المرتجعات" },
  { id: "cash", label: "الصندوق" },
];
export const methodLabels: Record<string, string> = {
  cash: "نقد",
  mada_model: "مدى",
  mada: "مدى",
  card: "فيزا",
  visa: "فيزا",
  bank_transfer: "تحويل بنكي",
  tabby_model: "تابي",
  tabby: "تابي",
  tamara_model: "تمارا",
  tamara: "تمارا",
  emkan_model: "إمكان",
  emkan: "إمكان",
  other: "أخرى",
};
export const installmentMethods = new Set([
  "tabby_model",
  "tabby",
  "tamara_model",
  "tamara",
  "emkan_model",
  "emkan",
]);
export const movementLabels: Record<string, string> = {
  transfer: "تحويل فرع",
  custody: "عهدة خارجية",
  pending_sale: "بيع معلق",
  repair: "صيانة",
  maintenance: "صيانة",
};
export const stateLabels: Record<string, string> = {
  open: "مفتوحة",
  dispatched: "خارج المحل",
  returned: "عادت",
  received: "مستلمة",
  completed: "مكتملة",
  cancelled: "ملغاة",
  closed: "مقفلة",
  reopened: "أعيد فتحها",
  pending: "معلقة",
  in_transit: "قيد النقل",
  sold: "تم البيع",
  active: "مفتوحة",
  accepted: "تم الاستلام",
  finalized: "بيع مكتمل",
};
export const conditionLabels: Record<string, string> = {
  new: "جديد",
  used: "مستعمل",
  refurbished: "مجدد",
};
export const confirmationLabels: Record<string, string> = {
  recorded: "مسجل فقط",
  pending: "بانتظار التحقق",
  manual_confirmed: "مراجع يدوياً",
  manual_reviewed: "مراجع يدوياً",
  manually_confirmed: "مراجع يدوياً",
  provider_confirmed: "مؤكد من المزود",
};
export const money = (value: number | null | undefined) =>
  value == null ? "غير متاح" : formatSar(value);
export const count = (value: number) =>
  new Intl.NumberFormat("ar-SA").format(value);
export function todayKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    calendar: "gregory",
  }).format(now);
}
export function shiftDay(key: string, amount: number): string {
  const date = new Date(`${key}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
export function presetRange(
  preset: Exclude<Preset, "custom">,
  today = todayKey()
): ReportRange {
  if (preset === "yesterday") {
    const yesterday = shiftDay(today, -1);
    return { from: yesterday, to: yesterday };
  }
  if (preset === "week") {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    return { from: shiftDay(today, -((weekday + 1) % 7)), to: today };
  }
  if (preset === "month") return { from: `${today.slice(0, 7)}-01`, to: today };
  return { from: today, to: today };
}
export function validDateKey(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= MIN_REPORT_DATE &&
    value <= MAX_REPORT_DATE &&
    !Number.isNaN(new Date(`${value}T12:00:00Z`).valueOf()) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function rangeError(range: ReportRange): string | null {
  if (!validDateKey(range.from) || !validDateKey(range.to))
    return "اختر تاريخي بداية ونهاية صالحين.";
  if (range.from < MIN_REPORT_DATE || range.to > MAX_REPORT_DATE)
    return "اختر تاريخاً بين عامي ٢٠٠٠ و٢٠٩٩.";
  if (range.from > range.to)
    return "تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.";
  if ((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 > 92)
    return "اختر فترة لا تتجاوز ٩٣ يوماً شاملة البداية والنهاية.";
  return null;
}
export function dateLabel(
  value: string | Date | null | undefined,
  withTime = false
): string {
  if (!value) return "غير محدد";
  const date =
    value instanceof Date
      ? value
      : new Date(
          /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value
        );
  if (Number.isNaN(date.valueOf())) return "غير محدد";
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: TIMEZONE,
    calendar: "gregory",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(date);
}
export function rangeLabel(range: ReportRange): string {
  return range.from === range.to
    ? dateLabel(range.from)
    : `${dateLabel(range.from)} — ${dateLabel(range.to)}`;
}
export function safeTab(value: string): ReportTab | undefined {
  return tabs.find(tab => tab.id === value)?.id;
}
