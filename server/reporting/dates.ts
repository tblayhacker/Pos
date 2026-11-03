import type { ReportRange } from "../../shared/reporting";

const DAY_MS = 86_400_000;
const SAUDI_OFFSET_MS = 10_800_000;
export const REPORT_MAX_DAYS = 93;
export const REPORT_ROW_LIMIT = 10_000;

/** Accept only real, zero-padded Gregorian calendar dates, never JS rollover. */
export function isReportDateKey(value: string): boolean {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "2000-01-01" ||
    value > "2099-12-31"
  )
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function saudiDateKey(value: Date | string): string {
  const instant = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(instant.getTime()))
    throw new RangeError("تاريخ السجل غير صالح.");
  return new Date(instant.getTime() + SAUDI_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

export function resolveReportRange(from: string, to: string): ReportRange {
  if (!isReportDateKey(from) || !isReportDateKey(to)) {
    throw new RangeError(
      "أدخل تاريخاً ميلادياً صحيحاً بين 2000 و2099 بصيغة YYYY-MM-DD."
    );
  }
  const start = new Date(`${from}T00:00:00.000Z`).getTime() - SAUDI_OFFSET_MS;
  const end =
    new Date(`${to}T00:00:00.000Z`).getTime() - SAUDI_OFFSET_MS + DAY_MS;
  const days = (end - start) / DAY_MS;
  if (!Number.isInteger(days) || days < 1 || days > REPORT_MAX_DAYS) {
    throw new RangeError(
      "اختر فترة من يوم واحد إلى 93 يوماً شاملة تاريخي البداية والنهاية."
    );
  }
  return {
    from,
    to,
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    timezone: "Asia/Riyadh",
    days,
  };
}

export function reportDateKeys(range: ReportRange): string[] {
  return Array.from({ length: range.days }, (_, day) =>
    saudiDateKey(new Date(new Date(range.start).getTime() + day * DAY_MS))
  );
}

export function isInReportRange(
  value: Date | string,
  range: ReportRange
): boolean {
  const time = new Date(value).getTime();
  return (
    time >= new Date(range.start).getTime() &&
    time < new Date(range.end).getTime()
  );
}
