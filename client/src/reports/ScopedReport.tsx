import type { ReportData, ReportInput, ReportInsight } from "@shared/reporting";
import { trpc } from "@/lib/trpc";
import { getExpectedPrincipal } from "@/lib/principal";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, WifiOff } from "lucide-react";
import { CashReport } from "./CashReport";
import { MovementsReport } from "./MovementsReport";
import { Overview } from "./Overview";
import { ReportMetrics } from "./ReportMetrics";
import { Sales } from "./Sales";
import { Purchases, Returns } from "./Transactions";
import { ReportLoading } from "./primitives";
import type { ReportTab } from "./format";
import { acceptsReport } from "./snapshot";

type Props = {
  input: ReportInput;
  ownerId: number;
  online: boolean;
  allowedBranchIds: number[];
  tab: ReportTab;
  focusedInvoice?: number;
  refreshEpoch: number;
  onAccepted: (report: ReportData) => void;
  onRejected: () => void;
  onBusy: (busy: boolean) => void;
  onInsight: (insight: ReportInsight) => void;
};
/** This component is keyed by owner + exact scope/filter in DashboardPage. */
export function ScopedReport({
  input,
  ownerId,
  online,
  allowedBranchIds,
  tab,
  focusedInvoice,
  refreshEpoch,
  onAccepted,
  onRejected,
  onBusy,
  onInsight,
}: Props) {
  const api = trpc.useUtils();
  const [ready, setReady] = useState(false);
  const [lastSuccess, setLastSuccess] = useState<ReportData | null>(null);
  const mountedAt = useRef(Date.now());
  const refresh = useRef(refreshEpoch);
  const query = trpc.reports.report.useQuery(input, {
    enabled: ready && online && getExpectedPrincipal() === ownerId,
    refetchInterval: online ? 20_000 : false,
    refetchIntervalInBackground: false,
    refetchOnReconnect: online,
    refetchOnWindowFocus: online,
    refetchOnMount: "always",
    placeholderData: undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  // Never join an in-flight report started by a previous mounted owner/view.
  useEffect(() => {
    if (ready) return;
    let active = true;
    void api.reports.report.cancel(input).then(() => {
      if (active && getExpectedPrincipal() === ownerId) setReady(true);
    });
    return () => {
      active = false;
    };
    // Input identity is guaranteed by this component's scope key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, ownerId, online, ready]);
  const valid =
    query.data && acceptsReport(query.data, input, allowedBranchIds);
  const accessDenied = ["FORBIDDEN", "UNAUTHORIZED"].includes(
    query.error?.data?.code ?? ""
  );
  useEffect(() => {
    if (accessDenied) {
      setLastSuccess(null);
      onRejected();
    }
  }, [accessDenied, onRejected]);
  useEffect(() => {
    if (
      ready &&
      query.isSuccess &&
      query.isFetchedAfterMount &&
      query.dataUpdatedAt >= mountedAt.current &&
      valid &&
      query.data &&
      getExpectedPrincipal() === ownerId
    ) {
      setLastSuccess(query.data);
      onAccepted(query.data);
    }
  }, [
    ready,
    query.data,
    query.dataUpdatedAt,
    query.isSuccess,
    query.isFetchedAfterMount,
    valid,
    ownerId,
    onAccepted,
  ]);
  useEffect(() => {
    onBusy(query.isFetching);
  }, [query.isFetching, onBusy]);
  useEffect(() => {
    if (refresh.current !== refreshEpoch) {
      refresh.current = refreshEpoch;
      if (ready && online && getExpectedPrincipal() === ownerId)
        void query.refetch();
    }
  }, [refreshEpoch, ready, online, ownerId, query.refetch]);
  const error =
    query.error || (query.isSuccess && query.isFetchedAfterMount && !valid);
  if (accessDenied)
    return (
      <div className="r-alert r-alert-error" role="alert">
        <AlertTriangle size={20} />
        <div>
          <strong>تعذر تأكيد صلاحية عرض التقرير</strong>حُجبت اللقطة السابقة
          والتصدير. أعد التحقق من حسابك وصلاحيات الفروع.
        </div>
      </div>
    );
  if (!lastSuccess) {
    if (!online)
      return (
        <div className="r-alert">
          <WifiOff size={20} />
          <div>
            <strong>لا توجد لقطة لهذه الفترة في الجلسة الحالية</strong>اتصل
            بالإنترنت لتحميل هذا النطاق. لا نعرض تقرير يوم أو فرع سابق مكانه.
          </div>
        </div>
      );
    if (error)
      return (
        <div className="r-alert r-alert-error" role="alert">
          <AlertTriangle size={21} />
          <div>
            <strong>تعذر تحميل تقرير هذه الفترة</strong>
            {query.error?.message ||
              "لم تتطابق بيانات الاستجابة مع الفرع أو الفترة المطلوبة؛ لم نعرضها."}
          </div>
          <button onClick={() => void query.refetch()}>إعادة المحاولة</button>
        </div>
      );
    return <ReportLoading />;
  }
  return (
    <>
      {(!online || error) && (
        <div
          className={`r-alert ${error ? "r-alert-error" : ""}`}
          role="status"
        >
          {online ? <AlertTriangle size={20} /> : <WifiOff size={20} />}
          <div>
            <strong>
              {online
                ? "تعذر التحديث؛ هذه آخر لقطة ناجحة"
                : "دون اتصال — لقطة سابقة وليست بيانات آنية"}
            </strong>
            تخص الفرع والفترة والبحث الظاهرين فقط. العمليات المحلية غير المزامنة
            لا تظهر في التقرير.
          </div>
          {online && (
            <button onClick={() => void query.refetch()}>إعادة المحاولة</button>
          )}
        </div>
      )}
      <ReportMetrics report={lastSuccess} />
      {(lastSuccess.summary.pendingSyncSalesCount > 0 ||
        lastSuccess.summary.pendingSyncPurchasesCount > 0) && (
        <p className="r-section-note">
          توجد سجلات على الخادم بحالة انتظار المزامنة؛ التسجيل لا يعني التسوية.
          التقرير لا يشمل عمليات لم تصل إلى الخادم.
        </p>
      )}
      <div
        id={`r-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`r-tab-${tab}`}
      >
        {tab === "overview" && (
          <Overview report={lastSuccess} onInsight={onInsight} />
        )}
        {tab === "sales" && (
          <Sales report={lastSuccess} focusedInvoice={focusedInvoice} />
        )}
        {tab === "purchases" && <Purchases report={lastSuccess} />}
        {tab === "movements" && <MovementsReport report={lastSuccess} />}
        {tab === "returns" && <Returns report={lastSuccess} />}
        {tab === "cash" && <CashReport report={lastSuccess} />}
      </div>
      <details className="r-chart-accessible" style={{ marginTop: 18 }}>
        <summary>مصدر التقرير وحدود القراءة</summary>
        <div className="r-stack" style={{ gap: 6, marginTop: 8 }}>
          {lastSuccess.meta.warnings.map(warning => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      </details>
    </>
  );
}
