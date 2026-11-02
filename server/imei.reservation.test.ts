import { describe, expect, it } from "vitest";
import { normalizeImei, queuedOperationHasImei } from "../client/src/lib/imei";

describe("local IMEI reservation checks", () => {
  const imei = "352099001234567";
  it("rejects a new purchase of an IMEI sold in a locally queued sale", () => {
    expect(queuedOperationHasImei("sale", { items: [{ imei }] }, imei)).toBe(true);
  });
  it("matches a queued trade-in and purchase without conflating unrelated devices", () => {
    expect(queuedOperationHasImei("sale", { tradeIn: { imei } }, imei)).toBe(true);
    expect(queuedOperationHasImei("purchase", { imei }, imei)).toBe(true);
    expect(queuedOperationHasImei("sale", { items: [{ imei: "123456789012345" }] }, imei)).toBe(false);
  });
  it("normalizes Arabic and Persian digits and handles incomplete payload safely", () => {
    expect(normalizeImei("٣٥٢۰۹۹٠٠١٢٣٤٥٦٧")).toBe(imei);
    expect(queuedOperationHasImei("sale", null, imei)).toBe(false);
    expect(queuedOperationHasImei("sale", {}, imei)).toBe(false);
  });
});
