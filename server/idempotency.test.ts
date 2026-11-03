import { describe, expect, it } from "vitest";
import {
  hashOperationInput,
  verifyOperationReplay,
  type ReplayReceipt,
  type ReplayRecord,
} from "./idempotency";

const purchasedAt = new Date("2026-10-01T10:30:00.123Z");
const tradeIn = {
  personName: "Fixture Person",
  identityNumber: "fixture-identity",
  imei: "352099001234568",
  company: "Fixture Company",
  model: "Fixture Model",
  color: "black",
  capacity: "128GB",
  condition: "used",
  costHalala: 100,
  purchasedAt,
};
const sale = {
  transactionId: "fixture-sale-001",
  branchId: 1,
  customerId: 8,
  subtotalHalala: 1100,
  totalHalala: 1000,
  belowCostReason: "Fixture reason",
  tradeIn,
  items: [{ imei: "352099001234567", unitPriceHalala: 1100 }],
  payments: [{ method: "cash", amountHalala: 1000 }],
  status: "completed" as const,
};
const purchase = {
  ...tradeIn,
  transactionId: "fixture-purchase-001",
  branchId: 1,
  supplierId: 9,
  paymentMethod: "cash",
  status: "completed" as const,
};

const hashSale = (input = sale) => hashOperationInput("sale", input);

describe("canonical operation fingerprints", () => {
  it("is deterministic, SHA-256-sized, deeply key-sorted and Date ISO normalized", () => {
    const reordered: Record<string, unknown> = Object.fromEntries(
      Object.entries(sale).reverse()
    );
    reordered.tradeIn = Object.fromEntries(Object.entries(tradeIn).reverse());
    expect(
      hashOperationInput("sale", { ...reordered, status: "completed" })
    ).toBe(hashSale());
    expect(hashSale()).toMatch(/^[a-f0-9]{64}$/);
    expect(hashSale()).toBe(hashSale());
    expect(
      hashOperationInput("sale", {
        ...sale,
        tradeIn: { ...tradeIn, purchasedAt: "2026-10-01T10:30:00.123Z" },
      })
    ).toBe(hashSale());
    expect(
      hashSale({
        ...sale,
        tradeIn: {
          ...tradeIn,
          purchasedAt: new Date("2026-10-01T12:30:00.123+02:00"),
        },
      })
    ).toBe(hashSale());
  });

  it("ignores only the transient top-level sync status", () => {
    expect(
      hashOperationInput("sale", { ...sale, status: "pending_sync" })
    ).toBe(hashSale());
    expect(
      hashOperationInput("purchase", { ...purchase, status: "pending_sync" })
    ).toBe(hashOperationInput("purchase", purchase));
    expect(hashOperationInput("purchase", sale)).not.toBe(hashSale());
  });

  it.each([
    ["transaction ID", { transactionId: "fixture-sale-002" }],
    ["branch", { branchId: 2 }],
    ["customer", { customerId: 10 }],
    ["subtotal", { subtotalHalala: 1101 }],
    ["total", { totalHalala: 1001 }],
    ["reason", { belowCostReason: "A different reason" }],
    ["items", { items: [{ ...sale.items[0], imei: "352099001234569" }] }],
    ["item price", { items: [{ ...sale.items[0], unitPriceHalala: 1101 }] }],
    ["payment method", { payments: [{ method: "card", amountHalala: 1000 }] }],
    ["payment amount", { payments: [{ method: "cash", amountHalala: 1001 }] }],
    ["removed trade-in", { tradeIn: undefined }],
  ])("binds sale %s", (_label, patch) => {
    expect(hashOperationInput("sale", { ...sale, ...patch })).not.toBe(
      hashSale()
    );
  });

  it.each([
    ["personName", "Another Person"],
    ["identityNumber", "another-fixture-identity"],
    ["imei", "352099001234569"],
    ["company", "Another Company"],
    ["model", "Another Model"],
    ["color", "white"],
    ["capacity", "256GB"],
    ["condition", "new"],
    ["costHalala", 101],
    ["purchasedAt", new Date("2026-10-01T10:30:00.124Z")],
  ])("binds every trade-in/purchase field: %s", (key, value) => {
    expect(
      hashOperationInput("sale", {
        ...sale,
        tradeIn: { ...tradeIn, [key]: value },
      })
    ).not.toBe(hashSale());
    expect(
      hashOperationInput("purchase", { ...purchase, [key]: value })
    ).not.toBe(hashOperationInput("purchase", purchase));
  });

  it.each([
    ["supplier", { supplierId: 10 }],
    ["payment method", { paymentMethod: "card" }],
    ["branch", { branchId: 2 }],
    ["transaction ID", { transactionId: "fixture-purchase-002" }],
  ])("binds purchase %s", (_label, patch) => {
    expect(hashOperationInput("purchase", { ...purchase, ...patch })).not.toBe(
      hashOperationInput("purchase", purchase)
    );
  });

  it("preserves array order and distinguishes absent optional logical fields", () => {
    const items = [
      ...sale.items,
      { imei: "352099001234569", unitPriceHalala: 1 },
    ];
    expect(hashOperationInput("sale", { ...sale, items })).not.toBe(
      hashOperationInput("sale", { ...sale, items: [...items].reverse() })
    );
    expect(
      hashOperationInput("sale", { ...sale, customerId: undefined })
    ).not.toBe(hashSale());
  });
});

describe("fail-closed replay identity and scope", () => {
  const existing: ReplayRecord = {
    id: 42,
    transactionId: sale.transactionId,
    branchId: 1,
    createdBy: 7,
  };
  const receipt: ReplayReceipt = {
    kind: "sale",
    transactionId: sale.transactionId,
    requestHash: hashSale(),
    actorId: 7,
    branchId: 1,
    resultId: 42,
  };
  const request = {
    kind: "sale" as const,
    transactionId: sale.transactionId,
    actorId: 7,
    branchId: 1,
    requestHash: hashSale(),
    existing,
    receipt,
  };

  it("returns only the matched record ID", () => {
    expect(verifyOperationReplay(request)).toBe(42);
  });

  it("rejects historical rows without inventing fingerprints or false success", () => {
    expect(() =>
      verifyOperationReplay({ ...request, receipt: undefined })
    ).toThrow(/دون بصمة.*المدير/);
  });

  it.each([
    ["different authenticated actor", { actorId: 8 }],
    ["different requested branch", { branchId: 2 }],
    ["different operation kind", { kind: "purchase" as const }],
    ["different payload", { requestHash: "0".repeat(64) }],
    ["missing actual record", { existing: undefined }],
    ["different record creator", { existing: { ...existing, createdBy: 8 } }],
    ["different actual branch", { existing: { ...existing, branchId: 2 } }],
    [
      "different actual transaction",
      { existing: { ...existing, transactionId: "other-transaction" } },
    ],
    ["different receipt actor", { receipt: { ...receipt, actorId: 8 } }],
    ["different receipt branch", { receipt: { ...receipt, branchId: 2 } }],
    [
      "different receipt kind",
      { receipt: { ...receipt, kind: "purchase" as const } },
    ],
    [
      "different receipt transaction",
      { receipt: { ...receipt, transactionId: "other-transaction" } },
    ],
    ["different result ID", { receipt: { ...receipt, resultId: 43 } }],
  ])("rejects %s with CONFLICT and no payload exposure", (_label, patch) => {
    let error: unknown;
    try {
      verifyOperationReplay({ ...request, ...patch });
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(String(error)).not.toContain(tradeIn.identityNumber);
    expect(String(error)).not.toContain(tradeIn.personName);
    expect(String(error)).not.toContain(hashSale());
  });
});
