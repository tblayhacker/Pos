import { describe, expect, it } from "vitest";
import { managerBranchIds, type ReportingDatabase } from "./reporting/access";

function database(ids: number[]) {
  const query: Record<string, unknown> = {};
  query.from = () => query;
  query.innerJoin = () => query;
  query.where = async () => ids.map(id => ({ id }));
  return { select: () => query } as unknown as ReportingDatabase;
}

describe("manager reporting scope", () => {
  it("denies registered employees even when a stale legacy role is admin", async () => {
    await expect(
      managerBranchIds(database([1, 2]), {
        id: 1,
        role: "admin",
        accountRole: "employee",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("allows owners to aggregate active branches and deduplicates memberships", async () => {
    await expect(
      managerBranchIds(database([1, 2, 2, 3]), {
        id: 1,
        role: "admin",
        accountRole: "owner",
      })
    ).resolves.toEqual([1, 2, 3]);
  });
  it("restricts branch managers to explicitly managed branches", async () => {
    await expect(
      managerBranchIds(
        database([2]),
        { id: 4, role: "user", accountRole: "branch_manager" },
        1
      )
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      managerBranchIds(
        database([2]),
        { id: 4, role: "user", accountRole: "branch_manager" },
        2
      )
    ).resolves.toEqual([2]);
  });
  it("denies a general manager an inactive or missing selected branch", async () => {
    await expect(
      managerBranchIds(
        database([1]),
        { id: 2, role: "admin", accountRole: "general_manager" },
        9
      )
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
