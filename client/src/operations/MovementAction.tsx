import { useState } from "react";
import { formatSar, parseHalala } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import type {
  MovementListItem,
  MovementPaymentRow,
  PaymentMethod,
} from "../../../server/operations/contracts";
import VoiceCommandAssistant, {
  type AssistantFormDraft,
} from "../components/VoiceCommandAssistant";
import { OpsDialog, OpsField, OpsFeedback, operationMethodLabels } from "./ui";

export type MovementActionValue = {
  mode: "payment" | "confirm" | "return" | "receive" | "finalize";
  item: MovementListItem;
  payment?: MovementPaymentRow;
};
const actionTitles = {
  payment: "تسجيل تحصيل فعلي",
  confirm: "مراجعة تحصيل يدوياً",
  return: "تأكيد عودة الجهاز",
  receive: "تأكيد استلام تحويل الفرع",
  finalize: "إتمام البيع المعلق",
};
export function MovementAction({
  action,
  onClose,
  onSaved,
}: {
  action: MovementActionValue;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [amount, setAmount] = useState(() =>
    action.item.remainingHalala && action.item.remainingHalala > 0
      ? (action.item.remainingHalala / 100).toFixed(2)
      : ""
  );
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [belowReason, setBelowReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const record = trpc.movements.recordPayment.useMutation();
  const confirm = trpc.movements.confirmPayment.useMutation();
  const restore = trpc.movements.returnDevice.useMutation();
  const receive = trpc.movements.receive.useMutation();
  const finalize = trpc.movements.finalizeSale.useMutation();
  const busy = [record, confirm, restore, receive, finalize].some(
    value => value.isPending
  );
  const { item, mode } = action;
  const applyMovementActionDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    setError(null);
    if (fields.amountRiyal !== null && fields.amountRiyal > 0)
      setAmount(fields.amountRiyal.toFixed(2));
    if (
      fields.paymentMethod &&
      Object.prototype.hasOwnProperty.call(
        operationMethodLabels,
        fields.paymentMethod
      )
      )
      setMethod(fields.paymentMethod as PaymentMethod);
    if (fields.reason) setReason(fields.reason);
    if (fields.paymentReference) setReference(fields.paymentReference);
  };
  const belowCost =
    mode === "finalize" &&
    item.expectedAmountHalala !== null &&
    item.expectedAmountHalala < item.costHalala;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!acknowledged) {
      setError("راجع البيانات وأكد الإجراء أولاً.");
      return;
    }
    try {
      if (mode === "payment") {
        const value = parseHalala(amount);
        if (value === null || value <= 0)
          throw new Error("أدخل مبلغاً موجباً صحيحاً.");
        await record.mutateAsync({
          requestId,
          movementId: item.id,
          method,
          amountHalala: value,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        });
      } else if (mode === "confirm") {
        if (!action.payment) throw new Error("حدد التحصيل المراد مراجعته.");
        await confirm.mutateAsync({
          paymentId: action.payment.id,
          reference: reference.trim(),
          reason: reason.trim(),
        });
      } else if (mode === "receive")
        await receive.mutateAsync({
          movementId: item.id,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        });
      else if (mode === "return")
        await restore.mutateAsync({
          movementId: item.id,
          reason: reason.trim(),
        });
      else
        await finalize.mutateAsync({
          movementId: item.id,
          reason: reason.trim(),
          ...(belowCost ? { belowCostReason: belowReason.trim() } : {}),
        });
      await onSaved();
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "تعذر اعتماد الإجراء. لم تحذف بيانات الحركة."
      );
    }
  };
  return (
    <OpsDialog
      title={actionTitles[mode]}
      description={`${item.company} ${item.model} · ${item.recipientName} · IMEI ${item.imei}`}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={submit}>
        <OpsFeedback error={error} />
        <div style={{ marginBottom: 14 }}>
          <VoiceCommandAssistant
            formKind="movement"
            validationContext={`movement-action-${mode}`}
            disabled={busy}
            onApply={applyMovementActionDraft}
          />
        </div>
        <dl className="ops-details">
          <div>
            <dt>رقم الحركة</dt>
            <dd>#{item.id}</dd>
          </div>
          <div>
            <dt>المبلغ المستحق</dt>
            <dd>
              {item.expectedAmountHalala === null
                ? "لا يوجد بيع"
                : formatSar(item.expectedAmountHalala)}
            </dd>
          </div>
          <div>
            <dt>المتبقي للتحصيل</dt>
            <dd>
              {item.remainingHalala === null
                ? "—"
                : formatSar(item.remainingHalala)}
            </dd>
          </div>
        </dl>
        {mode === "payment" && (
          <div className="form-grid">
            <OpsField label="وسيلة التحصيل *">
              <select
                value={method}
                onChange={event =>
                  setMethod(event.target.value as PaymentMethod)
                }
              >
                {Object.entries(operationMethodLabels).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value}
                  </option>
                ))}
              </select>
            </OpsField>
            <OpsField label="المبلغ الذي تم قبضه — ريال *">
              <input
                value={amount}
                onChange={event => setAmount(event.target.value)}
                inputMode="decimal"
                required
              />
            </OpsField>
            <OpsField label="مرجع العملية / الإيصال" full>
              <input
                value={reference}
                onChange={event => setReference(event.target.value)}
                maxLength={160}
              />
            </OpsField>
          </div>
        )}
        {mode === "confirm" && (
          <>
            <div className="notice warning">
              تراجع يدوياً تحصيل {formatSar(action.payment?.amountHalala)} عبر{" "}
              {operationMethodLabels[action.payment?.method ?? ""]}. لن يتغير
              إلى «مؤكد من المزود» دون تكامل رسمي.
            </div>
            <OpsField label="مرجع إثبات التحصيل *">
              <input
                value={reference}
                onChange={event => setReference(event.target.value)}
                required
                maxLength={160}
              />
            </OpsField>
          </>
        )}
        {mode !== "payment" && (
          <OpsField
            label={
              mode === "receive"
                ? "ملاحظة الاستلام"
                : "سبب الإجراء / المراجعة *"
            }
          >
            <textarea
              value={reason}
              onChange={event => setReason(event.target.value)}
              required={mode !== "receive"}
              maxLength={1000}
              rows={3}
            />
          </OpsField>
        )}
        {belowCost && (
          <OpsField label="اعتماد البيع بأقل من التكلفة — سبب المدير *">
            <textarea
              value={belowReason}
              onChange={event => setBelowReason(event.target.value)}
              required
              maxLength={1000}
              rows={2}
            />
          </OpsField>
        )}
        {mode === "return" && (
          <div className="ops-panel-note">
            تؤكد عودة الجهاز فعلياً للمحل. إذا سبق قبض مبلغ، يجب أولاً تسجيل رد
            فعلي مرتبط بالحركة من الصندوق؛ لا يحذف التحصيل أو يُفترض رده
            تلقائياً.
          </div>
        )}
        {mode === "finalize" && (
          <div className="notice warning">
            سيُنشأ بيع واحد للجهاز بقيمته المتفق عليها بعد استكمال مراجعة
            التحصيلات. لا تُقبض المبالغ مرة ثانية ولا تعتبر هذه الخطوة تسوية
            آلية مع مزود الدفع.
          </div>
        )}
        <label
          className="ops-panel-note"
          style={{ display: "flex", alignItems: "flex-start", gap: 10 }}
        >
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={event => setAcknowledged(event.target.checked)}
            required
            style={{ width: 18, height: 18, marginTop: 4 }}
          />
          <span>
            {mode === "payment"
              ? "أؤكد أن المبلغ تم قبضه فعلياً؛ هذه الشاشة لا تخصم من بطاقة أو تُجري تحويلاً بنكياً."
              : "راجعت IMEI والجهة والمبالغ، وأعتمد الإجراء بصلاحيتي."}
          </span>
        </label>
        <div className="ops-actions">
          <button
            className="button primary"
            type="submit"
            disabled={busy || !acknowledged}
          >
            {busy ? "جارٍ الاعتماد…" : actionTitles[mode]}
          </button>
          <button
            className="button"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            إلغاء
          </button>
        </div>
      </form>
    </OpsDialog>
  );
}
