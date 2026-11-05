export function normalizeImei(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[٠-٩۰-۹]/g, digit => {
    const arabic = "٠١٢٣٤٥٦٧٨٩".indexOf(digit);
    return String(arabic >= 0 ? arabic : "۰۱۲۳۴۵۶۷۸۹".indexOf(digit));
  }).replace(/\D/g, "");
}
export function queuedOperationHasImei(kind: "sale" | "purchase" | "stockAddition", payload: unknown, imei: string): boolean {
  if (!payload || typeof payload !== "object") return false;
  const value = payload as { imei?: unknown; tradeIn?: { imei?: unknown }; items?: Array<{ imei?: unknown }> };
  const target = normalizeImei(imei);
  if (!target) return false;
  if (kind === "purchase" || kind === "stockAddition") return normalizeImei(value.imei) === target;
  return normalizeImei(value.tradeIn?.imei) === target || (Array.isArray(value.items) && value.items.some(item => normalizeImei(item.imei) === target));
}
