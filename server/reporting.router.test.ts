import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { TrpcContext } from "./_core/context";

vi.mock("./db", () => ({ getDb: vi.fn() }));
vi.mock("./inventory/router", () => ({ readStockAdditions: vi.fn(async () => []) }));
vi.mock("./reporting/repository", async importOriginal => {
  const actual =
    await importOriginal<typeof import("./reporting/repository")>();
  return { ...actual, readBranches: vi.fn(), readTradingRecords: vi.fn() };
});
vi.mock("./reporting/operations", () => ({
  readOperationalRecords: vi.fn(),
  attachFinalizedPaymentEvidence: (sales: unknown) => sales,
}));
import { getDb } from "./db";
import { readBranches, readTradingRecords } from "./reporting/repository";
import { readOperationalRecords } from "./reporting/operations";
import { reportsRouter } from "./reporting/router";

const input = { from: "2026-11-02", to: "2026-11-02" };
function context(
  role: "owner" | "general_manager" | "branch_manager" | "employee" = "owner"
): TrpcContext {
  return {
    req: {
      headers: { "x-atpos-user": "7" },
      method: "GET",
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: {
      id: 7,
      openId: "fixture-only",
      name: "اختبار",
      email: null,
      loginMethod: "local",
      role: "user",
      createdAt: new Date(0),
      updatedAt: new Date(0),
      lastSignedIn: new Date(0),
      accountRole: role,
      accountStatus: "active",
      hasPin: true,
    },
  };
}
function mockDatabase(ids = [1, 2, 3]) {
  const filters: unknown[] = [];
  const db: any = {
    select: vi.fn(() => {
      const query: any = {};
      for (const method of ["from", "innerJoin"]) query[method] = () => query;
      query.where = (filter: unknown) => {
        filters.push(filter);
        return Promise.resolve(ids.map(id => ({ id })));
      };
      return query;
    }),
  };
  db.transaction = vi.fn((callback: (db: any) => Promise<unknown>) =>
    callback(db)
  );
  vi.mocked(getDb).mockResolvedValue(db);
  return { db, filters };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readBranches).mockImplementation(async (_db, ids) =>
    ids.map(id => ({ id, name: `فرع ${id}`, code: String(id) }))
  );
  vi.mocked(readTradingRecords).mockResolvedValue({
    sales: [],
    purchases: [],
    returns: [],
    inventoryCurrent: [],
  });
  vi.mocked(readOperationalRecords).mockResolvedValue({
    currentOpen: [],
    movementHistory: [],
    periodReceipts: [],
    receiptMovements: [],
    finalizedSalePayments: new Map(),
    cash: [],
  });
});

describe("reports.report manager-only API (all data mocked)", () => {
  it("forbids explicit employees even if legacy role is admin, before reading database", async () => {
    const { db } = mockDatabase();
    const ctx = context("employee");
    ctx.user!.role = "admin";
    await expect(
      reportsRouter.createCaller(ctx).report(input)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it.each(["owner", "general_manager"] as const)(
    "allows %s all active branches without membership promotion",
    async role => {
      const { db, filters } = mockDatabase();
      const data = await reportsRouter
        .createCaller(context(role))
        .report(input);
      expect(data.branches.map(branch => branch.id)).toEqual([1, 2, 3]);
      expect(readTradingRecords).toHaveBeenCalledWith(
        db,
        [1, 2, 3],
        expect.any(Array),
        expect.objectContaining({ timezone: "Asia/Riyadh" })
      );
      expect(db.transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "repeatable read",
      });
      const compiled = new MySqlDialect().sqlToQuery(filters[0] as any);
      expect(compiled.sql).toContain("`branches`.`active`");
      expect(compiled.sql).not.toContain("`branchUsers`");
    }
  );
  it("limits a branch manager to active manager memberships of active branches", async () => {
    const { filters } = mockDatabase([2]);
    const data = await reportsRouter
      .createCaller(context("branch_manager"))
      .report(input);
    expect(data.branches.map(branch => branch.id)).toEqual([2]);
    const compiled = new MySqlDialect().sqlToQuery(filters[0] as any);
    expect(compiled.sql).toContain("`branchUsers`.`userId`");
    expect(compiled.sql).toContain("`branchUsers`.`active`");
    expect(compiled.sql).toContain("`branches`.`active`");
    expect(compiled.sql).toContain("`branchUsers`.`role`");
    expect(compiled.params).toContain("manager");
  });
  it("rejects a forged branch and never calls the reporting readers", async () => {
    const { db } = mockDatabase([2]);
    await expect(
      reportsRouter
        .createCaller(context("branch_manager"))
        .report({ ...input, branchId: 1 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(readTradingRecords).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });
  it("passes the explicitly selected authorized branch only", async () => {
    const { db } = mockDatabase();
    const data = await reportsRouter
      .createCaller(context())
      .report({ ...input, branchId: 2 });
    expect(data.branches.map(branch => branch.id)).toEqual([2]);
    expect(readTradingRecords).toHaveBeenCalledWith(
      db,
      [2],
      expect.any(Array),
      expect.any(Object)
    );
  });
  it("does not turn an unavailable database or failed read into fresh zero values", async () => {
    vi.mocked(getDb).mockResolvedValue(null);
    await expect(
      reportsRouter.createCaller(context()).report(input)
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    mockDatabase();
    vi.mocked(readOperationalRecords).mockRejectedValueOnce(
      new Error("mock offline")
    );
    await expect(
      reportsRouter.createCaller(context()).report(input)
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.stringContaining("تعذر قراءة تقرير مكتمل"),
    });
  });
  it("rejects calendar-invalid, unbounded and unexpected inputs before report reads", async () => {
    mockDatabase();
    const caller = reportsRouter.createCaller(context());
    await expect(
      caller.report({ from: "2026-02-30", to: "2026-03-01" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.report({ from: "2026-01-01", to: "2026-04-04" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.report({ ...input, branchId: -1 })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.report({ ...input, customerId: 77 } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(readTradingRecords).not.toHaveBeenCalled();
  });
  it("keeps the existing unauthenticated/PIN-lock guard intact", async () => {
    const { db } = mockDatabase();
    await expect(
      reportsRouter.createCaller({ ...context(), user: null }).report(input)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const locked = context();
    locked.localAuth = {
      hasSession: true,
      locked: true,
      accountStatus: "active",
      sessionId: 1,
    };
    await expect(
      reportsRouter.createCaller(locked).report(input)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(db.select).not.toHaveBeenCalled();
  });
});
