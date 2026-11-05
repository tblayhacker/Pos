import {
  LockKeyhole,
  UserRound,
  Activity,
  Archive,
  ArrowLeftRight,
  ArrowUpLeft,
  Boxes,
  Building2,
  ChevronDown,
  CircleDollarSign,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount } from "@/account/useAccount";
import { useIdleLock } from "@/account/useIdleLock";
import { AccountGate } from "@/account/AccountGate";
import { AccountPage } from "@/account/AccountPage";
import { TeamAccountsPage } from "@/account/TeamAccountsPage";
import { LockScreen } from "@/account/LockScreen";
import { accountRoleLabels, type AccountUser } from "@/account/api";
import "@/account/account.css";
import { trpc } from "@/lib/trpc";
import type { BranchView } from "@/lib/types";
import {
  getQueueCount,
  readQueue,
  removeQueued,
  quarantineQueuedConflict,
  getConflictCount,
} from "@/lib/offlineQueue";
import GlobalSearch from "@/components/GlobalSearch";
import DashboardPage from "@/pages/DashboardPage";
import MovementsPage from "@/pages/MovementsPage";
import CashDeskPage from "@/pages/CashDeskPage";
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
  {
    path: "/pos",
    label: "نقطة البيع",
    icon: CircleDollarSign,
    group: "operations",
  },
  {
    path: "/purchases",
    label: "شراء جهاز",
    icon: ShoppingBag,
    group: "operations",
  },
  { path: "/inventory", label: "المخزون", icon: Boxes, group: "operations" },
  {
    path: "/movements",
    label: "الأجهزة خارج المحل",
    icon: ArrowLeftRight,
    group: "operations",
  },
  {
    path: "/cash-desk",
    label: "تقفيل اليوم والصندوق",
    icon: CircleDollarSign,
    group: "operations",
  },
  {
    path: "/customers",
    label: "العملاء والموردون",
    icon: Users,
    group: "operations",
  },
  {
    path: "/returns",
    label: "المرتجعات",
    icon: ArrowLeftRight,
    group: "operations",
  },
  { path: "/branches", label: "الفروع", icon: Building2, group: "management" },
  {
    path: "/team",
    label: "الحسابات والصلاحيات",
    icon: ShieldCheck,
    group: "management",
  },
  {
    path: "/sync-conflicts",
    label: "مراجعة المزامنة",
    icon: Activity,
    group: "management",
  },
  {
    path: "/backups",
    label: "النسخ الاحتياطي",
    icon: Archive,
    group: "management",
  },
  {
    path: "/settings",
    label: "إعدادات النظام",
    icon: Settings2,
    group: "management",
  },
  {
    path: "/account",
    label: "حسابي والأمان",
    icon: UserRound,
    group: "management",
  },
];
const pageTitle = Object.fromEntries(
  navigation.map(item => [item.path, item.label])
);

function LoadingScreen() {
  return (
    <div className="loading-screen">
      <div className="loading-stack">
        <div className="brand-mark">
          <img src="/m-mark.svg" alt="M" />
        </div>
        <span>جارٍ تجهيز مساحة العمل…</span>
        <div className="loading-progress" />
      </div>
    </div>
  );
}

