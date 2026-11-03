import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import {
  Building2,
  Check,
  Clock3,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRound,
  Users,
} from "lucide-react";
import {
  ACCOUNT_TEAM_KEY,
  accountApi,
  accountErrorMessage,
  accountRoleLabels,
  accountStateLabels,
  type AccountRole,
  type AccountUser,
} from "./api";
import { AccountNotice } from "./ui";

export interface TeamAccountsPageProps {
  user: AccountUser;
  branches: { id: number; name: string }[];
  onChanged: () => Promise<unknown> | void;
}

type AssignableRole = Exclude<AccountRole, "owner">;
type Confirmation =
  | {
      kind: "approve";
      target: AccountUser;
      role: AssignableRole;
      branchId?: number;
    }
  | { kind: "suspend"; target: AccountUser };

export function TeamAccountsPage({
  user,
  branches,
  onChanged,
}: TeamAccountsPageProps) {
  const allowed =
    user.accountStatus === "active" &&
    user.hasPin &&
    (user.accountRole === "owner" || user.accountRole === "general_manager");
  const team = useQuery({
    queryKey: [...ACCOUNT_TEAM_KEY, user.id],
    queryFn: ({ signal }) => accountApi.team({ signal }),
    enabled: allowed,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const [tab, setTab] = useState<"pending" | "all">("pending");
  const [search, setSearch] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const rows = team.data ?? [];
  const pending = rows.filter(row => row.accountStatus === "pending").length;
  const visible = useMemo(
    () =>
      rows.filter(
        row =>
          (tab === "all" || row.accountStatus === "pending") &&
          `${row.name ?? ""} ${row.username} ${row.email ?? ""}`
            .toLocaleLowerCase()
            .includes(search.trim().toLocaleLowerCase())
      ),
    [team.data, tab, search]
  );
  const apply = async () => {
    if (!confirmation || busy) return;
    // UI guard is deliberate; the backend independently enforces every permission.
    if (
      confirmation.target.id === user.id ||
      confirmation.target.accountRole === "owner"
    ) {
      setError("لا يمكن تغيير أو إيقاف حسابك أو حساب المالك من هذا المسار.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result =
        confirmation.kind === "approve"
          ? await accountApi.approve({
              userId: confirmation.target.id,
              role: confirmation.role,
              ...(confirmation.branchId
                ? { branchId: confirmation.branchId }
                : {}),
            })
          : await accountApi.suspend({ userId: confirmation.target.id });
      setConfirmation(null);
      setMessage(
        result.message ||
          (confirmation.kind === "approve"
            ? "تم اعتماد الحساب وتحديث دوره وفرعه."
            : "تم إيقاف الحساب.")
      );
      await team.refetch({ throwOnError: true });
      await onChanged();
    } catch (cause) {
      setError(accountErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  if (!allowed)
    return (
      <section className="atpos-account atpos-team" dir="rtl">
        <AccountNotice tone="warning">
          <strong>إدارة الحسابات تتطلب صلاحية مناسبة</strong>
          <span>
            هذه الشاشة متاحة للمالك والمدير العام المعتمد. لا تمنح واجهة المتصفح
            أي صلاحية إضافية؛ قرار الخادم هو المرجع.
          </span>
        </AccountNotice>
      </section>
    );
  return (
    <div className="atpos-account atpos-team" dir="rtl" lang="ar">
      <header className="atpos-account-heading">
        <div>
          <span className="atpos-auth-kicker">الأشخاص والصلاحيات</span>
          <h2>فريق واحد. حساب لكل شخص.</h2>
          <p>
            راجع طلبات التسجيل، وحدد الدور والفرع قبل السماح بالوصول إلى
            التشغيل.
          </p>
        </div>
        <button
          type="button"
          className="atpos-auth-button atpos-auth-button--secondary atpos-team-refresh"
          onClick={() => void team.refetch()}
          disabled={team.isFetching}
        >
          <RefreshCw
            size={16}
            className={team.isFetching ? "atpos-auth-spinner" : ""}
          />{" "}
          تحديث القائمة
        </button>
      </header>
      <div className="atpos-team-stats">
        <div>
          <span>
            <Users size={18} /> الحسابات المحلية
          </span>
          <strong>{rows.length.toLocaleString("ar-SA")}</strong>
        </div>
        <div>
          <span>
            <Clock3 size={18} /> بانتظار الاعتماد
          </span>
          <strong>{pending.toLocaleString("ar-SA")}</strong>
        </div>
        <div>
          <span>
            <ShieldCheck size={18} /> صلاحيتك
          </span>
          <strong className="atpos-team-role-stat">
            {accountRoleLabels[user.accountRole]}
          </strong>
        </div>
      </div>
      <AccountNotice>
        <strong>التسجيل لا يمنح وصولاً تلقائياً</strong>
        <span>
          الموظف ينشئ كلمة مروره بنفسه. تعتمد الإدارة حسابه ودوره وفرعه فقط، دون
          إنشاء كلمات مرور أو معرفة أسراره. تعيين مدير عام متاح للمالك وحده.
        </span>
      </AccountNotice>
      <div className="atpos-team-toolbar">
        <div
          className="atpos-team-tabs"
          role="group"
          aria-label="تصفية الحسابات"
        >
          <button
            type="button"
            aria-pressed={tab === "pending"}
            onClick={() => setTab("pending")}
          >
            طلبات التسجيل <span>{pending}</span>
          </button>
          <button
            type="button"
            aria-pressed={tab === "all"}
            onClick={() => setTab("all")}
          >
            كل الحسابات
          </button>
        </div>
        <label className="atpos-team-search">
          <Search size={18} />
          <span className="atpos-auth-sr-only">
            البحث عن حساب بالاسم أو اسم المستخدم أو البريد
          </span>
          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="ابحث بالاسم أو اسم المستخدم"
          />
        </label>
      </div>
      {team.error && (
        <AccountNotice tone="error">
          {accountErrorMessage(team.error)}
        </AccountNotice>
      )}
      {error && !confirmation && (
        <AccountNotice tone="error">{error}</AccountNotice>
      )}
      {message && <AccountNotice tone="success">{message}</AccountNotice>}
      {team.isPending ? (
        <div className="atpos-team-empty" role="status">
          <Loader2 size={26} className="atpos-auth-spinner" />
          <h3>جارٍ تحميل الحسابات…</h3>
        </div>
      ) : visible.length === 0 ? (
        <section className="atpos-team-empty">
          <span className="atpos-account-icon">
            <Users size={25} />
          </span>
          <h3>
            {search.trim()
              ? "لا توجد حسابات مطابقة"
              : tab === "pending"
                ? "لا توجد طلبات بانتظار الموافقة"
                : "لا توجد حسابات للعرض"}
          </h3>
          <p>
            {search.trim()
              ? "جرّب اسماً أو اسم مستخدم آخر."
              : "تظهر هنا الحسابات المسجلة فعلياً فقط؛ لا توجد بيانات تجريبية."}
          </p>
        </section>
      ) : (
        <div className="atpos-team-list">
          {visible.map(target => (
            <TeamAccountRow
              key={target.id}
              target={target}
              viewer={user}
              branches={branches}
              busy={busy}
              onApprove={(role, branchId) => {
                setError("");
                setConfirmation({ kind: "approve", target, role, branchId });
              }}
              onSuspend={() => {
                setError("");
                setConfirmation({ kind: "suspend", target });
              }}
            />
          ))}
        </div>
      )}
      <AlertDialog.Root
        open={Boolean(confirmation)}
        onOpenChange={open => {
          if (!open && !busy) {
            setConfirmation(null);
            setError("");
          }
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="atpos-account-dialog-overlay" />
          <AlertDialog.Content
            className="atpos-account-dialog"
            dir="rtl"
            lang="ar"
            onEscapeKeyDown={event => {
              if (busy) event.preventDefault();
            }}
          >
            <div className="atpos-account-icon">
              <ShieldCheck size={23} />
            </div>
            <AlertDialog.Title>
              {confirmation?.kind === "suspend"
                ? "تأكيد إيقاف الحساب"
                : "مراجعة اعتماد الحساب"}
            </AlertDialog.Title>
            <AlertDialog.Description>
              {confirmation?.kind === "suspend" ? (
                <>
                  سيُمنع{" "}
                  <strong>
                    {confirmation.target.name || confirmation.target.username}
                  </strong>{" "}
                  من الوصول إلى العمليات المحمية. لا تُحذف السجلات السابقة أو
                  العمليات المعلقة المحلية.
                </>
              ) : confirmation ? (
                <>
                  سيُعتمد حساب{" "}
                  <strong>
                    {confirmation.target.name || confirmation.target.username}
                  </strong>{" "}
                  بدور <strong>{accountRoleLabels[confirmation.role]}</strong>
                  {confirmation.branchId ? (
                    <>
                      {" "}
                      في{" "}
                      <strong>
                        {branches.find(
                          branch => branch.id === confirmation.branchId
                        )?.name || "الفرع المحدد"}
                      </strong>
                    </>
                  ) : (
                    " بصلاحية عامة وفق تحقق الخادم"
                  )}
                  . راجع الاختيار قبل المتابعة.
                </>
              ) : (
                ""
              )}
            </AlertDialog.Description>
            {error && <AccountNotice tone="error">{error}</AccountNotice>}
            <div className="atpos-account-dialog-actions">
              <AlertDialog.Cancel
                className="atpos-auth-button atpos-auth-button--secondary"
                disabled={busy}
              >
                إلغاء
              </AlertDialog.Cancel>
              <AlertDialog.Action
                className={`atpos-auth-button ${confirmation?.kind === "suspend" ? "atpos-auth-button--danger" : "atpos-auth-button--primary"}`}
                disabled={busy}
                onClick={event => {
                  event.preventDefault();
                  void apply();
                }}
              >
                {busy ? (
                  <>
                    <Loader2 size={16} className="atpos-auth-spinner" /> جارٍ
                    الحفظ…
                  </>
                ) : confirmation?.kind === "suspend" ? (
                  "تأكيد الإيقاف"
                ) : (
                  "اعتماد وحفظ الصلاحية"
                )}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}

function TeamAccountRow({
  target,
  viewer,
  branches,
  busy,
  onApprove,
  onSuspend,
}: {
  target: AccountUser;
  viewer: AccountUser;
  branches: TeamAccountsPageProps["branches"];
  busy: boolean;
  onApprove: (role: AssignableRole, branchId?: number) => void;
  onSuspend: () => void;
}) {
  const isOwner = viewer.accountRole === "owner";
  const canEdit =
    target.id !== viewer.id &&
    target.accountRole !== "owner" &&
    (isOwner || target.accountRole !== "general_manager");
  const [role, setRole] = useState<AssignableRole>(
    target.accountRole === "owner" ? "employee" : target.accountRole
  );
  const [branchId, setBranchId] = useState(
    target.branchId
      ? String(target.branchId)
      : target.branches?.[0]
        ? String(target.branches[0].branchId)
        : ""
  );
  const needsBranch = role !== "general_manager";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canEdit || busy || (needsBranch && !branchId)) return;
    onApprove(role, needsBranch ? Number(branchId) : undefined);
  };
  const roleId = `atpos-team-role-${target.id}`;
  const branchInputId = `atpos-team-branch-${target.id}`;
  return (
    <article className="atpos-team-row">
      <div className="atpos-team-person">
        <span className="atpos-team-avatar">
          <UserRound size={21} />
        </span>
        <div>
          <h3>
            {target.name || target.username}
            {target.id === viewer.id && <small>أنت</small>}
          </h3>
          <span className="atpos-team-username" dir="ltr">
            {target.username}
          </span>
          <span className="atpos-team-email" dir="ltr">
            {target.email || "بلا بريد مسجل"}
          </span>
        </div>
        <span
          className={`atpos-account-badge atpos-account-badge--${target.accountStatus}`}
        >
          {accountStateLabels[target.accountStatus]}
        </span>
      </div>
      <div className="atpos-team-current">
        <span>
          <ShieldCheck size={14} />
          {target.accountStatus === "pending"
            ? "بانتظار تحديد الصلاحية"
            : accountRoleLabels[target.accountRole]}
        </span>
        <span>
          {target.emailVerified ? (
            <>
              <Check size={14} /> بريد موثق
            </>
          ) : (
            "البريد غير موثق"
          )}
        </span>
        {target.branchName ? (
          <span>
            <Building2 size={14} />
            {target.branchName}
          </span>
        ) : (
          target.branches?.map(membership => (
            <span key={membership.branchId}>
              <Building2 size={14} />
              {branches.find(branch => branch.id === membership.branchId)
                ?.name || `فرع #${membership.branchId}`}
            </span>
          ))
        )}
      </div>
      {canEdit ? (
        <form className="atpos-team-assignment" onSubmit={submit}>
          <div className="atpos-auth-field">
            <label htmlFor={roleId}>الدور الوظيفي</label>
            <select
              id={roleId}
              value={role}
              onChange={event => setRole(event.target.value as AssignableRole)}
              disabled={busy}
            >
              <option value="employee">موظف</option>
              <option value="branch_manager">مدير فرع</option>
              {isOwner && <option value="general_manager">مدير عام</option>}
            </select>
          </div>
          <div className="atpos-auth-field">
            <label htmlFor={branchInputId}>
              الفرع {needsBranch ? "*" : "(صلاحية عامة)"}
            </label>
            <select
              id={branchInputId}
              value={needsBranch ? branchId : ""}
              onChange={event => setBranchId(event.target.value)}
              disabled={busy || !needsBranch}
              required={needsBranch}
            >
              <option value="">
                {needsBranch ? "اختر الفرع" : "جميع الفروع حسب الصلاحية"}
              </option>
              {needsBranch &&
                branches.map(branch => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="atpos-team-row-actions">
            <button
              className="atpos-auth-button atpos-auth-button--primary"
              type="submit"
              disabled={busy || (needsBranch && !branchId)}
            >
              <Check size={16} />
              {target.accountStatus === "pending"
                ? "مراجعة الاعتماد"
                : target.accountStatus === "suspended"
                  ? "مراجعة إعادة التفعيل"
                  : "مراجعة الصلاحية"}
            </button>
            {target.accountStatus === "active" && (
              <button
                className="atpos-auth-button atpos-auth-button--quiet-danger"
                type="button"
                onClick={onSuspend}
                disabled={busy}
              >
                إيقاف الحساب
              </button>
            )}
          </div>
          {needsBranch && !branches.length && (
            <p className="atpos-auth-hint">
              لا توجد فروع متاحة؛ أضف فرعاً فعلياً أولاً ثم اعتمد الحساب.
            </p>
          )}
        </form>
      ) : (
        <p className="atpos-team-protected">
          <ShieldCheck size={15} />
          {target.accountRole === "owner"
            ? "حساب المالك محمي ولا يمكن تعيين مالك آخر من هذه الشاشة."
            : target.id === viewer.id
              ? "لا يمكنك تغيير أو إيقاف حسابك من إدارة الفريق."
              : "تعديل حساب المدير العام متاح للمالك فقط."}
        </p>
      )}
    </article>
  );
}

export default TeamAccountsPage;
