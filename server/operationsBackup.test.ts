import { getTableName } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  deleteOperationsForRestore,
  exportOperationsBackup,
  hasOperationsData,
  operationsBackupFields,
  operationsBackupSchema,
  restoreOperationsAfterLegacy,
  validateOperationsBackupRelations,
  type OperationsBackupData,
  type OperationsBackupLegacyData,
  type OperationsBackupReader,
  type OperationsBackupWriter,
} from "./operationsBackup";

// Compile-only contracts: this type import is erased, never loading server/db.
type ActualDatabase = NonNullable<
  Awaited<ReturnType<typeof import("./db").getDb>>
>;
type ActualTransaction = Parameters<
  Parameters<ActualDatabase["transaction"]>[0]
>[0];
type Assert<T extends true> = T;
type DatabaseReaderCompatible = Assert<
  ActualDatabase extends OperationsBackupReader ? true : false
>;
type DatabaseWriterCompatible = Assert<
  ActualDatabase extends OperationsBackupWriter ? true : false
>;
type TransactionReaderCompatible = Assert<
  ActualTransaction extends OperationsBackupReader ? true : false
>;
type TransactionWriterCompatible = Assert<
  ActualTransaction extends OperationsBackupWriter ? true : false
>;

// No runtime server/db import, DB connection, migration, or real write is used.
const at = new Date("2026-11-02T10:00:00.000Z");
const hash = "a".repeat(64);
const userIds = new Set([7, 8]);
const keys = Object.keys(
  operationsBackupFields
) as (keyof OperationsBackupData)[];
const empty = (): OperationsBackupData => ({
  deviceMovements: [],
  movementPayments: [],
  cashDays: [],
  cashEntries: [],
  cashClosings: [],
  operationReceipts: [],
});
function fixture(): {
  data: OperationsBackupData;
  legacy: OperationsBackupLegacyData;
} {
  const data: OperationsBackupData = {
    deviceMovements: [
      {
        id: 1,
        requestId: "movement-001",
        requestHash: hash,
        deviceId: 11,
        imei: "352099001234561",
        branchId: 1,
        destinationBranchId: null,
        kind: "pending_sale",
        status: "open",
        recipientName: "Fixture recipient",
        reason: "Fixture reason",
        dueAt: null,
        dispatchedAt: at,
        createdBy: 7,
        closedAt: null,
        closedBy: null,
        saleId: null,
        expectedAmountHalala: 1000,
        costHalala: 600,
      },
      {
        id: 2,
        requestId: "movement-002",
        requestHash: hash,
        deviceId: 12,
        imei: "352099001234562",
        branchId: 1,
        destinationBranchId: 2,
        kind: "transfer",
        status: "received",
        recipientName: "Fixture destination",
        reason: "Fixture transfer",
        dueAt: at,
        dispatchedAt: at,
        createdBy: 7,
        closedAt: at,
        closedBy: 8,
        saleId: null,
        expectedAmountHalala: null,
        costHalala: 500,
      },
      {
        id: 3,
        requestId: "movement-003",
        requestHash: hash,
        deviceId: 13,
        imei: "352099001234563",
        branchId: 1,
        destinationBranchId: null,
        kind: "pending_sale",
        status: "sold",
        recipientName: "Fixture buyer",
        reason: "Fixture sale",
        dueAt: null,
        dispatchedAt: at,
        createdBy: 7,
        closedAt: at,
        closedBy: 8,
        saleId: 50,
        expectedAmountHalala: 1500,
        costHalala: 1000,
      },
    ],
    movementPayments: [
      {
        id: 20,
        requestId: "payment-001",
        requestHash: hash,
        movementId: 1,
        method: "cash",
        amountHalala: 400,
        status: "recorded",
        paidAt: at,
        createdBy: 7,
        confirmedBy: null,
        reference: null,
      },
      {
        id: 21,
        requestId: "payment-002",
        requestHash: hash,
        movementId: 1,
        method: "card",
        amountHalala: 600,
        status: "manual_confirmed",
        paidAt: at,
        createdBy: 7,
        confirmedBy: 8,
        reference: "manual fixture",
      },
      {
        id: 22,
        requestId: "payment-003",
        requestHash: hash,
        movementId: 3,
        method: "bank_transfer",
        amountHalala: 1500,
        status: "manual_confirmed",
        paidAt: at,
        createdBy: 7,
        confirmedBy: 8,
        reference: "sale fixture",
      },
    ],
    cashDays: [
      {
        id: 30,
        branchId: 1,
        date: "2026-11-02",
        openingHalala: 500,
        status: "closed",
        revision: 1,
        currentClosingId: 40,
        openedBy: 7,
        openedAt: at,
        reopenedBy: null,
        reopenedAt: null,
        reopenReason: null,
      },
      {
        id: 31,
        branchId: 2,
        date: "2026-11-02",
        openingHalala: 0,
        status: "open",
        revision: 0,
        currentClosingId: null,
        openedBy: 8,
        openedAt: at,
        reopenedBy: null,
        reopenedAt: null,
        reopenReason: null,
      },
    ],
    cashEntries: [
      {
        id: 35,
        requestId: "cash-entry-001",
        requestHash: hash,
        branchId: 1,
        date: "2026-11-02",
        category: "expense",
        method: "cash",
        amountHalala: 100,
        reason: "Fixture expense",
        movementId: null,
        createdBy: 7,
        createdAt: at,
      },
    ],
    cashClosings: [
      {
        id: 40,
        cashDayId: 30,
        branchId: 1,
        date: "2026-11-02",
        revision: 1,
        openingHalala: 500,
        expectedHalala: 1000,
        countedHalala: 950,
        varianceHalala: -50,
        sourceFingerprint: hash,
        snapshot: JSON.stringify({
          openingHalala: 500,
          expectedHalala: 1000,
          sourceFingerprint: hash,
        }),
        closedAt: at,
        closedBy: 8,
        note: "Fixture closing",
      },
    ],
    operationReceipts: [
      {
        id: 70,
        kind: "sale",
        transactionId: "fixture-sale-001",
        requestHash: hash,
        actorId: 8,
        branchId: 1,
        resultId: 50,
        createdAt: at,
      },
      {
        id: 71,
        kind: "purchase",
        transactionId: "fixture-purchase-001",
        requestHash: hash,
        actorId: 7,
        branchId: 2,
        resultId: 60,
        createdAt: at,
      },
    ],
  };
  const legacy: OperationsBackupLegacyData = {
    branches: [
      { id: 1, active: 1 },
      { id: 2, active: 1 },
    ],
    inventoryDevices: [
      { id: 11, imei: "352099001234561", branchId: 1, status: "reserved" },
      { id: 12, imei: "352099001234562", branchId: 2, status: "available" },
      { id: 13, imei: "352099001234563", branchId: 1, status: "sold" },
    ],
    sales: [
      {
        id: 50,
        transactionId: "fixture-sale-001",
        branchId: 1,
        createdBy: 8,
        totalHalala: 1500,
      },
    ],
    saleItems: [
      {
        id: 90,
        saleId: 50,
        deviceId: 13,
        imei: "352099001234563",
        unitPriceHalala: 1500,
        costHalala: 1000,
      },
    ],
    purchases: [
      {
        id: 60,
        transactionId: "fixture-purchase-001",
        branchId: 2,
        createdBy: 7,
      },
    ],
  };
  return { data, legacy };
}
const validate = (data: OperationsBackupData, legacy = fixture().legacy) =>
  validateOperationsBackupRelations(data, legacy, userIds);

