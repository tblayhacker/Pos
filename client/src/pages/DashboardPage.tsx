import { ACCOUNT_STATUS_KEY, type AccountStatus } from "@/account/api";
import { getExpectedPrincipal } from "@/lib/principal";
import type { BranchView } from "@/lib/types";
import type { ReportData, ReportInput, ReportInsight } from "@shared/reporting";
import { useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Clock3,
  Download,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { useLocation } from "wouter";
import { ReportControls } from "@/reports/ReportControls";
import { ScopedReport } from "@/reports/ScopedReport";
import { acceptsReport, reportScopeKey } from "@/reports/snapshot";
import {
  count,
  dateLabel,
  presetRange,
  rangeLabel,
  tabs,
  type Preset,
  type ReportRange,
  type ReportTab,
} from "@/reports/format";
import "@/reports/reporting.css";

type Props = {
  branches: BranchView[];
  branchId: number;
  online: boolean;
  userRole?: string;
};
type Snapshot = { scope: string; report: ReportData };
export default function DashboardPage(props: Props) {
  // Subscribe to the already verified account query; never initiate a second account request.
  const client = useQueryClient();
  const subscribe = useCallback(
    (notify: () => void) =>
      client.getQueryCache().subscribe(event => {
        const key = event.query.queryKey;
        if (
          key.length === 2 &&
          key[0] === ACCOUNT_STATUS_KEY[0] &&
          key[1] === ACCOUNT_STATUS_KEY[1]
        )
          notify();
      }),
    [client]
  );
  const getAccount = useCallback(
    () => client.getQueryData<AccountStatus>(ACCOUNT_STATUS_KEY),
    [client]
  );
  const account = useSyncExternalStore(subscribe, getAccount, getAccount);
  const user = account?.user;
  const role = user?.accountRole ?? props.userRole;
  if (role === "employee" || props.userRole === "employee")
    return (
      <section className="r-workspace">
        <div className="r-alert" role="alert">
          <ShieldCheck size={20} />
          <div>
            <strong>تقارير الإدارة غير متاحة لحساب الموظف</strong>استخدم شاشات
            التشغيل المصرح بها؛ لا تعرض هذه الصفحة تكاليف أو أرباحاً للموظفين.
          </div>
        </div>
      </section>
    );
  if (
    !user ||
    !["owner", "general_manager", "branch_manager"].includes(role ?? "") ||
    account?.locked ||
    user.accountStatus !== "active"
  )
    return (
      <section className="r-workspace">
        <div className="r-alert" role="status">
          <ShieldCheck size={20} />
          <div>
            <strong>يلزم حساب إدارة موثق لعرض التقرير</strong>أعد التحقق من
            الجلسة والصلاحية قبل تحميل بيانات الفروع.
          </div>
        </div>
      </section>
    );
  return <ReportDashboard key={user.id} {...props} ownerId={user.id} />;
}
function ReportDashboard({
  branches,
  branchId,
  online,
  ownerId,
}: Props & { ownerId: number }) {
  const [, navigate] = useLocation();
  const [range, setRange] = useState<ReportRange>(() => presetRange("today"));
  const [preset, setPreset] = useState<Preset>("today");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<ReportTab>("overview");
  const [focusedInvoice, setFocusedInvoice] = useState<number>();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const acceptedSnapshot = useRef<Snapshot | null>(null);
  const [refreshEpoch, setRefreshEpoch] = useState(0);
  const [busy, setBusy] = useState({ scope: "", active: false });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  useEffect(() => {
    if (preset === "custom") return;
    const updateDay = () => {
      const next = presetRange(preset);
      setRange(current =>
        current.from === next.from && current.to === next.to ? current : next
      );
    };
    const timer = window.setInterval(updateDay, 60_000);
    return () => window.clearInterval(timer);
  }, [preset]);
  const input = useMemo<ReportInput>(
    () => ({
      from: range.from,
      to: range.to,
      ...(branchId ? { branchId } : {}),
      ...(search ? { search } : {}),
    }),
    [range.from, range.to, branchId, search]
  );
  const branchKey = branches
    .map(branch => branch.id)
    .sort((a, b) => a - b)
    .join(",");
  const allowedIds = useMemo(
    () => branches.map(branch => branch.id),
    [branchKey]
  );
  const scope = reportScopeKey(ownerId, input, allowedIds);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setSnapshot(previous => (previous?.scope === scope ? previous : null));
    setExportError("");
    setFocusedInvoice(undefined);
  }, [scope]);
  const report = snapshot?.scope === scope ? snapshot.report : null;
  const loading = busy.scope === scope && busy.active;
  const selectedBranch = branchId
    ? branches.find(branch => branch.id === branchId)
    : undefined;
  const scopeValid = !branchId || Boolean(selectedBranch);
  const onAccepted = useCallback(
    (data: ReportData) => {
      if (
        currentScope.current === scope &&
        getExpectedPrincipal() === ownerId
      ) {
        acceptedSnapshot.current = { scope, report: data };
        setSnapshot({ scope, report: data });
      }
    },
    [scope, ownerId]
  );
  const onRejected = useCallback(() => {
    if (currentScope.current === scope) {
      acceptedSnapshot.current = null;
      setSnapshot(null);
    }
  }, [scope]);
  const onBusy = useCallback(
    (active: boolean) => {
      if (currentScope.current === scope) setBusy({ scope, active });
    },
    [scope]
  );
  const onRange = useCallback((next: ReportRange, nextPreset: Preset) => {
    setRange(next);
    setPreset(nextPreset);
  }, []);
  const onSearch = useCallback((value: string) => setSearch(value), []);
  const onInsight = useCallback(
    (insight: ReportInsight) => {
      const target = insight.target;
      if (target.tab === "movements" && target.movementId) {
        navigate(`/movements?movement=${target.movementId}`);
        return;
      }
      if (target.tab === "cash") {
        setTab("cash");
        return;
      }
      if (target.saleId) {
        setFocusedInvoice(target.saleId);
        setTab("sales");
        return;
      }
      setTab(target.tab === "payments" ? "overview" : target.tab);
      if (target.tab === "payments")
        setTimeout(
          () =>
            document
              .getElementById("r-payment-breakdown")
              ?.scrollIntoView({ block: "center", behavior: "auto" }),
          0
        );
    },
    [navigate]
  );
  const download = async () => {
    if (
      !report ||
      exporting ||
      !acceptsReport(report, input, allowedIds) ||
      getExpectedPrincipal() !== ownerId
    )
      return;
    const exportScope = scope;
    const isCurrent = () =>
      mounted.current &&
      currentScope.current === exportScope &&
      acceptedSnapshot.current?.scope === exportScope &&
      getExpectedPrincipal() === ownerId;
    setExporting(true);
    setExportError("");
    try {
      const { exportReport } = await import("@/reports/exportReport");
      if (isCurrent()) await exportReport(report, { isCurrent });
    } catch (error) {
      if (isCurrent())
        setExportError(
          error instanceof Error
            ? error.message
            : "تعذر تجهيز ملف Excel. أعد المحاولة."
        );
    } finally {
      if (mounted.current) setExporting(false);
    }
  };
  const keyboardTab = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let next: number | undefined;
    if (event.key === "ArrowLeft") next = (index + 1) % tabs.length;
    if (event.key === "ArrowRight")
      next = (index + tabs.length - 1) % tabs.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabs.length - 1;
    if (next !== undefined) {
      event.preventDefault();
      setTab(tabs[next].id);
      document.getElementById(`r-tab-${tabs[next].id}`)?.focus();
    }
  };
  const tabCount = (id: ReportTab) =>
    !report
      ? null
      : id === "sales"
        ? report.sales.length
        : id === "purchases"
          ? report.purchases.length
          : id === "returns"
            ? report.returns.length
            : id === "movements"
              ? report.movements.currentOpenTotal
              : null;
  return (
    <section className="r-workspace" aria-label="تقارير الفروع">
      <header className="r-header">
        <div>
          <span className="r-eyebrow">A.T POS / مركز التقارير</span>
          <h2>يومك واضح، وقرارك أدق.</h2>
          <p>من إجمالي اليوم إلى كل جهاز وفاتورة؛ سجلات فعلية ضمن صلاحياتك.</p>
        </div>
        <div className="r-header-actions">
          <button
            className="r-button"
            disabled={!online || loading || !scopeValid || !branches.length}
            onClick={() => setRefreshEpoch(value => value + 1)}
          >
            <RefreshCw size={16} className={loading ? "r-spin" : undefined} />
            {loading ? "جارٍ التحديث" : "تحديث"}
          </button>
          <button
            className="r-button r-button-primary"
            onClick={() => void download()}
            disabled={!report || exporting}
          >
            <Download size={16} />
            {exporting ? "تجهيز Excel…" : "تصدير Excel"}
          </button>
        </div>
      </header>
      <div className="r-scope-line">
        <span>
          <Building2 size={14} />
          <strong>
            {selectedBranch?.name ??
              (branchId ? "فرع غير متاح" : "جميع الفروع المصرح بها")}
          </strong>
        </span>
        <span>{rangeLabel(range)}</span>
        <span aria-live="polite">
          <Clock3 size={13} />
          {report
            ? `آخر تحديث: ${dateLabel(report.lastUpdatedAt, true)}${online ? "" : " · لقطة سابقة"}`
            : "لم تُحمّل لقطة لهذا النطاق بعد"}
        </span>
      </div>
      <ReportControls
        range={range}
        preset={preset}
        search={search}
        onRange={onRange}
        onSearch={onSearch}
      />
      {exportError && (
        <p className="r-export-error" role="alert">
          {exportError}
        </p>
      )}
      <div className="r-tabs" role="tablist" aria-label="أقسام التقرير">
        {tabs.map((item, index) => {
          const n = tabCount(item.id);
          return (
            <button
              key={item.id}
              id={`r-tab-${item.id}`}
              role="tab"
              aria-selected={tab === item.id}
              aria-controls={`r-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              className={tab === item.id ? "is-active" : ""}
              onClick={() => setTab(item.id)}
              onKeyDown={event => keyboardTab(event, index)}
            >
              {item.label}
              {n !== null && <span className="r-tab-count">{count(n)}</span>}
            </button>
          );
        })}
      </div>
      {!scopeValid ? (
        <div className="r-alert" role="alert">
          <ShieldCheck size={19} />
          <div>
            <strong>الفرع المحدد ليس ضمن الفروع المتاحة</strong>اختر فرعاً
            مصرحاً به من رأس التطبيق؛ لم يُطلب تقرير بنطاق آخر بدلاً منه.
          </div>
        </div>
      ) : !branches.length ? (
        <div className="r-alert">
          <Building2 size={19} />
          <div>
            <strong>لا توجد فروع متاحة للتقرير</strong>أضف الفروع الحقيقية أو
            راجع صلاحية حسابك. لا نستخدم فروعاً أو أرقاماً افتراضية.
          </div>
        </div>
      ) : (
        <ScopedReport
          key={scope}
          input={input}
          ownerId={ownerId}
          online={online}
          allowedBranchIds={allowedIds}
          tab={tab}
          focusedInvoice={focusedInvoice}
          refreshEpoch={refreshEpoch}
          onAccepted={onAccepted}
          onRejected={onRejected}
          onBusy={onBusy}
          onInsight={onInsight}
        />
      )}
      <footer className="r-data-foot">
        <span>
          <ShieldCheck size={13} />
          الربح إجمالي تشغيلي · ليس صافي ربح أو ربحاً ضريبياً
        </span>
        <span>
          <i className="r-rights-mark" aria-hidden="true">
            M
          </i>
          <b dir="ltr">ENG.AMOOODI</b>حقوق التطوير محفوظة
        </span>
      </footer>
    </section>
  );
}
