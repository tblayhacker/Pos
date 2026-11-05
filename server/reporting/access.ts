import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { branches, branchUsers } from "../../drizzle/schema";
import type { getDb } from "../db";

export type ReportingDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type ReportingPrincipal = {
  id: number;
  role: string;
  accountRole?: string;
};

export function isGlobalReportManager(user: ReportingPrincipal): boolean {
  return (
    user.accountRole === "owner" ||
    user.accountRole === "general_manager" ||
    (user.accountRole === undefined && user.role === "admin")
  );
}

/** Membership never promotes an explicitly registered employee into management. */
export async function managerBranchIds(
  db: Pick<ReportingDatabase, "select">,
  user: ReportingPrincipal,
  branchId?: number
): Promise<number[]> {
  if (
    !isGlobalReportManager(user) &&
    user.accountRole !== undefined &&
    user.accountRole !== "branch_manager"
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "تفاصيل التكاليف والأرباح وحركات الاعتماد متاحة للمدير المخول فقط.",
    });
  }
  const ids = isGlobalReportManager(user)
    ? (
        await db
          .select({ id: branches.id })
          .from(branches)
          .where(eq(branches.active, 1))
      ).map(row => row.id)
    : (
        await db
          .select({ id: branches.id })
          .from(branchUsers)
          .innerJoin(branches, eq(branchUsers.branchId, branches.id))
          .where(
            and(
              eq(branchUsers.userId, user.id),
              eq(branchUsers.active, 1),
              eq(branchUsers.role, "manager"),
              eq(branches.active, 1)
            )
          )
      ).map(row => row.id);
  const unique = [...new Set(ids)];
  if (branchId !== undefined) {
    if (!unique.includes(branchId))
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "هذا الفرع خارج صلاحياتك الإدارية.",
      });
    return [branchId];
  }
  return unique;
}

export async function assertManagerBranch(
  db: Pick<ReportingDatabase, "select">,
  user: ReportingPrincipal,
  branchId: number
): Promise<void> {
  await managerBranchIds(db, user, branchId);
}
