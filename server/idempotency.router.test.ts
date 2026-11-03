import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "./db";
import { appRouter } from "./routers";
import { hashOperationInput } from "./idempotency";
import {
  auditEvents,
  branches,
  inventoryDevices,
  operationReceipts,
  payments,
  purchases,
  saleItems,
  sales,
} from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: vi.fn(),
}));
vi.mock("./_core/identityCrypto", () => ({
  encryptIdentityNumber: () => "enc:v1:unit-test-only",
}));

const saleInput = {
  transactionId: "fixture-sale-001",
  branchId: 1,
  totalHalala: 1000,
  status: "completed" as const,
  items: [{ imei: "352099001234567", unitPriceHalala: 1000 }],
  payments: [{ method: "cash" as const, amountHalala: 1000 }],
};
const purchaseInput = {
  transactionId: "fixture-purchase-001",
  branchId: 1,
  personName: "Fixture Person",
  identityNumber: "fixture-identity",
  purchasedAt: new Date("2026-10-01T10:30:00.123Z"),
  imei: "352099001234568",
  company: "Fixture Company",
  model: "Fixture Model",
  color: "black",
  capacity: "128GB",
  condition: "used" as const,
  costHalala: 500,
  paymentMethod: "cash" as const,
  status: "completed" as const,
};
const ctx: TrpcContext = {
  user: {
    id: 7,
    openId: "fixture-actor",
    name: "Fixture Actor",
    email: null,
    loginMethod: "fixture",
    role: "admin",
    createdAt: new Date(0),
    updatedAt: new Date(0),
    lastSignedIn: new Date(0),
  },
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
};

