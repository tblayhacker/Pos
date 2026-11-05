import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CalendarDays,
  CheckCircle2,
  LockKeyhole,
  Plus,
  RotateCcw,
  Wallet,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import type { BranchView } from "@/lib/types";
import { formatSar, parseHalala } from "@/lib/money";
import {
  CashEntryDialog,
  cashCategoryLabels,
  type CashCategory,
} from "@/operations/CashEntryDialog";
import {
  OpsConnection,
  OpsDialog,
  OpsField,
  OpsFeedback,
  OpsRefresh,
  operationDate,
  operationMethodLabels,
  queryDate,
} from "@/operations/ui";
import "@/operations/operations.css";

export default function CashDeskPage({
  branches,
  branchId,
  online,
}: {
  branches: BranchView[];
  branchId: number;
  online: boolean;
}) {
  const query = new URLSearchParams(window.location.search);
  const [selected, setSelected] = useState(() => {
    const linked = Number(query.get("branch"));
    return branches.some(branch => branch.id === linked)
      ? linked
      : branchId || branches[0]?.id || 0;
  });
  const [date, setDate] = useState(queryDate);
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [reopenModal, setReopenModal] = useState(false);
  const [closeModal, setCloseModal] = useState(false);
  const [entryModal, setEntryModal] = useState(
    () => query.get("category") === "refund" && Boolean(query.get("movement"))
  );
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const branch = branches.find(item => item.id === selected);
  const preview = trpc.cashDesk.preview.useQuery(
    { branchId: selected || 1, date },
    {
      enabled: online && Boolean(branch),
      retry: false,
      refetchInterval: online ? 20_000 : false,
    }
  );
  const open = trpc.cashDesk.open.useMutation();
  const close = trpc.cashDesk.close.useMutation();
  const reopen = trpc.cashDesk.reopen.useMutation();
  const api = trpc.useUtils();
  const data = preview.data;
  const busy = open.isPending || close.isPending || reopen.isPending;
  useEffect(() => {
    const dirty = Boolean(
      opening || counted || note || reopenModal || closeModal || entryModal
    );
    window.dispatchEvent(new CustomEvent("branchpos-draft", { detail: dirty }));
    return () => {
      window.dispatchEvent(
        new CustomEvent("branchpos-draft", { detail: false })
      );
    };
  }, [opening, counted, note, reopenModal, closeModal, entryModal]);
  const refresh = async () => {
    await Promise.all([
      preview.refetch(),
      api.reports.report.invalidate(),
      api.movements.list.invalidate(),
      api.movements.detail.invalidate(),
    ]);
  };
  const saveOpening = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    const value = parseHalala(opening);
    if (value === null) {
      setError(
        "أدخل رصيد افتتاح صحيحاً؛ الصفر مقبول إذا كان الصندوق فارغاً فعلياً."
      );
      return;
    }
    try {
      await open.mutateAsync({
        branchId: selected,
        date,
        openingHalala: value,
      });
      setOpening("");
      setSuccess("تم تسجيل رصيد افتتاح اليوم.");
      await refresh();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "تعذر تسجيل الافتتاح."
      );
    }
  };
  const saveClose = async () => {
    setError(null);
    setSuccess(null);
    const value = parseHalala(counted);
    if (value === null) {
      setError("أدخل المبلغ الذي تم عده فعلياً.");
      setCloseModal(false);
      return;
    }
    try {
      await close.mutateAsync({
        branchId: selected,
        date,
        countedHalala: value,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setCounted("");
      setNote("");
      setCloseModal(false);
      setSuccess("حُفظ تقفيل اليوم كلقطة مستقلة مع المبلغ المعدود والفرق.");
      await refresh();
    } catch (failure) {
      setCloseModal(false);
      setError(
        failure instanceof Error ? failure.message : "تعذر حفظ التقفيل."
      );
    }
  };
  const saveReopen = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await reopen.mutateAsync({
        branchId: selected,
        date,
        reason: reopenReason.trim(),
      });
      setReopenReason("");
      setReopenModal(false);
      setSuccess("أعيد فتح اليوم للمراجعة؛ التقفيل السابق محفوظ ولم يُحذف.");
      await refresh();
    } catch (failure) {
      setReopenModal(false);
      setError(
        failure instanceof Error ? failure.message : "تعذر إعادة فتح اليوم."
      );
    }
  };
  const switchContext = (nextBranch: number, nextDate: string) => {
    if (
      (opening || counted || note || entryModal || reopenModal) &&
      !window.confirm(
        "لديك مسودة غير محفوظة. هل تريد تغيير الفرع أو التاريخ وإلغاء المسودة فقط؟"
      )
    )
      return;
    setSelected(nextBranch);
    setDate(nextDate);
    setOpening("");
    setCounted("");
    setNote("");
    setError(null);
    setSuccess(null);
    setEntryModal(false);
    setReopenModal(false);
    setCloseModal(false);
  };
  const countedValue = parseHalala(counted);
  const previewVariance =
    data?.expectedHalala !== null &&
    data?.expectedHalala !== undefined &&
    countedValue !== null
      ? countedValue - data.expectedHalala
      : null;
  return (
    <div className="ops-page">
      <header className="ops-heading">
        <div>
          <h2>تقفيل اليوم… من أول ريال لآخره</h2>
          <p>
            رصيد افتتاح ومقبوضات ومصروفات وعد فعلي؛ فصل النقد عن الشبكة
            والتقسيط، مع حفظ كل مراجعة.
          </p>
        </div>
        <div className="ops-heading-actions">
          <OpsRefresh
            onClick={() => void preview.refetch()}
            busy={preview.isFetching}
            disabled={!online || !branch}
          />
          <button
            className="button primary"
            onClick={() => setEntryModal(true)}
            disabled={!online || !branch || data?.status !== "open"}
          >
            <Plus size={16} />
            تسجيل قبض أو صرف
          </button>
        </div>
      </header>
      <OpsConnection online={online} />
      <div className="ops-search">
        <select
          aria-label="فرع الصندوق"
          value={selected}
          onChange={event => switchContext(Number(event.target.value), date)}
        >
          {!branches.length && <option value="0">لا توجد فروع</option>}
          {branches.map(item => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <label className="ops-date-control">
          <CalendarDays size={17} />
          <span>يوم الصندوق</span>
          <input
            type="date"
            min="2000-01-01"
            max="2099-12-31"
            aria-label="تاريخ الصندوق بتوقيت السعودية"
            value={date}
            onChange={event => {
              if (event.target.value)
                switchContext(selected, event.target.value);
            }}
          />
        </label>
        <span className="tag neutral">توقيت السعودية · Asia/Riyadh</span>
        {data && (
          <span className={`tag ${data.status === "closed" ? "good" : "warn"}`}>
            {data.status === "not_opened"
              ? "لم يسجل الافتتاح"
              : data.status === "open"
                ? "اليوم مفتوح"
                : "اليوم مقفل"}
          </span>
        )}
      </div>
      <OpsFeedback error={error} success={success} />
      {preview.error ? (
        <div className="error-inline">{preview.error.message}</div>
      ) : preview.isPending ? (
        <section className="ops-empty">جارٍ قراءة حركات اليوم…</section>
      ) : !branch || !data ? (
        <section className="ops-empty">
          اختر فرعاً متاحاً لقراءة صندوقه.
        </section>
      ) : (
        <>
          {data.needsReview && (
            <div className="notice warning">
              <AlertTriangle size={20} />
              <div>
                <strong>وصلت حركات بعد التقفيل أو تغيرت بيانات مصدره</strong>
                اللقطة السابقة لم تتغير. راجع الفرق ثم أعد فتح اليوم بصلاحية
                المدير وأغلقه مجدداً بعد العد.
              </div>
            </div>
          )}
          <div className="ops-cards">
            <Stat
              label="رصيد الافتتاح"
              amount={data.openingHalala}
              foot="صريح لكل فرع ويوم"
            />
            <Stat
              label="النقد المتوقع حالياً"
              amount={data.expectedHalala}
              foot="محسوب من الحركات المسجلة"
            />
            <Stat
              label="آخر عد فعلي محفوظ"
              amount={data.countedHalala}
              foot="لقطة آخر تقفيل"
            />
            <Stat
              label="فرق آخر تقفيل"
              amount={data.varianceHalala}
              foot="الفعلي ناقص المتوقع وقت التقفيل"
              variance
            />
          </div>
          <div className="ops-two-col">
            <section className="panel">
              <h3 className="ops-section-title">
                <Wallet size={19} />
                رحلة النقد في الصندوق
              </h3>
              <KV label="رصيد الافتتاح" amount={data.openingHalala} />
              <KV
                label="+ نقد المبيعات المباشرة"
                amount={data.cashSalesHalala}
              />
              <KV
                label="+ تحصيلات البيع المعلق"
                amount={data.cashMovementCollectionsHalala}
              />
              <KV label="+ إيداعات الصندوق" amount={data.cashDepositsHalala} />
              <KV label="− مشتريات نقدية" amount={data.cashPurchasesHalala} />
              <KV label="− إضافة مخزون نقدية" amount={data.cashStockAdditionsHalala ?? 0} />
              <KV label="− مصروفات نقدية" amount={data.cashExpensesHalala} />
              <KV label="− مبالغ رُدت فعلياً" amount={data.cashRefundsHalala} />
              <KV
                label="− سحوبات الصندوق"
                amount={data.cashWithdrawalsHalala}
              />
              <div className="ops-kv total">
                <span>الرصيد المتوقع</span>
                <strong>
                  {data.expectedHalala === null
                    ? "سجّل الافتتاح أولاً"
                    : formatSar(data.expectedHalala)}
                </strong>
              </div>
              <p className="ops-disclaimer">
                المرتجع المخزني وحده ليس صرفاً نقدياً. رصيد الاستبدال ليس قبضاً
                أو صرفاً نقدياً. تحصيل البيع المعلق لا يُحتسب مرة ثانية عند
                إصدار فاتورته.
              </p>
            </section>
            <section className="panel">
              <h3 className="ops-section-title">
                <Banknote size={19} />
                {data.status === "not_opened"
                  ? "ابدأ برصيد افتتاح حقيقي"
                  : data.status === "closed"
                    ? "تقفيل محفوظ"
                    : "العد الفعلي وتقفيل اليوم"}
              </h3>
              {data.status === "not_opened" ? (
                <form onSubmit={saveOpening}>
                  <p className="form-hint">
                    لا نفترض أن الصندوق بدأ بصفر. أدخل الرصيد الفعلي عند بداية
                    هذا اليوم، حتى لو كان صفراً.
                  </p>
                  <OpsField label="رصيد بداية اليوم — ريال *">
                    <input
                      className="ops-amount-input"
                      value={opening}
                      onChange={event => setOpening(event.target.value)}
                      inputMode="decimal"
                      placeholder="0.00"
                      required
                    />
                  </OpsField>
                  <div className="ops-actions">
                    <button
                      className="button primary"
                      type="submit"
                      disabled={!online || busy}
                    >
                      حفظ رصيد الافتتاح
                    </button>
                  </div>
                </form>
              ) : data.status === "closed" ? (
                <>
                  <div className="notice">
                    <CheckCircle2 size={19} />
                    <div>
                      <strong>حفظت لقطة اليوم</strong>
                      {operationDate(data.latestClosing?.closedAt)} · المراجعة #
                      {data.latestClosing?.revision}
                    </div>
                  </div>
                  <p className="form-hint">
                    لا تعدّل اللقطة السابقة. إعادة الفتح تتطلب سبباً وتحفظ سجل
                    المراجعات.
                  </p>
                  <button
                    className="button"
                    onClick={() => setReopenModal(true)}
                    disabled={!online || busy}
                  >
                    <RotateCcw size={15} />
                    إعادة فتح للمراجعة
                  </button>
                </>
              ) : (
                <form
                  onSubmit={event => {
                    event.preventDefault();
                    if (countedValue === null)
                      setError("أدخل المبلغ المعدود فعلياً.");
                    else setCloseModal(true);
                  }}
                >
                  <OpsField label="المبلغ المعدود فعلياً — ريال *">
                    <input
                      className="ops-amount-input"
                      value={counted}
                      onChange={event => setCounted(event.target.value)}
                      inputMode="decimal"
                      placeholder="0.00"
                      required
                    />
                  </OpsField>
                  <div className="ops-kv">
                    <span>الفرق المتوقع عند الحفظ</span>
                    <strong
                      style={{ color: previewVariance ? "#b45309" : "#047857" }}
                    >
                      {previewVariance === null
                        ? "أدخل العد الفعلي"
                        : formatSar(previewVariance)}
                    </strong>
                  </div>
                  <OpsField label="ملاحظة العد أو سبب الفرق">
                    <textarea
                      value={note}
                      onChange={event => setNote(event.target.value)}
                      rows={3}
                      maxLength={1000}
                    />
                  </OpsField>
                  <div className="ops-actions">
                    <button
                      className="button primary"
                      type="submit"
                      disabled={!online || busy || countedValue === null}
                    >
                      <LockKeyhole size={15} />
                      مراجعة وتقفيل اليوم
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>
          <section className="panel">
            <h3 className="ops-section-title">كل وسيلة… دون خلطها بالنقد</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>الوسيلة</th>
                    <th>مبيعات مسجلة</th>
                    <th>مبيعات بحالة انتظار</th>
                    <th>مشتريات</th>
                    <th>إضافة مخزون — صرف مستقل</th>
                    <th>تحصيل معلق مسجل</th>
                    <th>تحصيل راجعه المدير</th>
                    <th>تحصيل مؤكد من المزود</th>
                    <th>مصروفات وردود وسحوبات</th>
                  </tr>
                </thead>
                <tbody>
                  {data.methods.map(row => (
                    <tr key={row.method}>
                      <td>
                        <strong>{operationMethodLabels[row.method]}</strong>
                      </td>
                      <td>{formatSar(row.salesRecordedHalala)}</td>
                      <td>{formatSar(row.salesUnconfirmedHalala)}</td>
                      <td>{formatSar(row.purchasesHalala)}</td>
                      <td>{formatSar(row.stockAdditionsHalala ?? 0)}</td>
                      <td>{formatSar(row.movementRecordedHalala)}</td>
                      <td>{formatSar(row.movementManualConfirmedHalala)}</td>
                      <td>{formatSar(row.movementProviderConfirmedHalala)}</td>
                      <td>
                        {formatSar(
                          row.expensesHalala +
                            row.refundsHalala +
                            row.withdrawalsHalala
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ops-disclaimer">
              حالة المبيعات المكتملة محلياً ليست تأكيداً بنكياً. المراجعة
              اليدوية والمبالغ المسجلة ليست كشف تسوية من البنك أو شركات التقسيط.
              لا توجد تكاملات مزودين مفعلة في هذه النسخة.
            </p>
          </section>
          <div className="ops-two-col">
            <section className="panel">
              <h3 className="ops-section-title">قيود اليوم الإضافية</h3>
              {!data.entries.length ? (
                <p className="form-hint">
                  لا توجد قيود قبض أو صرف إضافية في هذا اليوم.
                </p>
              ) : (
                <div className="ops-history">
                  {data.entries.map(row => (
                    <div className="ops-payment-row" key={row.id}>
                      <div>
                        <strong>
                          {cashCategoryLabels[row.category]} ·{" "}
                          {operationMethodLabels[row.method]}
                        </strong>
                        <small>
                          {row.reason}
                          {row.movementId
                            ? ` · حركة جهاز #${row.movementId}`
                            : ""}
                        </small>
                        <small>{operationDate(row.createdAt)}</small>
                      </div>
                      <strong>{formatSar(row.amountHalala)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="panel">
              <h3 className="ops-section-title">سجل التقفيلات المحفوظة</h3>
              {!data.closings.length ? (
                <p className="form-hint">لم يقفل هذا اليوم بعد.</p>
              ) : (
                <div className="ops-history">
                  {data.closings.map(row => (
                    <div className="ops-payment-row" key={row.id}>
                      <div>
                        <strong>
                          مراجعة #{row.revision} · {operationDate(row.closedAt)}
                        </strong>
                        <small>
                          متوقع {formatSar(row.expectedHalala)} · معدود{" "}
                          {formatSar(row.countedHalala)}
                        </small>
                        <small>{row.note || "دون ملاحظة"}</small>
                      </div>
                      <strong
                        style={{
                          color: row.varianceHalala ? "#b45309" : "#047857",
                        }}
                      >
                        {formatSar(row.varianceHalala)}
                      </strong>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
          <p className="ops-disclaimer">
            آخر قراءة: {operationDate(data.lastUpdatedAt)} · يعكس التقرير
            الحركات التي وصلت إلى الخادم فقط. العمليات غير المتزامنة على أجهزة
            الموظفين لم تدخل في الرصيد بعد.
          </p>
        </>
      )}
      {entryModal && online && branch && (
        <CashEntryDialog
          branchId={selected}
          branchName={branch.name}
          date={date}
          initialCategory={
            (query.get("category") === "refund"
              ? "refund"
              : "expense") as CashCategory
          }
          initialMovement={query.get("movement") ?? ""}
          onClose={() => setEntryModal(false)}
          onSaved={refresh}
        />
      )}
      {closeModal && online && data && branch && (
        <OpsDialog
          title="راجع تقفيل اليوم"
          description={`${branch.name} · ${date} · تحفظ لقطة مستقلة ولا تُحذف الحركات.`}
          onClose={() => setCloseModal(false)}
          busy={close.isPending}
        >
          <div className="ops-details">
            <div>
              <span>النقد المتوقع الآن</span>
              <strong>
                {data.expectedHalala === null
                  ? "—"
                  : formatSar(data.expectedHalala)}
              </strong>
            </div>
            <div>
              <span>العد الفعلي</span>
              <strong>{formatSar(countedValue)}</strong>
            </div>
            <div>
              <span>الفرق</span>
              <strong>
                {previewVariance === null ? "—" : formatSar(previewVariance)}
              </strong>
            </div>
          </div>
          <p className="ops-panel-note">
            يتحقق الخادم من الحركات مجدداً عند الحفظ. أي حركات تصل لاحقاً تظهر
            للمراجعة ولا تغيّر اللقطة القديمة بصمت.
          </p>
          <div className="ops-actions">
            <button
              className="button primary"
              onClick={() => void saveClose()}
              disabled={close.isPending}
            >
              {close.isPending ? "جارٍ التقفيل…" : "اعتماد العد وتقفيل اليوم"}
            </button>
            <button
              className="button"
              onClick={() => setCloseModal(false)}
              disabled={close.isPending}
            >
              رجوع
            </button>
          </div>
        </OpsDialog>
      )}
      {reopenModal && online && (
        <OpsDialog
          title="إعادة فتح اليوم للمراجعة"
          description="صلاحية مدير مع سبب إلزامي. تبقى جميع لقطات التقفيل السابقة محفوظة."
          onClose={() => setReopenModal(false)}
          busy={reopen.isPending}
        >
          <form onSubmit={saveReopen}>
            <OpsField label="سبب إعادة الفتح *">
              <textarea
                value={reopenReason}
                onChange={event => setReopenReason(event.target.value)}
                required
                maxLength={1000}
                rows={3}
              />
            </OpsField>
            <div className="ops-actions">
              <button
                type="submit"
                className="button primary"
                disabled={!reopenReason.trim() || reopen.isPending}
              >
                اعتماد إعادة الفتح
              </button>
              <button
                type="button"
                className="button"
                onClick={() => setReopenModal(false)}
                disabled={reopen.isPending}
              >
                إلغاء
              </button>
            </div>
          </form>
        </OpsDialog>
      )}
    </div>
  );
}
function Stat({
  label,
  amount,
  foot,
  variance = false,
}: {
  label: string;
  amount: number | null;
  foot: string;
  variance?: boolean;
}) {
  return (
    <article
      className={`ops-stat ${variance && amount !== null ? (amount === 0 ? "positive" : "negative") : ""}`}
    >
      <span>{label}</span>
      <strong>{amount === null ? "غير مسجل" : formatSar(amount)}</strong>
      <small>{foot}</small>
    </article>
  );
}
function KV({ label, amount }: { label: string; amount: number | null }) {
  return (
    <div className="ops-kv">
      <span>{label}</span>
      <strong>{amount === null ? "لم يسجل" : formatSar(amount)}</strong>
    </div>
  );
}
