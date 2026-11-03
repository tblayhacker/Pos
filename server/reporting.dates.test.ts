import { describe, expect, it } from "vitest";
import {
  isInReportRange,
  isReportDateKey,
  reportDateKeys,
  resolveReportRange,
  saudiDateKey,
} from "./reporting/dates";

describe("Saudi reporting calendar", () => {
  it("uses inclusive date keys and exclusive next Saudi midnight", () => {
    const range = resolveReportRange("2026-11-02", "2026-11-02");
    expect(range).toEqual({
      from: "2026-11-02",
      to: "2026-11-02",
      start: "2026-11-01T21:00:00.000Z",
      end: "2026-11-02T21:00:00.000Z",
      timezone: "Asia/Riyadh",
      days: 1,
    });
    expect(isInReportRange("2026-11-01T20:59:59.999Z", range)).toBe(false);
    expect(isInReportRange("2026-11-01T21:00:00.000Z", range)).toBe(true);
    expect(isInReportRange("2026-11-02T20:59:59.999Z", range)).toBe(true);
    expect(isInReportRange("2026-11-02T21:00:00.000Z", range)).toBe(false);
    expect(saudiDateKey("2026-11-02T21:00:00.000Z")).toBe("2026-11-03");
  });
  it.each([
    "2026-02-29",
    "2025-02-29",
    "2026-04-31",
    "2026-00-01",
    "2026-13-01",
    "2026-11-00",
    "2026-11-31",
    "2026-2-03",
    "2026-11-02T00:00:00Z",
    "0000-01-01",
    "1999-12-31",
    "2100-01-01",
    "garbage",
  ])("rejects calendar-invalid date %s without JS rollover", value => {
    expect(isReportDateKey(value)).toBe(false);
    expect(() => resolveReportRange(value, "2026-11-02")).toThrow(RangeError);
  });
  it("supports leap days and month/year boundaries", () => {
    expect(isReportDateKey("2024-02-29")).toBe(true);
    expect(
      reportDateKeys(resolveReportRange("2024-02-28", "2024-03-01"))
    ).toEqual(["2024-02-28", "2024-02-29", "2024-03-01"]);
    expect(
      reportDateKeys(resolveReportRange("2025-12-31", "2026-01-02"))
    ).toEqual(["2025-12-31", "2026-01-01", "2026-01-02"]);
  });
  it("allows exactly 93 inclusive days, never reversed or 94 days", () => {
    expect(resolveReportRange("2026-01-01", "2026-04-03").days).toBe(93);
    expect(
      reportDateKeys(resolveReportRange("2026-01-01", "2026-04-03"))
    ).toHaveLength(93);
    expect(() => resolveReportRange("2026-01-01", "2026-04-04")).toThrow("93");
    expect(() => resolveReportRange("2026-11-03", "2026-11-02")).toThrow(
      RangeError
    );
  });
});
