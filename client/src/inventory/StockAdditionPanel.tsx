import { useEffect, useRef, useState } from "react";
import { Camera, Check, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { formatSar, parseHalala } from "@/lib/money";
import { normalizeImei, queuedOperationHasImei } from "@/lib/imei";
import { enqueue, readQueue, readSnapshot } from "@/lib/offlineQueue";
import type { BranchView } from "@/lib/types";
import ImeiCameraScanner from "@/components/ImeiCameraScanner";
import VoiceCommandAssistant, {
  type AssistantFormDraft,
} from "@/components/VoiceCommandAssistant";
import {
  stockAdditionInput,
  stockAdditionLabels,
  stockAdditionMethods,
  type StockAdditionValidated,
  type StockAdditionMethod,
} from "@shared/stockAddition";
import "@/pages/purchase.css";
function saudiNow() {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 16);
}
const blank = () => ({
  imei: "",
  company: "",
  model: "",
  color: "",
  capacity: "",
  condition: "" as "" | "new" | "used",
  cost: "",
  suggested: "",
  addedAt: saudiNow(),
  reason: "",
});
export default function StockAdditionPanel({
  ownerId,
  branch,
  online,
  onQueueChange,
  onSaved,
  onClose,
}: {
  ownerId: number;
  branch: BranchView;
  online: boolean;
  onQueueChange: () => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState(blank);
  const [lines, setLines] = useState<
    { method: StockAdditionMethod | ""; amount: string }[]
  >([{ method: "", amount: "" }]);
  const [review, setReview] = useState<StockAdditionValidated | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [camera, setCamera] = useState(false);
  const create = trpc.stockAdditions.create.useMutation();
  const api = trpc.useUtils();
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("branchpos-draft", {
        detail: Boolean(form.imei || form.company || form.cost || form.reason),
      })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("branchpos-draft", { detail: false })
      );
    };
  }, [form]);
  const update = (key: keyof typeof form, value: string) => {
    setReview(null);
    setForm(current => ({ ...current, [key]: value }));
  };
  const apply = ({ fields: f }: AssistantFormDraft) => {
    setReview(null);
    setForm(current => ({
      ...current,
      ...(f.imei ? { imei: normalizeImei(f.imei) } : {}),
      ...(f.company ? { company: f.company } : {}),
      ...(f.model ? { model: f.model } : {}),
      ...(f.color ? { color: f.color } : {}),
      ...(f.capacity ? { capacity: f.capacity } : {}),
      ...(f.condition ? { condition: f.condition } : {}),
      ...(f.amountRiyal !== null ? { cost: String(f.amountRiyal) } : {}),
      ...(f.reason ? { reason: f.reason } : {}),
      ...(f.purchasedAt
        ? {
            addedAt: f.purchasedAt.includes("T")
              ? f.purchasedAt
              : `${f.purchasedAt}T${current.addedAt.split("T")[1]}`,
          }
        : {}),
    }));
    const parsed = f.payments.length
      ? f.payments
      : f.paymentMethod
        ? [{ method: f.paymentMethod, amountRiyal: null }]
        : [];
    if (parsed.length)
      setLines(
        parsed.map(p => ({
          method: stockAdditionMethods.includes(p.method as StockAdditionMethod)
            ? (p.method as StockAdditionMethod)
            : "",
          amount: p.amountRiyal === null ? "" : String(p.amountRiyal),
        }))
      );
    if (
      parsed.some(
        p => !stockAdditionMethods.includes(p.method as StockAdditionMethod)
      )
    )
      toast.warning(
        "طريقة الدفع المقروءة غير مدعومة؛ اختر طريقة الدفع الفعلية دون تحويل تلقائي."
      );
    toast.info("راجع الحقول والوقت والدفعات؛ المساعد لم يحفظ أي حركة.");
  };
  const knownDuplicate = async (imei: string) => {
    const [queue, snapshot] = await Promise.all([
      readQueue(ownerId, true),
      readSnapshot<{ imei: string }[]>(ownerId, branch.id),
    ]);
    return (
      queue.some(op => queuedOperationHasImei(op.kind, op.payload, imei)) ||
      (snapshot ?? []).some(d => normalizeImei(d.imei) === imei)
    );
  };
  const openReview = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = stockAdditionInput.safeParse({
      transactionId: crypto.randomUUID(),
      branchId: branch.id,
      imei: form.imei,
      company: form.company,
      model: form.model,
      color: form.color,
      capacity: form.capacity,
      condition: form.condition,
      costHalala: parseHalala(form.cost),
      ...(form.suggested.trim()
        ? { suggestedPriceHalala: parseHalala(form.suggested) }
        : {}),
      addedAt: form.addedAt
        ? new Date(`${form.addedAt}:00+03:00`)
        : new Date(NaN),
      reason: form.reason,
      payments: lines.map(p => ({
        method: p.method,
        amountHalala: parseHalala(p.amount),
      })),
      status: online ? "completed" : "pending_sync",
    });
    if (!payload.success) {
      toast.error(
        payload.error.issues[0]?.message ?? "أكمل بيانات الجهاز والدفعات."
      );
      return;
    }
    try {
      if (await knownDuplicate(payload.data.imei)) {
        toast.error(
          "IMEI موجود في لقطة المخزون أو عملية محلية معلقة؛ راجع السجل."
        );
        return;
      }
      setReview(payload.data);
    } catch {
      toast.error("تعذر فحص التخزين المحلي؛ لم تحفظ العملية.");
    }
  };
  const confirm = async () => {
    if (!review || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (online) {
        await create.mutateAsync(review);
        await Promise.all([
          api.inventory.list.invalidate(),
          api.inventory.search.invalidate(),
          api.stockAdditions.list.invalidate(),
          api.reports.report.invalidate(),
          api.cashDesk.preview.invalidate(),
        ]);
        toast.success("حُفظت إضافة المخزون والدفعات وسجل التدقيق.");
      } else {
        if (await knownDuplicate(review.imei))
          throw new Error("IMEI مكرر محلياً؛ لم تحفظ العملية.");
        await enqueue("stockAddition", review, ownerId);
        onQueueChange();
        toast.success(
          "حُفظت الإضافة مشفرة للمزامنة؛ الجهاز غير متاح للبيع حتى نجاحها."
        );
      }
      setReview(null);
      setForm(blank());
      setLines([{ method: "", amount: "" }]);
      onSaved();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "تعذر حفظ الإضافة؛ أعد المحاولة بنفس المعرّف."
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const cash =
    review?.payments
      .filter(p => p.method === "cash")
      .reduce((sum, p) => sum + p.amountHalala, 0) ?? 0;
  return (
    <section className="panel purchase-entry-card" dir="rtl">
      <div className="panel-heading">
        <div>
          <h3>إضافة مخزون</h3>
          <p>
            جهاز مدفوع للمحل، دون عميل أو بائع. ليست مخزوناً افتتاحياً ولا
            فاتورة شراء عميل.
          </p>
        </div>
        <button className="button small" onClick={onClose} disabled={busy}>
          <X size={16} /> إغلاق
        </button>
      </div>
      <VoiceCommandAssistant
        formKind="stockAddition"
        disabled={!online || busy}
        onApply={apply}
      />
      <form onSubmit={openReview}>
        <fieldset
          className="purchase-section"
          disabled={busy || Boolean(review)}
        >
          <legend>تفاصيل الجهاز — كل الحقول إلزامية إلا السعر المقترح</legend>
          <div className="form-grid">
            <label className="form-field full">
              <span>IMEI *</span>
              <div className="purchase-imei-field">
                <input
                  dir="ltr"
                  inputMode="numeric"
                  value={form.imei}
                  onChange={e => update("imei", normalizeImei(e.target.value))}
                  maxLength={15}
                  required
                />
                <button
                  type="button"
                  className="button"
                  onClick={() => setCamera(true)}
                >
                  <Camera size={16} /> مسح
                </button>
              </div>
            </label>
            {(
              [
                ["company", "الشركة", 100],
                ["model", "الطراز", 120],
                ["capacity", "السعة", 40],
                ["color", "اللون", 60],
              ] as const
            ).map(([key, label, length]) => (
              <label className="form-field" key={key}>
                <span>{label} *</span>
                <input
                  value={form[key]}
                  maxLength={length}
                  onChange={e => update(key, e.target.value)}
                  required
                />
              </label>
            ))}
            <label className="form-field">
              <span>الحالة *</span>
              <select
                value={form.condition}
                onChange={e => update("condition", e.target.value)}
                required
              >
                <option value="">اختر الحالة الفعلية</option>
                <option value="new">جديد</option>
                <option value="used">مستخدم</option>
              </select>
            </label>
            <label className="form-field">
              <span>التكلفة — ريال *</span>
              <input
                dir="ltr"
                inputMode="decimal"
                value={form.cost}
                onChange={e => update("cost", e.target.value)}
                required
              />
            </label>
            <label className="form-field">
              <span>سعر بيع مقترح — ريال (اختياري)</span>
              <input
                dir="ltr"
                inputMode="decimal"
                value={form.suggested}
                onChange={e => update("suggested", e.target.value)}
              />
            </label>
            <label className="form-field">
              <span>تاريخ ووقت الإضافة — السعودية *</span>
              <input
                type="datetime-local"
                value={form.addedAt}
                onChange={e => update("addedAt", e.target.value)}
                required
              />
            </label>
            <label className="form-field full">
              <span>سبب الإضافة *</span>
              <textarea
                value={form.reason}
                maxLength={1000}
                onChange={e => update("reason", e.target.value)}
                required
              />
            </label>
          </div>
        </fieldset>
        <fieldset
          className="purchase-section"
          disabled={busy || Boolean(review)}
        >
          <legend>
            الدفعات الفعلية — المجموع يجب أن يساوي التكلفة بالهللة
          </legend>
          {lines.map((line, i) => (
            <div className="form-grid" key={i}>
              <label className="form-field">
                <span>الوسيلة *</span>
                <select
                  value={line.method}
                  onChange={e =>
                    setLines(current =>
                      current.map((p, index) =>
                        index === i
                          ? {
                              ...p,
                              method: e.target.value as StockAdditionMethod,
                            }
                          : p
                      )
                    )
                  }
                  required
                >
                  <option value="">اختر وسيلة فعلية</option>
                  {stockAdditionMethods.map(method => (
                    <option key={method} value={method}>
                      {stockAdditionLabels[method]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span>المبلغ — ريال *</span>
                <input
                  dir="ltr"
                  inputMode="decimal"
                  value={line.amount}
                  onChange={e =>
                    setLines(current =>
                      current.map((p, index) =>
                        index === i ? { ...p, amount: e.target.value } : p
                      )
                    )
                  }
                  required
                />
              </label>
              <button
                type="button"
                className="button small"
                onClick={() =>
                  setLines(current => current.filter((_, index) => index !== i))
                }
                disabled={lines.length <= 1}
              >
                حذف الدفعة
              </button>
            </div>
          ))}
          <button
            type="button"
            className="button"
            onClick={() =>
              setLines(current => [...current, { method: "", amount: "" }])
            }
            disabled={lines.length >= 10}
          >
            <Plus size={15} /> إضافة وسيلة
          </button>
          <p className="form-hint">
            مجموع الدفعات:{" "}
            {formatSar(
              lines.reduce((sum, p) => sum + (parseHalala(p.amount) ?? 0), 0)
            )}
            . التحويل مصروف مخزون بنكي مستقل، وليس نقداً في الدرج؛ لا تسجل هذه
            الدفعات مرة أخرى كمصروف يدوي.
          </p>
        </fieldset>
        {!online && (
          <div className="notice warning">
            تُحفظ الإضافة محلياً مشفرة لحسابك وفرعك؛ لا يرتفع المخزون المركزي
            ولا يصبح الجهاز متاحاً للبيع قبل نجاح المزامنة. الصوت والتحليل
            يحتاجان اتصالاً.
          </div>
        )}
        {!review && (
          <button className="button primary" type="submit" disabled={busy}>
            <Check size={16} /> مراجعة إضافة المخزون
          </button>
        )}
      </form>
      {review && (
        <section
          className="notice"
          role="region"
          aria-label="مراجعة إضافة المخزون"
        >
          <div>
            <h4>راجع ثم أكد الحفظ</h4>
            <p>
              {branch.name} · {review.company} {review.model} ·{" "}
              {review.capacity} · {review.color} ·{" "}
              {review.condition === "new" ? "جديد" : "مستخدم"}
            </p>
            <p className="imei">{review.imei}</p>
            <p>
              {new Intl.DateTimeFormat("ar-SA", {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "Asia/Riyadh",
              }).format(review.addedAt)}{" "}
              · السبب: {review.reason}
            </p>
            <p>
              زيادة قيمة المخزون {formatSar(review.costHalala)}؛ نقص النقد
              المتوقع {formatSar(cash)}. السعر المقترح:{" "}
              {review.suggestedPriceHalala
                ? formatSar(review.suggestedPriceHalala)
                : "غير مسجل"}
              .
            </p>
            {review.payments.map((p, i) => (
              <p key={i}>
                {stockAdditionLabels[p.method]}: {formatSar(p.amountHalala)} —
                تسجيل يدوي لا يثبت تسوية مزود.
              </p>
            ))}
            <div className="purchase-form-actions">
              <button
                className="button primary"
                onClick={() => void confirm()}
                disabled={busy}
              >
                {busy
                  ? "جارٍ الحفظ…"
                  : online
                    ? "تأكيد وحفظ إضافة المخزون"
                    : "تأكيد الحفظ المحلي"}
              </button>
              <button
                className="button"
                onClick={() => setReview(null)}
                disabled={busy}
              >
                العودة للتعديل
              </button>
            </div>
          </div>
        </section>
      )}
      {camera && (
        <ImeiCameraScanner
          onCapture={value => {
            update("imei", normalizeImei(value));
            setCamera(false);
          }}
          onClose={() => setCamera(false)}
        />
      )}
    </section>
  );
}
