export const MYSQL_INT_MAX = 2_147_483_647;

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const DAY_MS = 24 * 60 * 60 * 1000;
const SAUDI_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Converts Arabic numeral glyphs to the ASCII digits stored in IMEIs. */
export function normalizeArabicDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => {
    const arabicIndex = ARABIC_INDIC_DIGITS.indexOf(digit);
    return arabicIndex >= 0
      ? String(arabicIndex)
      : String(EASTERN_ARABIC_DIGITS.indexOf(digit));
  });
}

export function inventorySearchTerms(query: string): string[] {
  return normalizeArabicDigits(query)
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** Escapes MySQL LIKE metacharacters while preserving the intended literal search. */
export function escapeLikeTerm(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

export function isLastFourImeiSearch(terms: string[]): boolean {
  return terms.length === 1 && /^\d{4}$/.test(terms[0]!);
}

export function sumMySqlInt(values: number[]): number {
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(total) || total < 0 || total > MYSQL_INT_MAX) {
    throw new RangeError("Amount must fit in a MySQL signed INT.");
  }
  return total;
}

export type DashboardDateRange = {
  /** Inclusive instant for the first Saudi calendar date. */
  start: Date;
  /** Exclusive instant after the last Saudi calendar date. */
  end: Date;
};

function saudiCalendarStart(value: Date): Date {
  const saudiClock = new Date(value.getTime() + SAUDI_OFFSET_MS);
  return new Date(
    Date.UTC(
      saudiClock.getUTCFullYear(),
      saudiClock.getUTCMonth(),
      saudiClock.getUTCDate()
    ) - SAUDI_OFFSET_MS
  );
}

function addDays(value: Date, days: number): Date {
  return new Date(value.getTime() + days * DAY_MS);
}

function saudiDateKey(value: Date): string {
  return new Date(value.getTime() + SAUDI_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Returns an inclusive Saudi calendar-date reporting range as [start, end).
 * Explicit end dates include their entire Saudi date. A missing bound is filled
 * with seven Saudi dates; all ranges remain bounded to 30 days.
 */
export function resolveDashboardDateRange(
  startDate?: Date,
  endDate?: Date,
  now = new Date()
): DashboardDateRange {
  const startDay = startDate ? saudiCalendarStart(startDate) : undefined;
  const endExclusive = endDate
    ? addDays(saudiCalendarStart(endDate), 1)
    : undefined;
  const end =
    endExclusive ??
    (startDay ? addDays(startDay, 7) : addDays(saudiCalendarStart(now), 1));
  const start = startDay ?? addDays(end, -7);
  const durationDays = (end.getTime() - start.getTime()) / DAY_MS;

  if (
    !Number.isInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > 30
  ) {
    throw new RangeError("Dashboard reports support ranges from 1 to 30 days.");
  }

  return { start, end };
}

export function dashboardDateKeys(range: DashboardDateRange): string[] {
  const keys: string[] = [];
  for (let day = range.start; day < range.end; day = addDays(day, 1)) {
    keys.push(saudiDateKey(day));
  }
  return keys;
}
