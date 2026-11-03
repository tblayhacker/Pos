import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { formatSar, parseHalala } from "@/lib/money";
import type { PaymentMethod } from "../../../server/operations/contracts";
import { OpsDialog, OpsField, OpsFeedback, operationMethodLabels } from "./ui";

export type CashCategory = "expense" | "refund" | "deposit" | "withdrawal";
export const cashCategoryLabels: Record<CashCategory, string> = {
  expense: "مصروف",
  refund: "رد مبلغ فعلي",
  deposit: "إيداع للصندوق",
  withdrawal: "سحب من الصندوق",
};
export function CashEntryDialog({
  branchId,
  branchName,
  date,
  initialCategory = "expense",
  initialMovement = "",
  onClose,
  onSaved,
}: {
  branchId: number;
  branchName: string;
  date: string;
  initialCategory?: CashCategory;
  initialMovement?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [category, setCategory] = useState<CashCategory>(initialCategory);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [movement, setMovement] = useState(initialMovement);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const create = trpc.cashDesk.entry.useMutation();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const value = parseHalala(amount);
    if (value === null || value <= 0 || !reason.trim() || !confirmed) {
      setError("أدخل مبلغاً موجباً والسبب، ثم أكد أن الحركة حدثت فعلياً.");
      return;
    }
    if (category === "refund" && movement && !/^[1-9]\d*$/.test(movement)) {
      setError("رقم حركة الجهاز غير صحيح.");
      return;
    }
    try {
      await create.mutateAsync({
        requestId,
        branchId,
        date,
        category,
        method,
        amountHalala: value,
        reason: reason.trim(),
        ...(category === "refund" && movement
          ? { movementId: Number(movement) }
          : {}),
      });
      await onSaved();
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "تعذر حفظ القيد، ولم يحذف أي تحصيل."
      );
    }
  };
  return (
    <OpsDialog
      title="تسجيل حركة مالية فعلية"
      description={`${branchName} · ${date} · تُحسب الحركة النقدية فقط في رصيد الصندوق.`}
      busy={create.isPending}
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <OpsFeedback error={error} />
        <div className="form-grid">
          <OpsField label="نوع الحركة *">
            <select
              value={category}
              onChange={event => {
                setCategory(event.target.value as CashCategory);
                setConfirmed(false);
              }}
            >
              {Object.entries(cashCategoryLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="الوسيلة *">
            <select
              value={method}
              onChange={event => {
                setMethod(event.target.value as PaymentMethod);
                setConfirmed(false);
              }}
            >
              {Object.entries(operationMethodLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </OpsField>
          <OpsField label="المبلغ — ريال *">
            <input
              value={amount}
              onChange={event => {
                setAmount(event.target.value);
                setConfirmed(false);
              }}
              inputMode="decimal"
              required
              placeholder="0.00"
            />
          </OpsField>
          {category === "refund" && (
            <OpsField label="رقم حركة البيع المعلق — إن كان الرد مرتبطاً بها">
              <input
                value={movement}
                onChange={event => {
                  setMovement(event.target.value.replace(/\D/g, ""));
                  setConfirmed(false);
                }}
                inputMode="numeric"
                placeholder="رقم الحركة، لا رقم الفاتورة"
              />
            </OpsField>
          )}
          <OpsField label="سبب الحركة ومرجعها *" full>
            <textarea
              rows={3}
              required
              value={reason}
              onChange={event => {
                setReason(event.target.value);
                setConfirmed(false);
              }}
              maxLength={1000}
              placeholder="وضح سبب الدفع أو القبض والمرجع الداعم"
            />
          </OpsField>
        </div>
        <div className="ops-panel-note">
          {category === "refund"
            ? "هذا سجل لرد مبلغ تم فعلياً، ولا ينفذ إرجاع مبلغ من البنك أو شركة التقسيط. ربطه بحركة الجهاز يحفظ التحصيل والرد معاً ويمنع رد أكثر مما تم قبضه."
            : "المبيعات والمشتريات والتحصيلات تُحتسب تلقائياً من سجلاتها؛ لا تُعد إدخالها هنا كي لا تتكرر حركة المال."}
        </div>
        <label
          className="ops-panel-note"
          style={{ display: "flex", alignItems: "flex-start", gap: 10 }}
        >
          <input
            type="checkbox"
            required
            checked={confirmed}
            onChange={event => setConfirmed(event.target.checked)}
            style={{ width: 18, height: 18, marginTop: 4 }}
          />
          <span>
            أؤكد أن {cashCategoryLabels[category]} بقيمة{" "}
            {parseHalala(amount) === null
              ? "—"
              : formatSar(parseHalala(amount))}{" "}
            عبر {operationMethodLabels[method]} تم فعلياً للفرع والتاريخ
            المحددين.
          </span>
        </label>
        <div className="ops-actions">
          <button
            type="submit"
            className="button primary"
            disabled={!confirmed || create.isPending}
          >
            {create.isPending ? "جارٍ الحفظ…" : "اعتماد القيد"}
          </button>
          <button
            className="button"
            type="button"
            onClick={onClose}
            disabled={create.isPending}
          >
            إلغاء
          </button>
        </div>
      </form>
    </OpsDialog>
  );
}