function mockReader(data = empty()) {
  const limits: ReturnType<typeof vi.fn>[] = [];
  const from = vi.fn((table: Parameters<typeof getTableName>[0]) => {
    const rows = data[getTableName(table) as keyof OperationsBackupData];
    const limit = vi.fn(async (count: number) => rows.slice(0, count));
    limits.push(limit);
    return Object.assign(Promise.resolve(rows), { limit });
  });
  const select = vi.fn(() => ({ from }));
  return {
    db: { select } as unknown as OperationsBackupReader,
    from,
    select,
    limits,
  };
}
function mockWriter() {
  const calls: {
    action: "delete" | "insert";
    table: string;
    rows?: unknown[];
  }[] = [];
  const remove = vi.fn(async (table: Parameters<typeof getTableName>[0]) => {
    calls.push({ action: "delete", table: getTableName(table) });
  });
  const insert = vi.fn((table: Parameters<typeof getTableName>[0]) => ({
    values: vi.fn(async (rows: unknown[]) => {
      calls.push({ action: "insert", table: getTableName(table), rows });
    }),
  }));
  return {
    tx: { delete: remove, insert } as unknown as OperationsBackupWriter,
    calls,
    remove,
    insert,
  };
}

describe("required strict v2 operations backup schemas", () => {
  it("accepts a complete fixture and empty required arrays", () => {
    expect(operationsBackupSchema.parse(fixture().data)).toEqual(
      fixture().data
    );
    expect(operationsBackupSchema.parse(empty())).toEqual(empty());
    expect(() => validate(empty())).not.toThrow();
  });
  it.each(keys)(
    "requires the %s array; never silently defaults away data",
    key => {
      const raw: Record<string, unknown> = { ...empty() };
      delete raw[key];
      expect(operationsBackupSchema.safeParse(raw).success).toBe(false);
    }
  );
  it.each(keys)("rejects extra secret/credential fields in %s rows", key => {
    const data = fixture().data;
    const raw = {
      ...data,
      [key]: [{ ...data[key][0], passwordHash: "not allowed" }],
    };
    expect(operationsBackupSchema.safeParse(raw).success).toBe(false);
  });
  it("rejects top-level credentials and accepts fields composed into a legacy schema", () => {
    expect(
      operationsBackupSchema.safeParse({ ...empty(), accountCredentials: [] })
        .success
    ).toBe(false);
    const complete = { ...fixture().legacy, ...fixture().data };
    expect(() => validate(complete)).not.toThrow();
  });
  it("coerces timestamps from the JSON backup while retaining nullable timestamps", () => {
    const parsed = operationsBackupSchema.parse(
      JSON.parse(JSON.stringify(fixture().data))
    );
    expect(parsed.deviceMovements[0].dispatchedAt).toEqual(at);
    expect(parsed.deviceMovements[0].dueAt).toBeNull();
    expect(parsed.cashDays[0].openedAt).toBeInstanceOf(Date);
    expect(parsed.cashClosings[0].closedAt).toBeInstanceOf(Date);
    expect(parsed.operationReceipts[0].createdAt).toBeInstanceOf(Date);
  });
  it.each([null, true, "not a date", ""])(
    "rejects invalid required timestamp %s",
    value => {
      const data = fixture().data;
      expect(
        operationsBackupSchema.safeParse({
          ...data,
          movementPayments: [{ ...data.movementPayments[0], paidAt: value }],
        }).success
      ).toBe(false);
    }
  );
  it.each([-1, 0, 1.5, 2_147_483_648, Number.POSITIVE_INFINITY])(
    "rejects invalid positive collection money %s",
    amountHalala => {
      const data = fixture().data;
      expect(
        operationsBackupSchema.safeParse({
          ...data,
          movementPayments: [{ ...data.movementPayments[0], amountHalala }],
        }).success
      ).toBe(false);
    }
  );
  it("permits zero openings/costs and signed safe aggregate money beyond MySQL INT", () => {
    const data = fixture().data;
    data.deviceMovements[0].costHalala = 0;
    data.cashClosings[0].expectedHalala = -3_000_000_000;
    data.cashClosings[0].varianceHalala = 3_000_000_950;
    expect(() => validate(data)).not.toThrow();
    data.cashClosings[0].expectedHalala = Number.MAX_SAFE_INTEGER + 1;
    expect(operationsBackupSchema.safeParse(data).success).toBe(false);
  });
  it.each(["2026-02-30", "2026-2-01", "1999-12-31", "2100-01-01"])(
    "rejects invalid cash-day date %s",
    date => {
      const data = fixture().data;
      data.cashDays[0].date = date;
      expect(operationsBackupSchema.safeParse(data).success).toBe(false);
    }
  );
  it("rejects unknown enums, invalid IMEI, bad fingerprints, and null required fields", () => {
    const data = fixture().data;
    for (const patch of [
      { kind: "dispatch" },
      { status: "completed" },
      { imei: "123" },
      { requestHash: "g".repeat(64) },
      { requestHash: "a".repeat(63) },
      { recipientName: null },
    ]) {
      expect(
        operationsBackupSchema.safeParse({
          ...data,
          deviceMovements: [{ ...data.deviceMovements[0], ...patch }],
        }).success
      ).toBe(false);
    }
    expect(
      operationsBackupSchema.safeParse({
        ...data,
        movementPayments: [{ ...data.movementPayments[0], status: "settled" }],
      }).success
    ).toBe(false);
    expect(
      operationsBackupSchema.safeParse({
        ...data,
        cashEntries: [{ ...data.cashEntries[0], method: "crypto" }],
      }).success
    ).toBe(false);
    expect(
      operationsBackupSchema.safeParse({
        ...data,
        cashClosings: [
          { ...data.cashClosings[0], sourceFingerprint: "plaintext" },
        ],
      }).success
    ).toBe(false);
  });
});

