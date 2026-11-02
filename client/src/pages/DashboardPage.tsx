import { trpc } from "@/lib/trpc";
import { formatSar } from "@/lib/money";
import { Activity, ArrowDownLeft, ArrowUpLeft, Boxes, CalendarDays, CircleDollarSign, Clock3, Package, RefreshCw, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import type { BranchView } from "@/lib/types";

type Summary = {
  branchId: number; availableDevices: number; inventoryCostHalala: number;
  salesTotalHalala: number; netSalesHalala: number; returnTotalHalala: number;
  paymentSummary: Array<{ method: string; completedHalala: number; pendingHalala: number }>;
  dailyTotals: Array<{ date: string; totalHalala: number }>; lastUpdatedAt: string;
  recentSales: Array<{ id: number; branchId: number; transactionId: string; totalHalala: number; soldAt: Date | string; status: string }>;
};
const labels: Record<string, string> = { cash: "نقد", card: "فيزا", mada_model: "مدى / نقاط بيع", bank_transfer: "تحويل بنكي", tabby_model: "تابي", tamara_model: "تمارا", emkan_model: "إمكان", other: "أخرى" };
const statusLabels: Record<string, string> = { completed: "مسجلة", returned: "مرتجعة", pending_sync: "بانتظار المزامنة", sync_conflict: "قيد المراجعة" };
const dateFormatter = new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" });
export default function DashboardPage({ branches, branchId, online }: { branches: BranchView[]; branchId: number; online: boolean }) {
  const api = trpc.useUtils();
  const [, navigate] = useLocation();
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [days, setDays] = useState(7);
  const [epoch, setEpoch] = useState(0);
  const branchKey = branches.map(branch => branch.id).sort((a, b) => a - b).join(",");
  useEffect(() => {
    let cancelled = false;
    if (!online || !branchKey) { setLoading(false); return; }
    const load = async () => {
      setLoading(true);
      const endDate = new Date();
      const startDate = new Date(endDate); startDate.setUTCDate(endDate.getUTCDate() - days + 1);
      try {
        const rows = await Promise.all(branchKey.split(",").map(id => api.dashboard.summary.fetch({ branchId: Number(id), start: startDate, end: endDate })));
        if (!cancelled) { setSummaries(rows as Summary[]); setError(false); }
      } catch { if (!cancelled) setError(true); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 20_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [api, online, branchKey, days, epoch]);
  const visible = useMemo(() => summaries.filter(row => !branchId || row.branchId === branchId), [branchId, summaries]);
  const total = (field: "availableDevices" | "inventoryCostHalala" | "salesTotalHalala" | "netSalesHalala" | "returnTotalHalala") => visible.reduce((sum, row) => sum + row[field], 0);
  const recent = visible.flatMap(row => row.recentSales).sort((a, b) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime()).slice(0, 8);
  const payments = useMemo(() => {
    const map = new Map<string, { method: string; completed: number; pending: number }>();
    visible.forEach(row => row.paymentSummary.forEach(line => { const entry = map.get(line.method) ?? { method: line.method, completed: 0, pending: 0 }; entry.completed += line.completedHalala; entry.pending += line.pendingHalala; map.set(line.method, entry); }));
    return [...map.values()].sort((a, b) => b.completed + b.pending - a.completed - a.pending);
  }, [visible]);
  const chart = useMemo(() => {
    const map = new Map<string, number>();
    visible.forEach(row => row.dailyTotals.forEach(day => map.set(day.date, (map.get(day.date) ?? 0) + day.totalHalala)));
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [visible]);
  const maxChart = Math.max(1, ...chart.map(([, value]) => Math.abs(value)));
  const paymentsTotal = payments.reduce((sum, row) => sum + row.completed + row.pending, 0);
  const lastUpdate = visible.map(row => row.lastUpdatedAt).sort()[0];
  const hasData = visible.length > 0;
  return <div>
    <div className="dashboard-intro"><div><h2>الصورة الكاملة لفروعك</h2><p>مبيعاتك ومخزونك في مكان واحد. الأرقام من العمليات المسجلة، لا من بيانات افتراضية.</p></div><div className="dashboard-date"><CalendarDays size={16} /><span>{new Intl.DateTimeFormat("ar-SA", { dateStyle: "long", timeZone: "Asia/Riyadh" }).format(new Date())}</span></div></div>
    {!online && <div className="notice warning" style={{ marginBottom: 20 }}><ShieldAlert size={18} /><div><strong>آخر مؤشرات تم تحميلها في هذه الجلسة</strong>لا تتحدث اللوحة المركزية دون الإنترنت؛ العمليات المحلية لم تصل إلى المدير بعد.</div></div>}
    {error && <div className="error-inline">تعذر تحديث المؤشرات؛ الأرقام الظاهرة قديمة إن وجدت. <button className="text-button" onClick={() => setEpoch(value => value + 1)}>إعادة المحاولة</button></div>}
    <div className="metric-grid"><Metric icon={<CircleDollarSign size={20} />} label="المبيعات المسجلة" value={hasData ? formatSar(total("salesTotalHalala")) : "—"} foot={`خلال ${days} أيام · يشمل رصيد الاستبدال`} /><Metric icon={<Activity size={20} />} label="الصافي بعد المرتجعات" value={hasData ? formatSar(total("netSalesHalala")) : "—"} foot="صافي تشغيلي؛ ليس صافي الأرباح" /><Metric icon={<Package size={20} />} label="أجهزة متاحة للبيع" value={hasData ? total("availableDevices").toLocaleString("ar-SA") : "—"} foot={branchId ? "في الفرع المحدد" : "مجموع الفروع المسموح بها"} /><Metric icon={<Boxes size={20} />} label="قيمة المخزون بالتكلفة" value={hasData ? formatSar(total("inventoryCostHalala")) : "—"} foot="تكلفة شراء الأجهزة المتاحة" /></div>
    <div className="dashboard-grid"><section className="panel"><div className="panel-heading"><div><h3>حركة المبيعات</h3><p>صافي الفواتير المسجلة بعد المرتجعات في الفترة</p></div><select className="dashboard-period" aria-label="فترة التقرير" value={days} onChange={event => setDays(Number(event.target.value))}><option value={7}>آخر ٧ أيام</option><option value={14}>آخر ١٤ يوماً</option><option value={30}>آخر ٣٠ يوماً</option></select></div>
      {chart.length ? <div className="chart-area" style={{ overflowX: "auto" }} aria-label="المبيعات اليومية"><div className="dashboard-chart-columns">{chart.map(([date, value], index) => <div className="chart-column" key={date} title={`${date}: ${formatSar(value)}`}><div className="chart-bars"><div className="chart-bar" style={{ height: `${value ? Math.max(3, Math.abs(value) / maxChart * 100) : 0}%`, background: value < 0 ? "#d97706" : undefined }} /></div><span className="chart-label">{days <= 14 || index % 5 === 0 ? new Intl.DateTimeFormat("ar-SA", { day: "numeric", month: "numeric", calendar: "gregory" }).format(new Date(`${date}T12:00:00Z`)) : "·"}</span></div>)}</div></div> : <div className="empty-state"><div><div className="empty-state-icon"><Activity size={25} /></div><strong>هنا تبدأ قصة المبيعات</strong><p>ستظهر حركة الفروع بعد إضافة الفروع وتسجيل أول عملية.</p><button className="button" style={{ marginTop: 14 }} onClick={() => navigate("/pos")}>انتقل إلى نقطة البيع <ArrowUpLeft size={15} /></button></div></div>}
      <div className="dashboard-update"><Clock3 size={13} /><span>{loading ? "جارٍ تحديث المؤشرات…" : lastUpdate ? `آخر تحديث: ${dateFormatter.format(new Date(lastUpdate))}` : "لا توجد مؤشرات محملة بعد"}</span><button className="icon-quiet" disabled={!online || loading} onClick={() => setEpoch(value => value + 1)} aria-label="تحديث مؤشرات الفروع"><RefreshCw size={14} /></button></div>
    </section><section className="panel"><div className="panel-heading"><div><h3>المخزون حسب الفرع</h3><p>الأجهزة المتاحة وتكلفة شرائها</p></div><span className="tag neutral">{branches.length} / ٣ فروع</span></div>{!branches.length ? <div className="empty-state"><div><div className="empty-state-icon"><Boxes size={24} /></div><strong>جهّز فروعك أولاً</strong><p>أضف أسماء الفروع الحقيقية من قسم الفروع.</p><button className="button primary" style={{ marginTop: 15 }} onClick={() => navigate("/branches")}>إضافة فرع <ArrowUpLeft size={15} /></button></div></div> : <div className="branch-list">{branches.map(branch => { const row = summaries.find(item => item.branchId === branch.id); return <div className="branch-row" key={branch.id}><div className="branch-info"><div className="branch-badge">{branch.code.slice(0, 3)}</div><div><strong>{branch.name}</strong><span>{row ? `${row.availableDevices.toLocaleString("ar-SA")} جهاز متاح` : "لم تصل المؤشرات"}</span></div></div><div className="branch-total">{row ? formatSar(row.inventoryCostHalala) : "—"}</div></div>; })}</div>}<div className="notice" style={{ marginTop: 20 }}><ArrowDownLeft size={17} /><div><strong>المرتجعات في الفترة</strong>{hasData ? formatSar(total("returnTotalHalala")) : "—"} · تُحتسب بتاريخ تسجيل الإرجاع.</div></div></section></div>
    <div className="dashboard-grid" style={{ marginTop: 20 }}><section className="panel"><div className="panel-heading"><div><h3>آخر الفواتير</h3><p>المبلغ المعروض هو المستحق بعد خصم رصيد الاستبدال، وليس تسوية دفع</p></div><span className="tag neutral">{recent.length} فاتورة</span></div>{!recent.length ? <div className="empty-state"><div><div className="empty-state-icon"><CircleDollarSign size={24} /></div><strong>لا توجد فواتير مسجلة</strong><p>اعتمد أول عملية بيع لتظهر هنا مع رقمها والفرع والتاريخ.</p></div></div> : <div className="table-wrap"><table className="data-table"><thead><tr><th>الفاتورة</th><th>الفرع</th><th>التاريخ</th><th>الإجمالي</th><th>الحالة</th></tr></thead><tbody>{recent.map(sale => <tr key={sale.id}><td>#{sale.id}</td><td>{branches.find(branch => branch.id === sale.branchId)?.name}</td><td>{dateFormatter.format(new Date(sale.soldAt))}</td><td>{formatSar(sale.totalHalala)}</td><td><span className={`tag ${sale.status === "completed" ? "good" : "warn"}`}>{statusLabels[sale.status] ?? "قيد المراجعة"}</span></td></tr>)}</tbody></table></div>}</section><section className="panel"><div className="panel-heading"><div><h3>توزيع وسائل الدفع</h3><p>المبالغ المدفوعة فقط، دون رصيد الاستبدال</p></div></div>{!payments.length ? <div className="empty-state"><div><div className="empty-state-icon"><CircleDollarSign size={24} /></div><strong>توزيع الدفع سيظهر هنا</strong><p>نقد، مدى، فيزا، تحويل، تابي، تمارا وإمكان.</p></div></div> : <div className="payment-breakdown">{payments.map(row => <div className="payment-breakdown-row" key={row.method}><div><span>{labels[row.method] ?? "أخرى"}</span><strong>{formatSar(row.completed + row.pending)}</strong></div><div className="payment-breakdown-bar"><span style={{ width: `${paymentsTotal ? (row.completed + row.pending) / paymentsTotal * 100 : 0}%` }} /></div><small>مسجل: {formatSar(row.completed)} · بانتظار التحقق: {formatSar(row.pending)}</small></div>)}</div>}<p className="form-hint" style={{ marginTop: 20 }}>تكاملات الدفع الخارجي غير مفعّلة؛ هذا ليس كشف تسوية صادراً من مزودي الدفع.</p></section></div>
  </div>;
}
function Metric({ icon, label, value, foot }: { icon: React.ReactNode; label: string; value: string; foot: string }) { return <article className="metric-card"><div className="metric-head"><span>{label}</span><span className="metric-icon">{icon}</span></div><div className="metric-value">{value}</div><div className="metric-foot">{foot}</div></article>; }
