import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { auditEvents } from "../../drizzle/schema";
import { getDb } from "../db";
import type { ReportingPrincipal } from "../reporting/access";
import { MAX_SOURCE_ROWS } from "./contracts";
import { deviceMovements } from "./schema";
import { fail } from "./domain";

export type OperationsDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type OperationsExecutor = Pick<
  OperationsDatabase,
  "select" | "insert" | "update"
>;
export type Principal = ReportingPrincipal;
export async function database(): Promise<OperationsDatabase> {
  const db = await getDb();
  if (!db)
    fail(
      "قاعدة البيانات غير متاحة؛ طبّق الترحيل المراجع قبل استخدام الحركات والصندوق.",
      "PRECONDITION_FAILED"
    );
  return db;
}
export function bounded<T>(
  rows: T[],
  label: string,
  cap = MAX_SOURCE_ROWS
): T[] {
  if (rows.length > cap)
    fail(
      `تجاوز ${label} حد ${cap} سجل؛ ضيّق النطاق أو اطلب تقريراً مقسماً. لم يُعرض إجمالي ناقص.`,
      "PRECONDITION_FAILED"
    );
  return rows;
}
export function databaseErrorCode(error: unknown): string | undefined {
  // Drizzle wraps driver errors in `cause`; never parse SQL/message text.
  const visited = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && code.startsWith("ER_")) return code;
    current = cause;
  }
  return undefined;
}
export async function atomic<T>(
  db: OperationsDatabase,
  callback: (tx: OperationsExecutor) => Promise<T>
): Promise<T> {
  try {
    return await db.transaction(callback);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    const driverCode = databaseErrorCode(error);
    throw new TRPCError({
      code:
        driverCode === "ER_DUP_ENTRY"
          ? "CONFLICT"
          : driverCode === "ER_LOCK_WAIT_TIMEOUT"
            ? "TIMEOUT"
            : "INTERNAL_SERVER_ERROR",
      message:
        "تعذر اعتماد العملية المتزامنة. أعد المحاولة بنفس المعرّف؛ لا تنشئ قيداً مكرراً.",
      cause: error,
    });
  }
}
export async function lockMovement(tx: OperationsExecutor, movementId: number) {
  const [row] = await tx
    .select()
    .from(deviceMovements)
    .where(eq(deviceMovements.id, movementId))
    .limit(1)
    .for("update");
  if (!row) fail("حركة الجهاز غير موجودة.", "NOT_FOUND");
  return row;
}
export async function audit(
  tx: OperationsExecutor,
  principal: Principal,
  branchId: number,
  entityType: string,
  entityId: number,
  action: string,
  details: unknown
) {
  await tx.insert(auditEvents).values({
    branchId,
    entityType,
    entityId,
    action,
    actorId: principal.id,
    details: JSON.stringify(details),
  });
}