type Row = Record<string, unknown>;
// Deliberately in-memory only: no network, DB connection, migration or live data.
function fixtureDb() {
  const rows = new Map<unknown, Row[]>([
    [branches, [{ id: 1 }, { id: 2 }]],
    [sales, []],
    [purchases, []],
    [operationReceipts, []],
    [
      inventoryDevices,
      [
        {
          id: 30,
          imei: saleInput.items[0].imei,
          branchId: 1,
          status: "available",
          costHalala: 500,
        },
      ],
    ],
    [saleItems, []],
    [payments, []],
    [auditEvents, []],
  ]);
  const reads: unknown[] = [];
  const writes: unknown[] = [];
  let rejectReceipt = false;
  const select = vi.fn(() => ({
    from: (table: unknown) => {
      reads.push(table);
      const query = {
        where: (_condition: unknown) => query,
        limit: (_limit: number) => query,
        for: (_lock: string) => query,
        then: (
          resolve: (result: Row[]) => unknown,
          reject?: (error: unknown) => unknown
        ) => Promise.resolve(rows.get(table) ?? []).then(resolve, reject),
      };
      return query;
    },
  }));
  const insert = vi.fn((table: unknown) => ({
    values: (value: Row) => {
      writes.push(table);
      if (table === operationReceipts && rejectReceipt)
        throw Object.assign(new Error("fixture concurrent duplicate"), {
          code: "ER_DUP_ENTRY",
        });
      const id = table === sales ? 101 : table === purchases ? 201 : 301;
      rows.set(table, [...(rows.get(table) ?? []), { id, ...value }]);
      return Object.assign(Promise.resolve(), {
        $returningId: async () => [{ id }],
      });
    },
  }));
  const tx = {
    select,
    insert,
    update: vi.fn((table: unknown) => ({
      set: (patch: Row) => ({
        where: async (_condition: unknown) => {
          rows.set(
            table,
            (rows.get(table) ?? []).map(row => ({ ...row, ...patch }))
          );
        },
      }),
    })),
  };
  const rollback = vi.fn();
  const db = {
    select,
    // A receipt/domain write outside the callback must fail this fixture.
    insert: vi.fn(() => {
      throw new Error("write outside transaction");
    }),
    transaction: vi.fn(
      async (callback: (transaction: typeof tx) => Promise<unknown>) => {
        const snapshot = new Map(
          [...rows].map(([table, values]) => [
            table,
            values.map(row => ({ ...row })),
          ])
        );
        try {
          return await callback(tx);
        } catch (error) {
          rows.clear();
          for (const [table, values] of snapshot) rows.set(table, values);
          rollback();
          throw error;
        }
      }
    ),
  };
  vi.mocked(getDb).mockResolvedValue(
    db as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>
  );
  return {
    rows,
    reads,
    writes,
    db,
    rollback,
    rejectReceipt: () => {
      rejectReceipt = true;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

for (const kind of ["sale", "purchase"] as const) {
  describe(`${kind}.create idempotent receipts`, () => {
    const input = kind === "sale" ? saleInput : purchaseInput;
    const table = kind === "sale" ? sales : purchases;
    const resultKey = kind === "sale" ? "saleId" : "purchaseId";
    const resultId = kind === "sale" ? 101 : 201;
    const invoke = (payload: unknown = input) => {
      const caller = appRouter.createCaller(ctx);
      return kind === "sale"
        ? caller.sales.create(
            payload as Parameters<typeof caller.sales.create>[0]
          )
        : caller.purchases.create(
            payload as Parameters<typeof caller.purchases.create>[0]
          );
    };
    function existingFixture() {
      const fixture = fixtureDb();
      fixture.rows.set(table, [
        {
          id: resultId,
          transactionId: input.transactionId,
          branchId: 1,
          createdBy: 7,
          identityNumber: "must-never-return",
          personName: "must-never-return",
        },
      ]);
      fixture.rows.set(operationReceipts, [
        {
          kind,
          transactionId: input.transactionId,
          actorId: 7,
          branchId: 1,
          resultId,
          requestHash: hashOperationInput(kind, input),
        },
      ]);
      return fixture;
    }

    it("returns only the stable success contract without checking or touching sold inventory", async () => {
      const fixture = existingFixture();
      fixture.rows.set(inventoryDevices, []);
      await expect(
        invoke({ ...input, status: "pending_sync" })
      ).resolves.toEqual({
        [resultKey]: resultId,
        transactionId: input.transactionId,
        duplicate: true,
      });
      expect(fixture.reads).not.toContain(inventoryDevices);
      expect(fixture.writes).toEqual([]);
      expect(fixture.db.insert).not.toHaveBeenCalled();
    });

    it("fails closed for historical rows without receipts", async () => {
      const fixture = existingFixture();
      fixture.rows.set(operationReceipts, []);
      await expect(invoke()).rejects.toMatchObject({
        code: "CONFLICT",
        message: expect.stringContaining("المدير"),
      });
      expect(fixture.writes).toEqual([]);
    });

    it("rejects another creator even when the caller can access the branch", async () => {
      const fixture = existingFixture();
      fixture.rows.get(table)![0].createdBy = 8;
      await expect(invoke()).rejects.toMatchObject({ code: "CONFLICT" });
      expect(fixture.writes).toEqual([]);
    });

    it("authorizes the actual record branch rather than only caller-supplied branch", async () => {
      const fixture = existingFixture();
      fixture.rows.set(branches, [{ id: 1 }]);
      fixture.rows.get(table)![0].branchId = 2;
      await expect(invoke()).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(fixture.writes).toEqual([]);
    });

    it("rejects different branches even if the caller is authorized for both", async () => {
      existingFixture();
      await expect(invoke({ ...input, branchId: 2 })).rejects.toMatchObject({
        code: "CONFLICT",
      });
    });

    it("does not acknowledge an orphaned receipt with no actual record", async () => {
      const fixture = existingFixture();
      fixture.rows.set(table, []);
      await expect(invoke()).rejects.toMatchObject({ code: "CONFLICT" });
      expect(fixture.writes).toEqual([]);
    });

    it("rejects changed logical data before inventory validation", async () => {
      const fixture = existingFixture();
      const patch =
        kind === "sale"
          ? { customerId: 88 }
          : { identityNumber: "different-fixture" };
      await expect(invoke({ ...input, ...patch })).rejects.toMatchObject({
        code: "CONFLICT",
      });
      expect(fixture.reads).not.toContain(inventoryDevices);
      expect(fixture.writes).toEqual([]);
    });

    it("writes the receipt and domain record in the same transaction using the authenticated actor", async () => {
      const fixture = fixtureDb();
      await expect(
        invoke({ ...input, createdBy: 999, actorId: 999 })
      ).resolves.toEqual({
        [resultKey]: resultId,
        transactionId: input.transactionId,
        duplicate: false,
      });
      expect(fixture.db.transaction).toHaveBeenCalledTimes(1);
      expect(fixture.db.insert).not.toHaveBeenCalled();
      expect(fixture.rows.get(operationReceipts)).toEqual([
        expect.objectContaining({
          kind,
          transactionId: input.transactionId,
          actorId: 7,
          branchId: 1,
          resultId,
          requestHash: hashOperationInput(kind, input),
        }),
      ]);
      expect(fixture.rows.get(table)?.[0]).toMatchObject({ createdBy: 7 });
      expect(fixture.writes.indexOf(table)).toBeLessThan(
        fixture.writes.indexOf(operationReceipts)
      );
      // A subsequent replay still succeeds after the inventory state changes.
      await expect(invoke()).resolves.toMatchObject({
        duplicate: true,
        [resultKey]: resultId,
      });
    });

    it("rolls back and returns CONFLICT on a concurrent receipt uniqueness failure, never false success", async () => {
      const fixture = fixtureDb();
      fixture.rejectReceipt();
      await expect(invoke()).rejects.toMatchObject({ code: "CONFLICT" });
      expect(fixture.rollback).toHaveBeenCalledOnce();
      expect(fixture.rows.get(table)).toEqual([]);
      expect(fixture.rows.get(operationReceipts)).toEqual([]);
      expect(fixture.rows.get(inventoryDevices)?.[0]).toMatchObject({
        status: "available",
      });
    });
  });
}

describe("validated purchase normalization", () => {
  it("hashes trimmed input and coerced timestamp identically on replay", async () => {
    const fixture = fixtureDb();
    const caller = appRouter.createCaller(ctx);
    await caller.purchases.create({
      ...purchaseInput,
      personName: `  ${purchaseInput.personName}  `,
      identityNumber: ` ${purchaseInput.identityNumber} `,
      purchasedAt: "2026-10-01T12:30:00.123+02:00",
    } as unknown as Parameters<typeof caller.purchases.create>[0]);
    await expect(caller.purchases.create(purchaseInput)).resolves.toEqual({
      purchaseId: 201,
      transactionId: purchaseInput.transactionId,
      duplicate: true,
    });
    expect(fixture.rows.get(operationReceipts)).toHaveLength(1);
  });
});
