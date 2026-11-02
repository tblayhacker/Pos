import { describe, expect, it } from "vitest";
import { isApprovedInitialAdminEmail } from "./db";
import {
  MYSQL_INT_MAX,
  dashboardDateKeys,
  escapeLikeTerm,
  inventorySearchTerms,
  isLastFourImeiSearch,
  resolveDashboardDateRange,
  sumMySqlInt,
} from "./pos.helpers";

describe("initial administrator allowlist", () => {
  it("matches the approved address after harmless case and whitespace normalization", () => {
    expect(isApprovedInitialAdminEmail("  SMROON.AR@gmail.com ")).toBe(true);
  });

  it("does not grant near matches or missing emails", () => {
    expect(isApprovedInitialAdminEmail("smroon.ar+test@gmail.com")).toBe(false);
    expect(isApprovedInitialAdminEmail(null)).toBe(false);
    expect(isApprovedInitialAdminEmail(undefined)).toBe(false);
  });
});

describe("inventory search helpers", () => {
  it("normalizes Arabic IMEI digits and retains multiword terms", () => {
    expect(inventorySearchTerms("  آيفون ١٢  ")).toEqual(["آيفون", "12"]);
  });

  it("recognizes only a single four-digit suffix search and escapes LIKE literals", () => {
    expect(isLastFourImeiSearch(inventorySearchTerms("٤٥٦٧"))).toBe(true);
    expect(isLastFourImeiSearch(inventorySearchTerms("4567 pro"))).toBe(false);
    expect(escapeLikeTerm("a%_b\\c")).toBe("a\\%\\_b\\\\c");
  });
});

describe("bounded POS report helpers", () => {
  it("rejects sale subtotals that cannot fit the MySQL signed INT", () => {
    expect(sumMySqlInt([MYSQL_INT_MAX])).toBe(MYSQL_INT_MAX);
    expect(() => sumMySqlInt([MYSQL_INT_MAX, 1])).toThrow(RangeError);
  });

  it("uses a seven-day default report and prevents unbounded report ranges", () => {
    const range = resolveDashboardDateRange(
      undefined,
      undefined,
      new Date("2026-11-02T15:00:00.000Z")
    );
    expect(dashboardDateKeys(range)).toEqual([
      "2026-10-27",
      "2026-10-28",
      "2026-10-29",
      "2026-10-30",
      "2026-10-31",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(() =>
      resolveDashboardDateRange(new Date("2026-01-01"), new Date("2026-02-15"))
    ).toThrow(RangeError);
  });
});