describe("pure operations backup relationship validation", () => {
  it("accepts cross-branch history and leaves the input untouched", () => {
    const { data, legacy } = fixture();
    const before = structuredClone(data);
    expect(() => validate(data, legacy)).not.toThrow();
    expect(data).toEqual(before);
  });
  it.each(keys)("rejects duplicate %s IDs", key => {
    const { data } = fixture();
    (data[key] as { id: number }[]).push({ ...data[key][0] });
    expect(() => validate(data)).toThrow(/duplicate.*IDs/);
  });
  it.each(["deviceMovements", "movementPayments", "cashEntries"] as const)(
    "rejects duplicate request IDs in %s",
    key => {
      const { data } = fixture();
      (data[key] as { id: number; requestId: string }[]).push({
        ...data[key][0],
        id: 999,
      });
      expect(() => validate(data)).toThrow(/duplicate.*request IDs/);
    }
  );
  it("allows the same request string across independently keyed tables", () => {
    const { data } = fixture();
    data.movementPayments[0].requestId = data.deviceMovements[0].requestId;
    data.cashEntries[0].requestId = data.deviceMovements[0].requestId;
    expect(() => validate(data)).not.toThrow();
  });
  it.each([
    [
      "missing source",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].branchId = 999;
      },
      /source.*branch/,
    ],
    [
      "missing destination",
      (data: OperationsBackupData) => {
        data.deviceMovements[1].destinationBranchId = 999;
      },
      /destination.*branch/,
    ],
    [
      "same destination",
      (data: OperationsBackupData) => {
        data.deviceMovements[1].destinationBranchId = 1;
      },
      /different destination/,
    ],
    [
      "missing transfer destination",
      (data: OperationsBackupData) => {
        data.deviceMovements[1].destinationBranchId = null;
      },
      /different destination/,
    ],
    [
      "unexpected destination",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].destinationBranchId = 2;
      },
      /non-transfer/,
    ],
    [
      "missing device",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].deviceId = 999;
      },
      /device.*IMEI/,
    ],
    [
      "wrong IMEI",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].imei = "352099001234569";
      },
      /device.*IMEI/,
    ],
    [
      "missing expected amount",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].expectedAmountHalala = null;
      },
      /expected sale amount/,
    ],
    [
      "unexpected expected amount",
      (data: OperationsBackupData) => {
        data.deviceMovements[1].expectedAmountHalala = 1;
      },
      /expected sale amount/,
    ],
    [
      "open movement closing metadata",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].closedBy = 8;
      },
      /closing metadata/,
    ],
    [
      "closed movement missing actor",
      (data: OperationsBackupData) => {
        data.deviceMovements[1].closedBy = null;
      },
      /closing actor/,
    ],
    [
      "non-transfer received",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].status = "received";
        data.deviceMovements[0].closedAt = at;
        data.deviceMovements[0].closedBy = 8;
      },
      /non-transfer/,
    ],
    [
      "missing payment movement",
      (data: OperationsBackupData) => {
        data.movementPayments[0].movementId = 999;
      },
      /payment.*missing/,
    ],
    [
      "payment for transfer",
      (data: OperationsBackupData) => {
        data.movementPayments[0].movementId = 2;
      },
      /non-pending-sale/,
    ],
    [
      "unattributed manual confirmation",
      (data: OperationsBackupData) => {
        data.movementPayments[1].confirmedBy = null;
      },
      /confirming actor/,
    ],
    [
      "over collection",
      (data: OperationsBackupData) => {
        data.movementPayments[0].amountHalala = 401;
      },
      /collections exceed/,
    ],
  ] as const)("rejects %s", (_label, mutate, message) => {
    const { data } = fixture();
    mutate(data);
    expect(() => validate(data)).toThrow(message);
  });
  it.each([1, 2])("rejects inactive source/destination branch %s", branchId => {
    const { data, legacy } = fixture();
    legacy.branches.find(row => row.id === branchId)!.active = 0;
    expect(() => validate(data, legacy)).toThrow(/inactive branch/);
  });
  it("rejects multiple open movements for one device", () => {
    const { data } = fixture();
    data.deviceMovements.push({
      ...data.deviceMovements[0],
      id: 999,
      requestId: "another-open-movement",
    });
    expect(() => validate(data)).toThrow(/duplicate open movements/);
  });
  it.each([
    [
      "movement creator",
      (data: OperationsBackupData) => {
        data.deviceMovements[0].createdBy = 999;
      },
    ],
    [
      "movement closer",
      (data: OperationsBackupData) => {
        data.deviceMovements[1].closedBy = 999;
      },
    ],
    [
      "payment creator",
      (data: OperationsBackupData) => {
        data.movementPayments[0].createdBy = 999;
      },
    ],
    [
      "payment confirmer",
      (data: OperationsBackupData) => {
        data.movementPayments[1].confirmedBy = 999;
      },
    ],
    [
      "cash-day opener",
      (data: OperationsBackupData) => {
        data.cashDays[0].openedBy = 999;
      },
    ],
    [
      "cash-day reopener",
      (data: OperationsBackupData) => {
        data.cashDays[0].reopenedBy = 999;
      },
    ],
    [
      "cash-entry creator",
      (data: OperationsBackupData) => {
        data.cashEntries[0].createdBy = 999;
      },
    ],
    [
      "closing actor",
      (data: OperationsBackupData) => {
        data.cashClosings[0].closedBy = 999;
      },
    ],
    [
      "receipt actor",
      (data: OperationsBackupData) => {
        data.operationReceipts[0].actorId = 999;
      },
    ],
  ] as const)("rejects a missing %s", (_label, mutate) => {
    const { data } = fixture();
    mutate(data);
    expect(() => validate(data)).toThrow(/missing user/);
  });
  it.each([
    [
      "missing sale",
      (data: OperationsBackupData) => {
        data.deviceMovements[2].saleId = 999;
      },
    ],
    [
      "unsold linked sale",
      (data: OperationsBackupData) => {
        data.deviceMovements[2].status = "returned";
      },
    ],
    [
      "sold movement without sale",
      (data: OperationsBackupData) => {
        data.deviceMovements[2].saleId = null;
      },
    ],
    [
      "incorrect sale total",
      (_data: OperationsBackupData, legacy: OperationsBackupLegacyData) => {
        legacy.sales[0].totalHalala = 1499;
      },
    ],
    [
      "incorrect sale branch",
      (_data: OperationsBackupData, legacy: OperationsBackupLegacyData) => {
        legacy.sales[0].branchId = 2;
      },
    ],
    [
      "incorrect closing actor",
      (data: OperationsBackupData) => {
        data.deviceMovements[2].closedBy = 7;
      },
    ],
    [
      "incorrect item device",
      (_data: OperationsBackupData, legacy: OperationsBackupLegacyData) => {
        legacy.saleItems[0].deviceId = 11;
      },
    ],
    [
      "incorrect item IMEI",
      (_data: OperationsBackupData, legacy: OperationsBackupLegacyData) => {
        legacy.saleItems[0].imei = "352099001234561";
      },
    ],
    [
      "incorrect item price",
      (_data: OperationsBackupData, legacy: OperationsBackupLegacyData) => {
        legacy.saleItems[0].unitPriceHalala = 1;
      },
    ],
    [
      "incorrect item cost",
      (_data: OperationsBackupData, legacy: OperationsBackupLegacyData) => {
        legacy.saleItems[0].costHalala = 1;
      },
    ],
  ] as const)("rejects %s", (_label, mutate) => {
    const { data, legacy } = fixture();
    mutate(data, legacy);
    expect(() => validate(data, legacy)).toThrow(/sale|sold/);
  });
  it("ignores failed collection attempts when enforcing the expected amount", () => {
    const { data } = fixture();
    data.movementPayments.push({
      ...data.movementPayments[0],
      id: 999,
      requestId: "failed-payment-001",
      amountHalala: 2_147_483_647,
      status: "failed",
    });
    expect(() => validate(data)).not.toThrow();
  });
  it("preserves legitimate future provider confirmation and does not promote recorded status", () => {
    const { data } = fixture();
    data.movementPayments[1].status = "provider_confirmed";
    data.movementPayments[1].confirmedBy = null;
    data.movementPayments[1].reference = "fixture-provider-evidence-reference";
    const before = structuredClone(data);
    expect(() => validate(data)).not.toThrow();
    expect(data).toEqual(before);
    expect(data.movementPayments[0].status).toBe("recorded");
  });
  it.each([
    [
      "duplicate branch/date",
      (data: OperationsBackupData) => {
        data.cashDays.push({ ...data.cashDays[0], id: 999 });
      },
      /duplicate cash-day/,
    ],
    [
      "missing day branch",
      (data: OperationsBackupData) => {
        data.cashDays[0].branchId = 999;
      },
      /cash day.*branch/,
    ],
    [
      "missing current closing",
      (data: OperationsBackupData) => {
        data.cashDays[0].currentClosingId = 999;
      },
      /current closing/,
    ],
    [
      "closing on another day",
      (data: OperationsBackupData) => {
        data.cashDays[1].currentClosingId = 40;
      },
      /current closing/,
    ],
    [
      "closed day without closing",
      (data: OperationsBackupData) => {
        data.cashDays[0].currentClosingId = null;
      },
      /no current closing/,
    ],
    [
      "missing closing cash day",
      (data: OperationsBackupData) => {
        data.cashClosings[0].cashDayId = 999;
      },
      /current closing|cash day/,
    ],
    [
      "closing branch mismatch",
      (data: OperationsBackupData) => {
        data.cashClosings[0].branchId = 2;
      },
      /mismatched cash day/,
    ],
    [
      "closing date mismatch",
      (data: OperationsBackupData) => {
        data.cashClosings[0].date = "2026-11-03";
      },
      /mismatched cash day/,
    ],
    [
      "closing opening mismatch",
      (data: OperationsBackupData) => {
        data.cashClosings[0].openingHalala = 501;
      },
      /mismatched cash day/,
    ],
    [
      "closing variance mismatch",
      (data: OperationsBackupData) => {
        data.cashClosings[0].varianceHalala = 0;
      },
      /variance/,
    ],
    [
      "duplicate closing revision",
      (data: OperationsBackupData) => {
        data.cashClosings.push({ ...data.cashClosings[0], id: 999 });
      },
      /duplicate cash-closing/,
    ],
    [
      "missing entry branch",
      (data: OperationsBackupData) => {
        data.cashEntries[0].branchId = 999;
      },
      /cash entry.*branch/,
    ],
    [
      "missing entry day",
      (data: OperationsBackupData) => {
        data.cashEntries[0].date = "2026-11-03";
      },
      /missing cash day/,
    ],
    [
      "missing linked movement",
      (data: OperationsBackupData) => {
        data.cashEntries[0].movementId = 999;
        data.cashEntries[0].category = "refund";
      },
      /invalid refund/,
    ],
    [
      "non-refund linked movement",
      (data: OperationsBackupData) => {
        data.cashEntries[0].movementId = 1;
      },
      /invalid refund/,
    ],
    [
      "linked refund branch mismatch",
      (data: OperationsBackupData) => {
        data.cashEntries[0].movementId = 1;
        data.cashEntries[0].category = "refund";
        data.cashEntries[0].branchId = 2;
      },
      /invalid refund/,
    ],
  ] as const)("rejects %s", (_label, mutate, message) => {
    const { data } = fixture();
    mutate(data);
    expect(() => validate(data)).toThrow(message);
  });
  it("preserves reopening and immutable closing history", () => {
    const { data } = fixture();
    data.cashDays[0].status = "open";
    data.cashDays[0].reopenedBy = 8;
    data.cashDays[0].reopenedAt = at;
    data.cashDays[0].reopenReason = "Fixture reopening";
    expect(() => validate(data)).not.toThrow();
  });
  it("accepts a correctly linked pending-sale refund entry", () => {
    const { data } = fixture();
    data.cashEntries[0].category = "refund";
    data.cashEntries[0].movementId = 1;
    expect(() => validate(data)).not.toThrow();
  });
  it.each([
    ["kind", { kind: "purchase" as const }],
    ["transaction", { transactionId: "another-transaction" }],
    ["result", { resultId: 999 }],
    ["branch", { branchId: 2 }],
    ["creator", { actorId: 7 }],
  ])("rejects receipt %s mismatches", (_label, patch) => {
    const { data } = fixture();
    Object.assign(data.operationReceipts[0], patch);
    expect(() => validate(data)).toThrow(/receipt does not match/);
  });
  it("rejects duplicate receipt kind/transaction pairs and malformed hashes", () => {
    const { data } = fixture();
    data.operationReceipts.push({ ...data.operationReceipts[0], id: 999 });
    expect(() => validate(data)).toThrow(/duplicate operation receipt/);
    data.operationReceipts.pop();
    data.operationReceipts[0].requestHash = "not-a-fingerprint";
    expect(() => validate(data)).toThrow();
  });
  it("does not fabricate receipts for legitimate older transactions", () => {
    const { data } = fixture();
    data.operationReceipts = [];
    expect(() => validate(data)).not.toThrow();
    expect(data.operationReceipts).toEqual([]);
  });
  it("reports relational failures as BAD_REQUEST without exposing a hash or recipient", () => {
    const { data } = fixture();
    data.deviceMovements[0].deviceId = 999;
    try {
      validate(data);
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toMatchObject({ code: "BAD_REQUEST" });
      expect(String(error)).not.toContain(hash);
      expect(String(error)).not.toContain(
        data.deviceMovements[0].recipientName
      );
    }
  });
});

