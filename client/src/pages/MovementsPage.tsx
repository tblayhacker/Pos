import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  ArrowUpLeft,
  Clock3,
  PackageCheck,
  Plus,
  Search,
} from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { formatSar } from "@/lib/money";
import type { BranchView } from "@/lib/types";
import type {
  MovementKind,
  MovementStatus,
} from "../../../server/operations/contracts";
import { CreateMovement } from "@/operations/CreateMovement";
import {
  MovementAction,
  type MovementActionValue,
} from "@/operations/MovementAction";
import {
  OpsConnection,
  OpsDialog,
  OpsRefresh,
  operationDate,
  operationKindLabels,
  operationMethodLabels,
  operationStatusLabels,
} from "@/operations/ui";
import "@/operations/operations.css";

export default function MovementsPage({
  branches,
  branchId,
  online,
}: {
  branches: BranchView[];
  branchId: number;
  online: boolean;
}) {
  const [, navigate] = useLocation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<MovementStatus | "all">("open");
  const [kind, setKind] = useState<MovementKind | "all">("all");
  const [page, setPage] = useState(0);
  const [create, setCreate] = useState(false);
  const [focus, setFocus] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("movement");
    return raw && /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
  });
  const [action, setAction] = useState<MovementActionValue | null>(null);
  const api = trpc.useUtils();
  const list = trpc.movements.list.useQuery(
    {
      ...(branchId ? { branchId } : {}),
      ...(status !== "all" ? { status } : {}),
      ...(kind !== "all" ? { kind } : {}),
      search: search.trim(),
      limit: 25,
      offset: page * 25,
    },
    { enabled: online, retry: false, refetchInterval: online ? 20_000 : false }
  );
  const detail = trpc.movements.detail.useQuery(
    { movementId: focus ?? 1 },
    { enabled: online && focus !== null, retry: false }
  );
  const rows = list.data?.items ?? [];
  const focused = detail.data;
  useEffect(() => {
    setPage(0);
  }, [branchId, kind, status, search]);
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("branchpos-draft", { detail: create || action !== null })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("branchpos-draft", { detail: false })
      );
    };
  }, [create, action]);
  const saved = async () => {
    await Promise.all([
      list.refetch(),
      ...(focus ? [detail.refetch()] : []),
      api.inventory.list.invalidate(),
      api.inventory.search.invalidate(),
      api.reports.report.invalidate(),
      api.cashDesk.preview.invalidate(),
    ]);
  };
  const moveLabel = (value: string) => operationKindLabels[value] ?? value;
  const begin = (mode: MovementActionValue["mode"]) => {
    if (focused) setAction({ mode, item: focused });
  };
  const hasSourceAccess =
    focused && branches.some(branch => branch.id === focused.branchId);
  const canReceive =
    focused?.kind === "transfer" &&
    branches.some(branch => branch.id === focused.destinationBranchId);
  const queryFailed = Boolean(list.error);
  return (
    <div className="ops-page">
      <header className="ops-heading">
        <div>
          <h2>كل جهاز… وجهته وحالته واضحة</h2>
          <p>
            تحويلات الفروع والعهد والصيانة والبيع المعلق، دون خلط خروج الجهاز
            بالمبيعات المكتملة.
          </p>
        </div>
        <div className="ops-heading-actions">
          <OpsRefresh
            onClick={() => void list.refetch()}
            busy={list.isFetching}
            disabled={!online}
          />
          <button
            className="button primary"
            onClick={() => setCreate(true)}
            disabled={!online || !branches.length}
          >
            <Plus size={17} />
            تسجيل خروج جهاز
          </button>
        </div>
      </header>
      <OpsConnection online={online} />
      <div className="notice">
        <ArrowLeftRight size={18} />
        <div>
          <strong>أجهزة تحت المتابعة الآن</strong>هذه القائمة تعرض الحالة
          الحالية، لا حركة يوم محدد. تقرير الفترات وتفاصيل المبيعات في{" "}
          <button className="text-button" onClick={() => navigate("/")}>
            لوحة التقارير
          </button>
          .
        </div>
      </div>
      <div className="ops-search">
        <label
          style={{ flex: 1, display: "flex", alignItems: "center", gap: 8 }}
        >
          <Search size={17} />
          <input
            aria-label="بحث عن جهاز أو جهة مستلمة"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="IMEI أو اسم الجهاز أو الجهة المستلمة"
          />
        </label>
        <select
          aria-label="حالة الحركة"
          value={status}
          onChange={event => setStatus(event.target.value as typeof status)}
        >
          <option value="all">جميع الحالات</option>
          {["open", "received", "returned", "sold", "cancelled"].map(value => (
            <option key={value} value={value}>
              {operationStatusLabels[value]}
            </option>
          ))}
        </select>
        <select
          aria-label="نوع الحركة"
          value={kind}
          onChange={event => setKind(event.target.value as typeof kind)}
        >
          <option value="all">جميع الأنواع</option>
          {Object.entries(operationKindLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {queryFailed ? (
        <div className="error-inline" role="alert">
          {list.error?.message} — لم تُعتبر البيانات الفاشلة حركةً صفرية.
        </div>
      ) : list.isPending ? (
        <section className="ops-empty" role="status">
          جارٍ تحميل الحركات المصرح بها…
        </section>
      ) : !rows.length ? (
        <section className="ops-empty">
          <PackageCheck size={30} style={{ margin: "0 auto 12px" }} />
          <strong>لا توجد حركات مطابقة</strong>ستظهر هنا الأجهزة التي تسجل
          خروجها فعلياً. لم نُضف أي أجهزة أو حركات افتراضية.
        </section>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الجهاز وIMEI</th>
                <th>الفرع والجهة</th>
                <th>نوع الحركة</th>
                <th>الخروج والمتابعة</th>
                <th>قيمة البيع / المتبقي</th>
                <th>الحالة</th>
                <th>التفاصيل</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(item => (
                <tr
                  key={item.id}
                  className={focus === item.id ? "ops-highlight" : undefined}
                >
                  <td>
                    <b className="ops-row-title">
                      {item.company} {item.model}
                    </b>
                    <span className="ops-row-sub">
                      {item.capacity} · {item.color}
                    </span>
                    <span className="imei" dir="ltr">
                      {item.imei}
                    </span>
                  </td>
                  <td>
                    {item.branchName}
                    <span className="ops-row-sub">
                      إلى:{" "}
                      {item.kind === "transfer"
                        ? item.destinationBranchName
                        : item.recipientName}
                    </span>
                    <span className="ops-row-sub">
                      المستلم: {item.recipientName}
                    </span>
                  </td>
                  <td>
                    <span
                      className={`tag ${item.kind === "pending_sale" ? "warn" : "info"}`}
                    >
                      {moveLabel(item.kind)}
                    </span>
                  </td>
                  <td>
                    {operationDate(item.dispatchedAt)}
                    {item.dueAt && (
                      <span
                        className="ops-row-sub"
                        style={{
                          color:
                            item.status === "open" &&
                            new Date(item.dueAt).getTime() < Date.now()
                              ? "#b45309"
                              : undefined,
                        }}
                      >
                        متابعة: {operationDate(item.dueAt)}
                      </span>
                    )}
                  </td>
                  <td>
                    {item.expectedAmountHalala !== null ? (
                      <>
                        <strong>{formatSar(item.expectedAmountHalala)}</strong>
                        <span className="ops-row-sub">
                          متبقٍ: {formatSar(item.remainingHalala)}
                        </span>
                      </>
                    ) : (
                      "لا توجد مبيعات"
                    )}
                  </td>
                  <td>
                    <span
                      className={`tag ${item.status === "open" ? "warn" : "good"}`}
                    >
                      {operationStatusLabels[item.status]}
                    </span>
                  </td>
                  <td>
                    <button
                      className="button small"
                      onClick={() => setFocus(item.id)}
                    >
                      عرض <ArrowUpLeft size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && (
        <div className="ops-pager">
          <span>
            {list.data.total.toLocaleString("ar-SA")} حركة مطابقة · آخر قراءة{" "}
            {operationDate(list.data.lastUpdatedAt)}
          </span>
          <div className="ops-actions">
            <button
              className="button small"
              disabled={page === 0 || !online}
              onClick={() => setPage(value => value - 1)}
            >
              السابق
            </button>
            <span>{page + 1}</span>
            <button
              className="button small"
              disabled={(page + 1) * 25 >= list.data.total || !online}
              onClick={() => setPage(value => value + 1)}
            >
              التالي
            </button>
          </div>
        </div>
      )}
      {focus && !action && online && (
        <OpsDialog
          title={
            focused
              ? `الحركة #${focused.id} · ${moveLabel(focused.kind)}`
              : "تفاصيل الحركة"
          }
          description="كل تحصيل واعتماد مرتبط بالجهاز، والجهة، والموظف، والتوقيت."
          onClose={() => setFocus(null)}
        >
          {detail.isFetching && !focused ? (
            <p>جارٍ تحميل التفاصيل…</p>
          ) : detail.error ? (
            <div className="error-inline">{detail.error.message}</div>
          ) : (
            focused && (
              <>
                <dl className="ops-details">
                  <div>
                    <dt>الجهاز</dt>
                    <dd>
                      {focused.company} {focused.model}
                    </dd>
                  </div>
                  <div>
                    <dt>IMEI</dt>
                    <dd className="imei" dir="ltr">
                      {focused.imei}
                    </dd>
                  </div>
                  <div>
                    <dt>الحالة</dt>
                    <dd>{operationStatusLabels[focused.status]}</dd>
                  </div>
                  <div>
                    <dt>الجهة / المستلم</dt>
                    <dd>{focused.recipientName}</dd>
                  </div>
                  <div>
                    <dt>موظف التسجيل</dt>
                    <dd>{focused.employeeName || "—"}</dd>
                  </div>
                  <div>
                    <dt>الفرع المستلم</dt>
                    <dd>{focused.destinationBranchName || "—"}</dd>
                  </div>
                  <div>
                    <dt>قيمة البيع المعلق</dt>
                    <dd>
                      {focused.expectedAmountHalala === null
                        ? "—"
                        : formatSar(focused.expectedAmountHalala)}
                    </dd>
                  </div>
                  <div>
                    <dt>تحصيلات مسجلة</dt>
                    <dd>{formatSar(focused.collectedHalala)}</dd>
                  </div>
                  <div>
                    <dt>تمت مراجعتها</dt>
                    <dd>{formatSar(focused.confirmedHalala)}</dd>
                  </div>
                  <div>
                    <dt>المتبقي للتحصيل</dt>
                    <dd>
                      {focused.remainingHalala === null
                        ? "—"
                        : formatSar(focused.remainingHalala)}
                    </dd>
                  </div>
                  <div>
                    <dt>مبالغ رُدت فعلياً</dt>
                    <dd>{formatSar(focused.refundedHalala)}</dd>
                  </div>
                  <div>
                    <dt>تاريخ الخروج</dt>
                    <dd>{operationDate(focused.dispatchedAt)}</dd>
                  </div>
                </dl>
                <div className="ops-panel-note">
                  سبب الخروج: {focused.reason}
                </div>
                {focused.kind === "pending_sale" && (
                  <section>
                    <h3 className="ops-section-title">التحصيلات وتأكيداتها</h3>
                    {!focused.payments.length ? (
                      <p className="form-hint">لم يسجل تحصيل بعد.</p>
                    ) : (
                      focused.payments.map(payment => (
                        <div className="ops-payment-row" key={payment.id}>
                          <div>
                            <strong>
                              {formatSar(payment.amountHalala)} ·{" "}
                              {operationMethodLabels[payment.method]}
                            </strong>
                            <small>
                              {operationDate(payment.paidAt)} ·{" "}
                              {payment.reference || "دون مرجع"}
                            </small>
                            <span
                              className={`tag ${payment.status === "recorded" ? "warn" : "good"}`}
                            >
                              {operationStatusLabels[payment.status]}
                            </span>
                          </div>
                          {focused.status === "open" &&
                            payment.status === "recorded" &&
                            hasSourceAccess && (
                              <button
                                className="button small"
                                onClick={() =>
                                  setAction({
                                    mode: "confirm",
                                    item: focused,
                                    payment,
                                  })
                                }
                              >
                                مراجعة وتأكيد يدوي
                              </button>
                            )}
                        </div>
                      ))
                    )}
                  </section>
                )}
                {focused.status === "open" && (
                  <div className="ops-actions">
                    {canReceive && (
                      <button
                        className="button primary"
                        onClick={() => begin("receive")}
                      >
                        تأكيد استلام الفرع
                      </button>
                    )}
                    {hasSourceAccess && focused.kind === "pending_sale" && (
                      <>
                        <button
                          className="button primary"
                          onClick={() => begin("payment")}
                          disabled={(focused.remainingHalala ?? 0) <= 0}
                        >
                          تسجيل تحصيل
                        </button>
                        <button
                          className="button"
                          onClick={() => begin("finalize")}
                          disabled={
                            focused.remainingHalala !== 0 ||
                            focused.confirmedHalala <
                              (focused.expectedAmountHalala ?? 0)
                          }
                        >
                          اعتماد البيع المكتمل
                        </button>
                        {focused.collectedHalala > focused.refundedHalala && (
                          <button
                            className="button"
                            onClick={() =>
                              navigate(
                                `/cash-desk?category=refund&movement=${focused.id}&branch=${focused.branchId}`
                              )
                            }
                          >
                            تسجيل رد مبلغ
                          </button>
                        )}
                      </>
                    )}
                    {hasSourceAccess && (
                      <button
                        className="button"
                        onClick={() => begin("return")}
                      >
                        عاد الجهاز فعلياً
                      </button>
                    )}
                  </div>
                )}
                {focused.saleId && (
                  <div className="notice">
                    <PackageCheck size={17} />
                    <div>
                      تم إتمام البيع برقم فاتورة #{focused.saleId}. التحصيلات
                      محفوظة دون قبضها مرة ثانية.
                    </div>
                  </div>
                )}
                <p className="ops-disclaimer">
                  <Clock3
                    size={13}
                    style={{ display: "inline", marginLeft: 4 }}
                  />
                  المراجعة اليدوية لا تعني تأكيداً من شركة تقسيط أو بنك.
                  الانتقال بين الحالات يتطلب اتصالاً وصلاحية مدير.
                </p>
              </>
            )
          )}
        </OpsDialog>
      )}
      {create && online && (
        <CreateMovement
          branches={branches}
          branchId={branchId}
          online={online}
          onClose={() => setCreate(false)}
          onSaved={saved}
        />
      )}
      {action && online && (
        <MovementAction
          key={`${action.mode}:${action.item.id}:${action.payment?.id ?? 0}`}
          action={action}
          onClose={() => setAction(null)}
          onSaved={saved}
        />
      )}
    </div>
  );
}