type AccountHook = ReturnType<typeof useAccount>;
function Workspace({
  auth,
  accessible,
  onLock,
}: {
  auth: AccountHook & { user: AccountUser };
  accessible: boolean;
  onLock: () => Promise<unknown>;
}) {
  const [location, setLocation] = useLocation();
  const branchesQuery = trpc.branches.list.useQuery(undefined, {
    enabled: Boolean(auth.user) && accessible,
    retry: false,
    staleTime: 30_000,
  });
  const branches = (branchesQuery.data ?? []) as BranchView[];
  const [storedBranch, setStoredBranch] = useState(
    () => localStorage.getItem("branchpos-current-branch") ?? "all"
  );
  const [online, setOnline] = useState(() => navigator.onLine);
  const [queueCount, setQueueCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const reportConflict = trpc.syncConflicts.report.useMutation();
  const api = trpc.useUtils();
  const syncSales = trpc.sales.create.useMutation();
  const syncPurchases = trpc.purchases.create.useMutation();
  const syncStockAdditions = trpc.stockAdditions.create.useMutation();
  const syncLock = useRef(false);
  const draftDirty = useRef(false);
  const currentOwner = useRef(auth.user?.id);
  currentOwner.current = auth.user?.id;
  const defaultUser = useRef<number | null>(null);
  const currentPath = location.split("?")[0].replace(/\/$/, "") || "/";
  const isAdmin = auth.user?.role === "admin";
  const isManager = isAdmin || auth.user.accountRole === "branch_manager";
  const selectedId = storedBranch === "all" ? 0 : Number(storedBranch);
  const operational = ["/pos", "/purchases", "/inventory", "/returns"].includes(
    currentPath
  );
  const availableSelected = branches.find(branch => branch.id === selectedId);
  const currentBranch =
    availableSelected ?? (!isAdmin || operational ? branches[0] : undefined);
  const visibleBranchId = currentBranch?.id ?? 0;

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("branchpos-current-branch", storedBranch);
    } catch {
      /* Browser storage is optional. */
    }
  }, [storedBranch]);
  useEffect(() => {
    if (!auth.user || defaultUser.current === auth.user.id) return;
    defaultUser.current = auth.user.id;
    if (!isManager && currentPath === "/") setLocation("/pos");
  }, [auth.user, currentPath, setLocation, isManager]);

  const refreshQueueCount = useCallback(async () => {
    if (!auth.user) {
      setQueueCount(0);
      setConflictCount(0);
      return;
    }
    try {
      const [queued, conflicted] = await Promise.all([
        getQueueCount(auth.user.id),
        getConflictCount(auth.user.id),
      ]);
      setQueueCount(queued);
      setConflictCount(conflicted);
    } catch {
      /* Never discard a queue when local storage is unavailable. */
    }
  }, [auth.user?.id]);
  const syncPending = async () => {
    if (syncLock.current || !navigator.onLine || !auth.user || !accessible)
      return;
    syncLock.current = true;
    const owner = auth.user.id;
    try {
      const operations = await readQueue(owner, true);
      for (const operation of operations) {
        if (currentOwner.current !== owner || !accessible) break;
        if (operation.status === "conflicted") {
          const stored = operation.payload as {
            transactionId?: string;
            branchId?: number;
          };
          if (stored.transactionId && stored.branchId)
            try {
              await reportConflict.mutateAsync({
                transactionId: stored.transactionId,
                branchId: stored.branchId,
                kind: operation.kind,
                operationId: operation.id,
                code: "CONFLICT",
              });
            } catch {
              /* Keep local record for the next reconnect. */
            }
          continue;
        }
        try {
          if (operation.kind === "sale")
            await syncSales.mutateAsync({
              ...(operation.payload as Parameters<
                typeof syncSales.mutateAsync
              >[0]),
              status: "completed",
            });
          else if (operation.kind === "stockAddition")
            await syncStockAdditions.mutateAsync({ ...(operation.payload as Parameters<typeof syncStockAdditions.mutateAsync>[0]), status: "completed" });
          else
            await syncPurchases.mutateAsync({
              ...(operation.payload as Parameters<
                typeof syncPurchases.mutateAsync
              >[0]),
              status: "completed",
            });
          await removeQueued(operation.id, owner, operation);
        } catch (error) {
          const code = (error as { data?: { code?: string } })?.data?.code;
          if (code === "CONFLICT") {
            const quarantined = await quarantineQueuedConflict(operation, owner, error);
            const payload = operation.payload as {
              transactionId?: string;
              branchId?: number;
            };
            if (quarantined && payload.transactionId && payload.branchId)
              try {
                await reportConflict.mutateAsync({
                  transactionId: payload.transactionId,
                  branchId: payload.branchId,
                  kind: operation.kind,
                  operationId: operation.id,
                  code: "CONFLICT",
                });
              } catch {
                /* Encrypted local record is retained. */
              }
            continue;
          }
          break;
        }
      }
      await Promise.all([
        api.sales.list.invalidate(),
        api.purchases.list.invalidate(),
        api.inventory.list.invalidate(),
        api.inventory.search.invalidate(),
        api.stockAdditions.list.invalidate(),
        api.reports.report.invalidate(),
        api.cashDesk.preview.invalidate(),
      ]);
    } catch {
      /* A failing queue is never cleared silently. */
    } finally {
      syncLock.current = false;
      await refreshQueueCount();
    }
  };
  const syncRunner = useRef(syncPending);
  syncRunner.current = syncPending;
  useEffect(() => {
    void refreshQueueCount();
    if (online && auth.user && accessible) void syncRunner.current();
  }, [online, auth.user?.id, accessible, refreshQueueCount]);

  useEffect(() => {
    const draft = (event: Event) => {
      draftDirty.current = Boolean((event as CustomEvent<boolean>).detail);
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (draftDirty.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("branchpos-draft", draft);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("branchpos-draft", draft);
      window.removeEventListener("beforeunload", unload);
    };
  }, []);
  const allowDiscard = () =>
    !draftDirty.current ||
    window.confirm(
      "لديك مسودة غير محفوظة. الانتقال سيُلغي المسودة فقط، وليس أي عملية محفوظة. هل تريد المتابعة؟"
    );
  const go = (path: string) => {
    if (path.split("?")[0] !== currentPath && !allowDiscard()) return;
    setMobileOpen(false);
    setLocation(path);
  };
  const chooseSearch = (imei: string, branch: number) => {
    if (currentBranch?.id !== branch && !allowDiscard()) return;
    setStoredBranch(String(branch));
    if (currentPath === "/pos" && currentBranch?.id === branch)
      window.dispatchEvent(
        new CustomEvent("branchpos-search", { detail: imei })
      );
    else go(`/pos?search=${encodeURIComponent(imei)}`);
  };
  const openTool = (tool: "camera" | "assistant") => {
    if (currentPath === "/pos")
      window.dispatchEvent(new CustomEvent(`branchpos-${tool}`));
    else go(`/pos?${tool}=1`);
  };
  const visibleNavigation = navigation.filter(item => {
    if (["/", "/movements", "/cash-desk"].includes(item.path) && !isManager)
      return false;
    if (item.path === "/backups") return auth.user.accountRole === "owner";
    return isAdmin || !["/branches", "/team", "/settings"].includes(item.path);
  });
  const key = `${auth.user.id}:${visibleBranchId}`;
  let page: React.ReactNode;
  if (["/", "/movements", "/cash-desk"].includes(currentPath) && !isManager)
    page = (
      <section className="notice warning">
        التقارير المالية وحركات الاعتماد متاحة للمدير المخول فقط.
      </section>
    );
  else if (currentPath === "/")
    page = (
      <DashboardPage
        key={`dashboard:${auth.user.id}`}
        branches={branches}
        branchId={visibleBranchId}
        online={online && accessible}
      />
    );
  else if (currentPath === "/movements")
    page = (
      <MovementsPage
        key={`movements:${key}`}
        branches={branches}
        branchId={visibleBranchId}
        online={online && accessible}
      />
    );
  else if (currentPath === "/cash-desk")
    page = (
      <CashDeskPage
        key={`cash:${key}`}
        branches={branches}
        branchId={visibleBranchId}
        online={online && accessible}
      />
    );
  else if (currentPath === "/pos")
    page = (
      <PosPage
        key={`pos:${key}`}
        ownerId={auth.user.id}
        branch={currentBranch}
        online={online && accessible}
        onQueueChange={() => void refreshQueueCount()}
      />
    );
  else if (currentPath === "/inventory")
    page = (
      <InventoryPage
        key={`stock:${key}`}
        ownerId={auth.user.id}
        branch={currentBranch}
        online={online && accessible}
        onQueueChange={() => void refreshQueueCount()}
      />
    );
  else if (currentPath === "/purchases")
    page = (
      <PurchasesPage
        key={`buy:${key}`}
        ownerId={auth.user.id}
        branch={currentBranch}
        online={online && accessible}
        onQueueChange={() => void refreshQueueCount()}
      />
    );
  else if (currentPath === "/sync-conflicts")
    page = <SyncConflictsPage branchId={currentBranch?.id} />;
  else if (currentPath === "/account")
    page = (
      <AccountPage
        user={auth.user}
        mailConfigured={auth.status?.mailConfigured ?? false}
        onChanged={auth.refresh}
      />
    );
  else if (currentPath === "/team" && isAdmin)
    page = (
      <TeamAccountsPage
        user={auth.user}
        branches={branches}
        onChanged={() => {
          void branchesQuery.refetch();
        }}
      />
    );
  else if (currentPath === "/backups" && auth.user.accountRole !== "owner")
    page = (
      <section className="notice warning">
        استعادة بيانات المنشأة متاحة للمالك فقط.
      </section>
    );
  else if (
    ["/customers", "/returns", "/branches", "/backups", "/settings"].includes(
      currentPath
    )
  )
    page = (
      <ManagementPage
        key={`${currentPath}:${key}`}
        section={currentPath.slice(1)}
        branch={currentBranch}
        branches={branches}
        online={online && accessible}
        isAdmin={Boolean(isAdmin)}
        onBranchesChanged={() => void branchesQuery.refetch()}
      />
    );
  else page = <NotFound />;

  const navGroups = () => (
    <>
      {["overview", "operations", "management"].map(group => (
        <div key={group} className="nav-group">
          {group !== "overview" && (
            <div className="nav-caption">
              {group === "operations" ? "العمليات اليومية" : "الإدارة والتحكم"}
            </div>
          )}
          <nav
            className="nav-list"
            aria-label={group === "operations" ? "العمليات" : "الإدارة"}
          >
            {visibleNavigation
              .filter(item => item.group === group)
              .map(item => (
                <NavButton
                  key={item.path}
                  item={item}
                  active={currentPath === item.path}
                  onClick={() => go(item.path)}
                />
              ))}
          </nav>
        </div>
      ))}
    </>
  );
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="sidebar-workspace">
          <span className="workspace-dot" />
          <span>مساحة عمل المتجر</span>
          <b>٣ فروع</b>
        </div>
        {navGroups()}
        <div className="sidebar-bottom">
          <div className="sidebar-help">
            <ShieldCheck size={16} />
            <span>كل عملية مرتبطة بحسابك</span>
          </div>
          <div className="user-row">
            <div className="avatar">{(auth.user.name ?? "م").slice(0, 1)}</div>
            <div className="user-meta">
              <strong>{auth.user.name || "مستخدم النظام"}</strong>
              <span>{accountRoleLabels[auth.user.accountRole]}</span>
            </div>
            <button
              className="icon-quiet"
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
              onClick={() => {
                if (allowDiscard()) void auth.logout();
              }}
            >
              <LogOut size={17} />
            </button>
          </div>
          <div className="rights-foot">
            <b dir="ltr">ENG.AMOOODI</b>
            <span>حقوق التطوير محفوظة</span>
          </div>
        </div>
      </aside>
      {mobileOpen && (
        <button
          className="mobile-scrim"
          onClick={() => setMobileOpen(false)}
          aria-label="إغلاق القائمة"
        />
      )}
      <div className={`mobile-drawer ${mobileOpen ? "open" : ""}`}>
        <div className="drawer-top">
          <Brand />
          <button
            className="icon-quiet"
            onClick={() => setMobileOpen(false)}
            aria-label="إغلاق"
          >
            <X size={20} />
          </button>
        </div>
        {navGroups()}
        <div className="rights-foot">
          <b>ENG.AMOOODI</b>
          <span>حقوق التطوير محفوظة</span>
        </div>
      </div>
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-title">
            <div className="title-row">
              <button
                className="mobile-menu-btn"
                onClick={() => setMobileOpen(true)}
                aria-label="فتح القائمة"
              >
                <Menu size={22} />
              </button>
              <h1>{pageTitle[currentPath] ?? "النظام"}</h1>
            </div>
            <p>
              {currentBranch?.name ??
                (isAdmin
                  ? "المركز الرئيسي · جميع الفروع"
                  : "اختر الفرع المخصص لك")}
            </p>
          </div>
          <GlobalSearch
            branchId={currentBranch?.id}
            online={online && accessible}
            onChoose={chooseSearch}
            onTool={openTool}
          />
          <div className="topbar-tools">
            <button
              className="icon-quiet"
              title="قفل الشاشة"
              aria-label="قفل الشاشة"
              onClick={() => void onLock()}
            >
              <LockKeyhole size={19} />
            </button>
            {branches.length > 0 && (
              <label className="branch-control">
                <Building2 size={16} />
                <select
                  aria-label="اختيار الفرع"
                  className="branch-select"
                  value={currentBranch ? String(currentBranch.id) : "all"}
                  onChange={event => {
                    if (allowDiscard()) setStoredBranch(event.target.value);
                  }}
                >
                  {isAdmin && !operational && (
                    <option value="all">جميع الفروع</option>
                  )}
                  {branches.map(branch => (
                    <option key={branch.id} value={String(branch.id)}>
                      {branch.name}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} />
              </label>
            )}
            <span
              className={`net-status ${online ? "" : "offline"}`}
              title={
                online
                  ? "الإنترنت متاح؛ البيانات تؤكدها استجابة الخادم"
                  : "غير متصل؛ العمليات تحفظ محلياً"
              }
            >
              {online ? <Wifi size={15} /> : <WifiOff size={15} />}
              <span>{online ? "الإنترنت متاح" : "دون اتصال"}</span>
            </span>
            {queueCount > 0 && (
              <button className="sync-pill" onClick={() => void syncPending()}>
                {queueCount} للمزامنة
              </button>
            )}
            {conflictCount > 0 && (
              <button
                className="sync-pill"
                onClick={() => go("/sync-conflicts")}
              >
                {conflictCount} للمراجعة
              </button>
            )}
          </div>
        </header>
        <main className="content-wrap">
          <div className="workspace-actions">
            <div>
              <span className="workspace-label">مساحة العمل</span>
              <span className="workspace-separator">/</span>
              <b>{pageTitle[currentPath]}</b>
            </div>
            <div>
              <button
                className={`workspace-action ${currentPath === "/pos" ? "selected" : ""}`}
                onClick={() => go("/pos")}
              >
                <CircleDollarSign size={16} /> بيع جهاز
              </button>
              <button
                className={`workspace-action ${currentPath === "/purchases" ? "selected" : ""}`}
                onClick={() => go("/purchases")}
              >
                <Plus size={16} /> شراء جهاز
              </button>
              <button
                className={`workspace-action ${currentPath === "/inventory" ? "selected" : ""}`}
                onClick={() => go("/inventory")}
              >
                <Search size={16} /> بحث المخزون
              </button>
            </div>
          </div>
          {branchesQuery.error && (
            <div className="notice warning">
              <ShieldCheck size={18} />
              <div>
                <strong>تعذر تحميل الفروع</strong>تحقق من الاتصال أو تهيئة قاعدة
                البيانات.{" "}
                <button
                  className="text-button"
                  onClick={() => void branchesQuery.refetch()}
                >
                  إعادة المحاولة
                </button>
              </div>
            </div>
          )}
          {branchesQuery.isSuccess && !branches.length && (
            <div className="notice onboarding-notice">
              <Building2 size={20} />
              <div>
                <strong>
                  {isAdmin ? "جهّز فروعك وابدأ العمل" : "لم يُخصص لك فرع بعد"}
                </strong>
                {isAdmin
                  ? "أضف أسماء الفروع الفعلية ثم اربط حسابات الموظفين. لن نضيف أجهزة أو مبيعات افتراضية."
                  : "اطلب من مدير النظام ربط حسابك بالفرع المناسب."}
              </div>
              {isAdmin && (
                <button
                  className="button primary"
                  onClick={() => go("/branches")}
                >
                  إعداد الفروع <ArrowUpLeft size={16} />
                </button>
              )}
            </div>
          )}
          {page}
        </main>
        <footer className="app-footer">
          <div className="footer-mark">M</div>
          <b dir="ltr">ENG.AMOOODI</b>
          <span>حقوق التطوير محفوظة</span>
          <small>A.T POS · نقاط البيع والمخزون</small>
        </footer>
      </div>
      <nav className="mobile-nav" aria-label="تنقل سريع">
        {visibleNavigation
          .filter(item =>
            ["/", "/pos", "/purchases", "/inventory"].includes(item.path)
          )
          .map(item => (
            <NavButton
              key={item.path}
              item={item}
              active={currentPath === item.path}
              onClick={() => go(item.path)}
            />
          ))}
        <button className="nav-link" onClick={() => setMobileOpen(true)}>
          <Menu size={18} />
          <span>المزيد</span>
        </button>
      </nav>
    </div>
  );
}
function Brand() {
  return (
    <div className="brand-lockup">
      <div className="brand-mark">
        <img src="/m-mark.svg" alt="شعار M" />
      </div>
      <div>
        <div className="brand-name">
          A.T POS<span className="brand-version">PRO</span>
        </div>
        <div className="brand-sub">نقاط البيع والمخزون</div>
      </div>
    </div>
  );
}
function NavButton({
  item,
  active,
  onClick,
}: {
  item: (typeof navigation)[number];
  active: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      className={`nav-link ${active ? "active" : ""}`}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
    >
      <Icon size={19} />
      <span>{item.label}</span>
      {active && <span className="active-nav-dot" />}
    </button>
  );
}
const publicAccountRoutes = new Set([
  "/login",
  "/register",
  "/forgot-password",
  "/forgot-username",
  "/reset-password",
  "/owner-setup",
]);

function AppRouter() {
  const auth = useAccount();
  const cache = useQueryClient();
  const [location, navigate] = useLocation();
  const previousUser = useRef<number | null>(null);
  const eligible =
    auth.user?.accountStatus === "active" && Boolean(auth.user.hasPin);
  const idle = useIdleLock({
    enabled: eligible && !auth.locked,
    onLock: auth.lock,
    onIdleLock: async () => {
      const result = await auth.refresh();
      return !result.data?.hasSession || result.data.locked;
    },
  });
  const blocked = auth.locked || idle.idleLocked;
  const covered = blocked || auth.revalidating;
  useEffect(() => {
    const id = auth.user?.id ?? null;
    if (previousUser.current !== id) {
      // Clear only in-memory domain queries; preserve encrypted offline operations.
      cache.removeQueries({
        predicate: query =>
          !(query.queryKey[0] === "account" && query.queryKey[1] === "status"),
      });
      idle.resetIdleLock();
      previousUser.current = id;
    }
  }, [auth.user?.id, cache, idle.resetIdleLock]);
  useEffect(() => {
    if (eligible && publicAccountRoutes.has(location.split("?")[0]))
      navigate(
        ["owner", "general_manager", "branch_manager"].includes(
          auth.user?.accountRole ?? ""
        )
          ? "/"
          : "/pos"
      );
  }, [eligible, location, navigate, auth.user?.role]);
  if (!auth.status && auth.loading) return <LoadingScreen />;
  if (!auth.status && auth.error)
    return (
      <main className="login-screen">
        <section className="panel">
          <h2>تعذر التحقق من جلسة A.T POS</h2>
          <p>
            تحقق من الاتصال ثم أعد المحاولة. لا يتم الدخول تلقائياً بحساب
            المعاينة.
          </p>
          <button
            className="button primary"
            onClick={() => void auth.refresh().catch(() => undefined)}
          >
            إعادة المحاولة
          </button>
        </section>
      </main>
    );
  if (!auth.user || !auth.hasSession)
    return <AccountGate status={auth.status} onAuthenticated={auth.refresh} />;
  if (blocked && !eligible)
    return (
      <LockScreen
        user={auth.user}
        onUnlocked={async () => {
          await auth.refresh();
          idle.resetIdleLock();
        }}
        onLogout={auth.logout}
        reason={idle.lockError}
      />
    );
  if (auth.user.accountStatus !== "active" || !auth.user.hasPin)
    return (
      <main className="content-wrap">
        <div className="page-heading">
          <Brand />
          <button className="button" onClick={() => void auth.logout()}>
            تسجيل الخروج
          </button>
        </div>
        <AccountPage
          user={auth.user}
          mailConfigured={auth.status?.mailConfigured ?? false}
          onChanged={auth.refresh}
        />
      </main>
    );
  return (
    <>
      <div
        style={{ display: covered ? "none" : undefined }}
        aria-hidden={covered}
        inert={covered}
      >
        <Workspace
          auth={{ ...auth, user: auth.user }}
          accessible={!covered}
          onLock={idle.lockNow}
        />
      </div>
      {auth.revalidating && !blocked && (
        <main className="loading-screen">
          <section className="panel">
            <h2>جارٍ التحقق من حساب العمل</h2>
            <p>لا تُعرض بيانات التبويب السابق قبل التأكد من الجلسة.</p>
            {auth.error && (
              <>
                <p>يلزم اتصال لتأكيد تغيّر الحساب. العمليات المحلية محفوظة.</p>
                <button
                  className="button primary"
                  onClick={() => void auth.revalidate(true)}
                >
                  إعادة التحقق
                </button>
              </>
            )}
          </section>
        </main>
      )}
      {blocked && (
        <LockScreen
          user={auth.user}
          onUnlocked={async () => {
            const state = await auth.refresh();
            if (!state.data?.hasSession || state.data.locked)
              throw new Error("تعذر تأكيد فتح الجلسة. أعد المحاولة.");
            idle.resetIdleLock();
          }}
          onLogout={auth.logout}
          reason={idle.lockError}
        />
      )}
    </>
  );
}
function App() {
  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator)
      navigator.serviceWorker
        .register("/service-worker.js")
        .catch(() => console.warn("تعذر تفعيل غلاف التطبيق دون اتصال"));
  }, []);
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster richColors position="top-center" />
          <AppRouter />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
export default App;
