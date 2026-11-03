import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";

export type OperationKind = "sale" | "purchase";

type OperationInput = Record<string, unknown> & {
  status: "pending_sync" | "completed";
};

function canonicalValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, canonicalValue(entry)])
    );
  }
  return value;
}

/** Call only with Zod-validated input (trimmed strings, coerced dates, defaults).
 * Only the top-level transport/sync status is transient; nested fields, array
 * order, optional logical fields and full-precision timestamps remain bound.
 * Never log the input or canonical serialization: these can contain identity PII.
 */
export function hashOperationInput(
  kind: OperationKind,
  input: OperationInput
): string {
  const { status: _status, ...logicalInput } = input;
  return createHash("sha256")
    .update(
      JSON.stringify(canonicalValue({ version: 1, kind, input: logicalInput }))
    )
    .digest("hex");
}

export type ReplayRecord = {
  id: number;
  transactionId: string;
  branchId: number;
  createdBy: number;
};
export type ReplayReceipt = {
  kind: OperationKind;
  transactionId: string;
  requestHash: string;
  actorId: number;
  branchId: number;
  resultId: number;
};

/** The caller must additionally authorize the ACTUAL existing record's branch.
 * A receipt alone (or a historical domain row alone) is never an acknowledgement.
 * Return only the verified result ID, not a domain row or any customer data.
 */
export function verifyOperationReplay(request: {
  kind: OperationKind;
  transactionId: string;
  requestHash: string;
  actorId: number;
  branchId: number;
  existing: ReplayRecord | undefined;
  receipt: ReplayReceipt | undefined;
}): number {
  const { existing, receipt } = request;
  if (existing && !receipt)
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "العملية مسجلة سابقاً دون بصمة يمكن التحقق منها. احتفظ بالعملية المحلية واطلب من المدير مراجعة السجل الأصلي؛ لا تغيّر معرّف العملية أو تعد تسجيلها قبل المراجعة.",
    });
  if (
    !existing ||
    !receipt ||
    existing.transactionId !== request.transactionId ||
    existing.createdBy !== request.actorId ||
    existing.branchId !== request.branchId ||
    receipt.kind !== request.kind ||
    receipt.transactionId !== request.transactionId ||
    receipt.actorId !== request.actorId ||
    receipt.branchId !== request.branchId ||
    receipt.resultId !== existing.id ||
    receipt.requestHash !== request.requestHash
  )
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "تعذر التحقق من تطابق الموظف والفرع ومحتوى العملية المعاد إرسالها. احتفظ بالعملية المحلية واطلب مراجعة المدير؛ لا تغيّر معرّف العملية.",
    });
  return existing.id;
}
