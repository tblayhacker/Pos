import { startLogin } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import { Activity, Archive, ArrowLeftRight, ArrowUpLeft, Boxes, Building2, ChevronDown, CircleDollarSign, LayoutDashboard, LogOut, Menu, Plus, Search, Settings2, ShieldCheck, ShoppingBag, Smartphone, Users, Wifi, WifiOff, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import type { BranchView } from "@/lib/types";
import { getQueueCount, readQueue, removeQueued, markConflicted, getConflictCount } from "@/lib/offlineQueue";
import GlobalSearch from "@/components/GlobalSearch";
import DashboardPage from "@/pages/DashboardPage";
import InventoryPage from "@/pages/InventoryPage";
import PosPage from "@/pages/PosPage";
import PurchasesPage from "@/pages/PurchasesPage";
import ManagementPage from "@/pages/ManagementPage";
import SyncConflictsPage from "@/pages/SyncConflictsPage";
import NotFound from "@/pages/NotFound";
import ErrorBoundary from "@/components/ErrorBoundary";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "./contexts/ThemeContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./design.css";

const navigation = [
  { path: "/", label: "لوحة التحكم", icon: LayoutDashboard, group: "overview" },
  { path: "/pos", label: "نقطة البيع", icon: CircleDollarSign, group: "operations" },
  { path: "/purchases", label: "شراء جهاز", icon: ShoppingBag, group: "operations" },
  { path: "/inventory", label: "المخزون", icon: Boxes, group: "operations" },
  { path: "/customers", label: "العملاء والموردون", icon: Users, group: "operations" },
  { path: "/returns", label: "المرتجعات", icon: ArrowLeftRight, group: "operations" },
  { path: "/branches", label: "الفروع", icon: Building2, group: "management" },
  { path: "/team", label: "الحسابات والصلاحيات", icon: ShieldCheck, group: "management" },
  { path: "/sync-conflicts", label: "مراجعة المزامنة", icon: Activity, group: "management" },
  { path: "/backups", label: "النسخ الاحتياطي", icon: Archive, group: "management" },
  { path: "/settings", label: "إعدادات النظام", icon: Settings2, group: "management" },
];
const pageTitle = Object.fromEntries(navigation.map(item => [item.path, item.label]));

function LoginScreen() {
  return <main className="login-screen redesigned-login">
    <section className="login-story"><div className="login-overline"><Brand /></div><div><span className="login-eyebrow">مساحة واحدة. تحكّم كامل.</span><h1>كل جهاز محسوب.<br /><em>كل عملية أوضح.</em></h1><p>مبيعات، مشتريات ومخزون فروعك في مساحة عمل عربية، صُممت لتبقى بسيطة حتى وقت الزحام.</p><div className="login-feature-list"><span><Search size={18} /> ابحث بالـ IMEI أو بصوتك</span><span><ArrowLeftRight size={18} /> قسّم الدفع حسب طلب العميل</span><span><ShieldCheck size={18} /> حساب وصلاحية لكل موظف</span></div></div><div className="login-story-footer"><b dir="ltr">ENG.AMOOODI</b><span>حقوق التطوير محفوظة</span></div></section>
    <section className="login-card"><div className="brand-mark login-mark"><img src="/m-mark.svg" alt="M" /></div><span className="tag info">نظام نقاط البيع والمخزون</span><h2>مساحة عملك جاهزة</h2><p>سجّل الدخول بحسابك الموثق. سيظهر لك الفرع والصلاحيات المخصصة لك فقط.</p><button className="button primary login-button" onClick={() => startLogin()}>تسجيل الدخول الآمن <ArrowUpLeft size={18} /></button><div className="login-divider" /><div className="login-security"><ShieldCheck size={17} /><span>دخول محمي · عمليات موثقة · بدون حسابات افتراضية</span></div><div className="login-foot">نظام الفروع الثلاثة · المملكة العربية السعودية</div></section>
  </main>;
}
function LoadingScreen() { return <div className="loading-screen"><div className="loading-stack"><div className="brand-mark"><img src="/m-mark.svg" alt="M" /></div><span>جارٍ تجهيز مساحة العمل…</span><div className="loading-progress" /></div></div>; }

function AppRouter() {
  const auth = useAuth();
  const [location, setLocation] = useLocation();
  const branchesQuery = trpc.branches.list.useQuery(undefined, { enabled: Boolean(auth.user), retry: false, staleTime: 30_000 });
  const branches = (branchesQuery.data ?? []) as BranchView[];
  const [storedBranch, setStoredBranch] = useState(() => localStorage.getItem("branchpos-current-branch") ?? "all");
  const [online, setOnline] = useState(() => navigator.onLine);
  const [queueCount, setQueueCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const reportConflict = trpc.syncConflicts.report.useMutation();
  const api = trpc.useUtils();
  const syncSales = trpc.sales.create.useMutation();
  const syncPurchases = trpc.purchases.create.useMutation();
  const syncLock = useRef(false);
  const draftDirty = useRef(false);
  const currentOwner = useRef(auth.user?.id); currentOwner.current = auth.user?.id;
  const defaultUser = useRef<number | null>(null);
  const currentPath = location.split("?")[0].replace(/\/$/, "") || "/";
  const isAdmin = auth.user?.role === "admin";
  const selectedId = storedBranch === "all" ? 0 : Number(storedBranch);
  const operational = ["/pos", "/purchases", "/inventory", "/returns"].includes(currentPath);
  const availableSelected = branches.find(branch => branch.id === selectedId);
  const currentBranch = availableSelected ?? ((!isAdmin || operational) ? branches[0] : undefined);
  const visibleBranchId = currentBranch?.id ?? 0;

  useEffect(() => { const update = () => setOnline(navigator.onLine); window.addEventListener("online", update); window.addEventListener("offline", update); return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); }; }, []);
  useEffect(() => { try { localStorage.setItem("branchpos-current-branch", storedBranch); } catch { /* Browser storage is optional. */ } }, [storedBranch]);
  useEffect(() => {
    if (!auth.user || defaultUser.current === auth.user.id) return;
    defaultUser.current = auth.user.id;
    if (auth.user.role !== "admin" && currentPath === "/") setLocation("/pos");
  }, [auth.user, currentPath, setLocation]);

  const refreshQueueCount = useCallback(async () => {
    if (!auth.user) { setQueueCount(0); setConflictCount(0); return; }
    try { const [queued, conflicted] = await Promise.all([getQueueCount(auth.user.id), getConflictCount(auth.user.id)]); setQueueCount(queued); setConflictCount(conflicted); } catch { /* Never discard a queue when local storage is unavailable. */ }
  }, [auth.user?.id]);
  const syncPending = async () => {
    if (syncLock.current || !navigator.onLine || !auth.user) return;
    syncLock.current = true;
    const owner = auth.user.id;
    try {
      const operations = await readQueue(owner, true);
      for (const operation of operations) {
        if (currentOwner.current !== owner) break;
        if (operation.status === "conflicted") {
          const stored = operation.payload as { transactionId?: string; branchId?: number };
          if (stored.transactionId && stored.branchId) try { await reportConflict.mutateAsync({ transactionId: stored.transactionId, branchId: stored.branchId, kind: operation.kind, operationId: operation.id, code: "CONFLICT" }); } catch { /* Keep local record for the next reconnect. */ }
          continue;
        }
        try {
          if (operation.kind === "sale") await syncSales.mutateAsync({ ...(operation.payload as Parameters<typeof syncSales.mutateAsync>[0]), status: "completed" });
          else await syncPurchases.mutateAsync({ ...(operation.payload as Parameters<typeof syncPurchases.mutateAsync>[0]), status: "completed" });
          await removeQueued(operation.id, owner);
        } catch (error) {
          const code = (error as { data?: { code?: string } })?.data?.code;
          if (code === "CONFLICT") {
            await markConflicted(operation.id, owner);
            const payload = operation.payload as { transactionId?: string; branchId?: number };
            if (payload.transactionId && payload.branchId) try { await reportConflict.mutateAsync({ transactionId: payload.transactionId, branchId: payload.branchId, kind: operation.kind, operationId: operation.id, code: "CONFLICT" }); } catch { /* Encrypted local record is retained. */ }
            continue;
          }
          break;
        }
      }
      await Promise.all([api.sales.list.invalidate(), api.purchases.list.invalidate(), api.inventory.list.invalidate()]);
    } catch { /* A failing queue is never cleared silently. */ }
    finally { syncLock.current = false; await refreshQueueCount(); }
  };
  const syncRunner = useRef(syncPending); syncRunner.current = syncPending;
  useEffect(() => { void refreshQueueCount(); if (online && auth.user) void syncRunner.current(); }, [online, auth.user?.id, refreshQueueCount]);

  useEffect(() => {
    const draft = (event: Event) => { draftDirty.current = Boolean((event as CustomEvent<boolean>).detail); };
    const unload = (event: BeforeUnloadEvent) => { if (draftDirty.current) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("branchpos-draft", draft); window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener("branchpos-draft", draft); window.removeEventListener("beforeunload", unload); };
  }, []);
  const allowDiscard = () => !draftDirty.current || window.confirm("لديك مسودة غير محفوظة. الانتقال سيُلغي المسودة فقط، وليس أي عملية محفوظة. هل تريد المتابعة؟");
  const go = (path: string) => {
    if ((path.split("?")[0] !== currentPath) && !allowDiscard()) return;
    setMobileOpen(false); setLocation(path);
  };
  const chooseSearch = (imei: string, branch: number) => {
    if (currentBranch?.id !== branch && !allowDiscard()) return;
    setStoredBranch(String(branch));
    if (currentPath === "/pos" && currentBranch?.id === branch) window.dispatchEvent(new CustomEvent("branchpos-search", { detail: imei }));
    else go(`/pos?search=${encodeURIComponent(imei)}`);
  };
  const openTool = (tool: "camera" | "assistant") => {
    if (currentPath === "/pos") window.dispatchEvent(new CustomEvent(`branchpos-${tool}`));
    else go(`/pos?${tool}=1`);
  };
  if (auth.loading) return <LoadingScreen />;
  if (!auth.user) return <LoginScreen />;
  const visibleNavigation = navigation.filter(item => isAdmin || !["/branches", "/team", "/backups", "/settings"].includes(item.path));
  const key = `${auth.user.id}:${visibleBranchId}`;
  let page: React.ReactNode;
  if (currentPath === "/") page = <DashboardPage key={`dashboard:${auth.user.id}`} branches={branches} branchId={visibleBranchId} online={online} />;
  else if (currentPath === "/pos") page = <PosPage key={`pos:${key}`} ownerId={auth.user.id} branch={currentBranch} online={online} onQueueChange={() => void refreshQueueCount()} />;
  else if (currentPath === "/inventory") page = <InventoryPage key={`stock:${key}`} ownerId={auth.user.id} branch={currentBranch} online={online} />;
  else if (currentPath === "/purchases") page = <PurchasesPage key={`buy:${key}`} ownerId={auth.user.id} branch={currentBranch} online={online} onQueueChange={() => void refreshQueueCount()} />;
  else if (currentPath === "/sync-conflicts") page = <SyncConflictsPage branchId={currentBranch?.id} />;
  else if (["/customers", "/returns", "/branches", "/team", "/backups", "/settings"].includes(currentPath)) page = <ManagementPage key={`${currentPath}:${key}`} section={currentPath.slice(1)} branch={currentBranch} branches={branches} online={online} isAdmin={Boolean(isAdmin)} onBranchesChanged={() => void branchesQuery.refetch()} />;
  else page = <NotFound />;

  const navGroups = () => <>{["overview", "operations", "management"].map(group => <div key={group} className="nav-group">{group !== "overview" && <div className="nav-caption">{group === "operations" ? "العمليات اليومية" : "الإدارة والتحكم"}</div>}<nav className="nav-list" aria-label={group === "operations" ? "العمليات" : "الإدارة"}>{visibleNavigation.filter(item => item.group === group).map(item => <NavButton key={item.path} item={item} active={currentPath === item.path} onClick={() => go(item.path)} />)}</nav></div>)}</>;
  return <div className="app-shell">
    <aside className="sidebar"><Brand /><div className="sidebar-workspace"><span className="workspace-dot" /><span>مساحة عمل المتجر</span><b>٣ فروع</b></div>{navGroups()}<div className="sidebar-bottom"><div className="sidebar-help"><ShieldCheck size={16} /><span>كل عملية مرتبطة بحسابك</span></div><div className="user-row"><div className="avatar">{(auth.user.name ?? "م").slice(0, 1)}</div><div className="user-meta"><strong>{auth.user.name || "مستخدم النظام"}</strong><span>{isAdmin ? "مدير النظام" : "حساب موظف / مدير فرع"}</span></div><button className="icon-quiet" title="تسجيل الخروج" aria-label="تسجيل الخروج" onClick={() => void auth.logout()}><LogOut size={17} /></button></div><div className="rights-foot"><b dir="ltr">ENG.AMOOODI</b><span>حقوق التطوير محفوظة</span></div></div></aside>
    {mobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="إغلاق القائمة" />}
    <div className={`mobile-drawer ${mobileOpen ? "open" : ""}`}><div className="drawer-top"><Brand /><button className="icon-quiet" onClick={() => setMobileOpen(false)} aria-label="إغلاق"><X size={20} /></button></div>{navGroups()}<div className="rights-foot"><b>ENG.AMOOODI</b><span>حقوق التطوير محفوظة</span></div></div>
    <div className="main-area"><header className="topbar"><div className="topbar-title"><div className="title-row"><button className="mobile-menu-btn" onClick={() => setMobileOpen(true)} aria-label="فتح القائمة"><Menu size={22} /></button><h1>{pageTitle[currentPath] ?? "النظام"}</h1></div><p>{currentBranch?.name ?? (isAdmin ? "المركز الرئيسي · جميع الفروع" : "اختر الفرع المخصص لك")}</p></div><GlobalSearch branchId={currentBranch?.id} online={online} onChoose={chooseSearch} onTool={openTool} /><div className="topbar-tools">{branches.length > 0 && <label className="branch-control"><Building2 size={16} /><select aria-label="اختيار الفرع" className="branch-select" value={currentBranch ? String(currentBranch.id) : "all"} onChange={event => { if (allowDiscard()) setStoredBranch(event.target.value); }}>{isAdmin && !operational && <option value="all">جميع الفروع</option>}{branches.map(branch => <option key={branch.id} value={String(branch.id)}>{branch.name}</option>)}</select><ChevronDown size={13} /></label>}<span className={`net-status ${online ? "" : "offline"}`} title={online ? "الإنترنت متاح؛ البيانات تؤكدها استجابة الخادم" : "غير متصل؛ العمليات تحفظ محلياً"}>{online ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{online ? "الإنترنت متاح" : "دون اتصال"}</span></span>{queueCount > 0 && <button className="sync-pill" onClick={() => void syncPending()}>{queueCount} للمزامنة</button>}{conflictCount > 0 && <button className="sync-pill" onClick={() => go("/sync-conflicts")}>{conflictCount} للمراجعة</button>}</div></header>
      <main className="content-wrap"><div className="workspace-actions"><div><span className="workspace-label">مساحة العمل</span><span className="workspace-separator">/</span><b>{pageTitle[currentPath]}</b></div><div><button className={`workspace-action ${currentPath === "/pos" ? "selected" : ""}`} onClick={() => go("/pos")}><CircleDollarSign size={16} /> بيع جهاز</button><button className={`workspace-action ${currentPath === "/purchases" ? "selected" : ""}`} onClick={() => go("/purchases")}><Plus size={16} /> شراء جهاز</button><button className={`workspace-action ${currentPath === "/inventory" ? "selected" : ""}`} onClick={() => go("/inventory")}><Search size={16} /> بحث المخزون</button></div></div>
        {branchesQuery.error && <div className="notice warning"><ShieldCheck size={18} /><div><strong>تعذر تحميل الفروع</strong>تحقق من الاتصال أو تهيئة قاعدة البيانات. <button className="text-button" onClick={() => void branchesQuery.refetch()}>إعادة المحاولة</button></div></div>}
        {branchesQuery.isSuccess && !branches.length && <div className="notice onboarding-notice"><Building2 size={20} /><div><strong>{isAdmin ? "جهّز فروعك وابدأ العمل" : "لم يُخصص لك فرع بعد"}</strong>{isAdmin ? "أضف أسماء الفروع الفعلية ثم اربط حسابات الموظفين. لن نضيف أجهزة أو مبيعات افتراضية." : "اطلب من مدير النظام ربط حسابك بالفرع المناسب."}</div>{isAdmin && <button className="button primary" onClick={() => go("/branches")}>إعداد الفروع <ArrowUpLeft size={16} /></button>}</div>}
        {page}
      </main><footer className="app-footer"><div className="footer-mark">M</div><b dir="ltr">ENG.AMOOODI</b><span>حقوق التطوير محفوظة</span><small>نظام نقاط البيع والمخزون</small></footer>
    </div><nav className="mobile-nav" aria-label="تنقل سريع">{visibleNavigation.filter(item => ["/", "/pos", "/purchases", "/inventory"].includes(item.path)).map(item => <NavButton key={item.path} item={item} active={currentPath === item.path} onClick={() => go(item.path)} />)}<button className="nav-link" onClick={() => setMobileOpen(true)}><Menu size={18} /><span>المزيد</span></button></nav>
  </div>;
}
function Brand() { return <div className="brand-lockup"><div className="brand-mark"><img src="/m-mark.svg" alt="شعار M" /></div><div><div className="brand-name">نظام الفروع<span className="brand-version">PRO</span></div><div className="brand-sub">نقاط البيع والمخزون</div></div></div>; }
function NavButton({ item, active, onClick }: { item: typeof navigation[number]; active: boolean; onClick: () => void }) { const Icon = item.icon; return <button className={`nav-link ${active ? "active" : ""}`} onClick={onClick} aria-current={active ? "page" : undefined}><Icon size={19} /><span>{item.label}</span>{active && <span className="active-nav-dot" />}</button>; }
function App() {
  useEffect(() => { if (import.meta.env.PROD && "serviceWorker" in navigator) navigator.serviceWorker.register("/service-worker.js").catch(() => console.warn("تعذر تفعيل غلاف التطبيق دون اتصال")); }, []);
  return <ErrorBoundary><ThemeProvider defaultTheme="light"><TooltipProvider><Toaster richColors position="top-center" /><AppRouter /></TooltipProvider></ThemeProvider></ErrorBoundary>;
}
export default App;