describe("mocked operations backup database ports", () => {
  it("exports exactly the six allowlisted operational tables and all fingerprints", async () => {
    const { data } = fixture();
    const { db, from } = mockReader(data);
    expect(await exportOperationsBackup(db)).toEqual(data);
    expect(from.mock.calls.map(([table]) => getTableName(table))).toEqual(keys);
  });
  it("fails closed on unallowlisted credential columns returned by a reader", async () => {
    const { data } = fixture();
    Object.assign(data.movementPayments[0], { apiSecret: "must-not-export" });
    const { db } = mockReader(data);
    await expect(exportOperationsBackup(db)).rejects.toThrow();
  });
  it("returns false when all five new tables are empty, using LIMIT 1", async () => {
    const { db, from, limits } = mockReader();
    expect(await hasOperationsData(db)).toBe(false);
    expect(from).toHaveBeenCalledTimes(5);
    expect(limits.every(limit => limit.mock.calls[0][0] === 1)).toBe(true);
  });
  it.each(keys.filter(key => key !== "operationReceipts"))(
    "guards v1 restore if %s alone contains a row",
    async key => {
      const data = empty();
      (data[key] as unknown[]) = [fixture().data[key][0]];
      const { db } = mockReader(data);
      expect(await hasOperationsData(db)).toBe(true);
    }
  );
  it("allows safe v1 restores when only pre-existing receipts exist", async () => {
    const data = empty();
    data.operationReceipts = fixture().data.operationReceipts;
    const { db } = mockReader(data);
    expect(await hasOperationsData(db)).toBe(false);
  });
  it("short circuits the v1 data guard as soon as a populated table is found", async () => {
    const { db, from } = mockReader(fixture().data);
    expect(await hasOperationsData(db)).toBe(true);
    expect(from).toHaveBeenCalledTimes(1);
  });
  it("deletes in children-first order without touching legacy or credential tables", async () => {
    const { tx, calls } = mockWriter();
    await deleteOperationsForRestore(tx);
    expect(calls).toEqual(
      [
        "movementPayments",
        "cashClosings",
        "cashEntries",
        "cashDays",
        "deviceMovements",
        "operationReceipts",
      ].map(table => ({ action: "delete", table }))
    );
  });
  it("inserts parents before children after legacy rows, preserving evidence verbatim", async () => {
    const { data } = fixture();
    data.movementPayments[1].status = "provider_confirmed";
    const { tx, calls } = mockWriter();
    const before = structuredClone(data);
    await restoreOperationsAfterLegacy(tx, data);
    expect(calls.map(call => call.table)).toEqual([
      "deviceMovements",
      "cashDays",
      "movementPayments",
      "cashEntries",
      "cashClosings",
      "operationReceipts",
    ]);
    for (const call of calls)
      expect(call.rows).toEqual(data[call.table as keyof OperationsBackupData]);
    expect(data).toEqual(before);
    expect(calls.find(call => call.table === "movementPayments")?.rows).toEqual(
      data.movementPayments
    );
  });
  it("does not insert empty arrays", async () => {
    const { tx, insert } = mockWriter();
    await restoreOperationsAfterLegacy(tx, empty());
    expect(insert).not.toHaveBeenCalled();
  });
  it("propagates failures so the caller's restore transaction can roll back", async () => {
    const { tx, remove } = mockWriter();
    remove.mockRejectedValueOnce(new Error("fixture failure"));
    await expect(deleteOperationsForRestore(tx)).rejects.toThrow(
      "fixture failure"
    );
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe("restored open movement inventory invariants", () => {
  it("rejects an available device attached to an open outside movement", () => {
    const { data, legacy } = fixture();
    legacy.inventoryDevices[0].status = "available";
    expect(() =>
      validateOperationsBackupRelations(data, legacy, userIds)
    ).toThrow("reserved");
  });
  it("rejects a reserved device attached to a different source branch", () => {
    const { data, legacy } = fixture();
    legacy.inventoryDevices[0].branchId = 2;
    expect(() =>
      validateOperationsBackupRelations(data, legacy, userIds)
    ).toThrow("source branch");
  });
  it("does not impose present inventory location on closed historical movements", () => {
    const { data, legacy } = fixture();
    legacy.inventoryDevices[2].branchId = 2;
    legacy.inventoryDevices[2].status = "available";
    expect(() =>
      validateOperationsBackupRelations(data, legacy, userIds)
    ).not.toThrow();
  });
});
