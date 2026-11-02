const arabicDigits: Record<string, string> = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "٫": ".", "٬": "" };

export function parseHalala(input: string): number | null {
  const normalized = input.trim().replace(/[٠-٩٫٬]/g, char => arabicDigits[char]).replace(/,/g, ".");
  if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return null;
  const [riyal, fractional = ""] = normalized.split(".");
  const value = Number(riyal) * 100 + Number((fractional + "00").slice(0, 2));
  return Number.isSafeInteger(value) && value >= 0 && value <= 2_000_000_000 ? value : null;
}

export function formatSar(halala: number | null | undefined): string {
  return new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR", maximumFractionDigits: 2 }).format((halala ?? 0) / 100);
}

export function formatRiyal(halala: number | null | undefined): string {
  return new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((halala ?? 0) / 100);
}
