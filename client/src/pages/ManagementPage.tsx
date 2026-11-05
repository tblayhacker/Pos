import type { BranchView } from "@/lib/types";
import { formatSar } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import VoiceCommandAssistant, {
  type AssistantFormDraft,
} from "@/components/VoiceCommandAssistant";
import {
  Archive,
  ArrowDownToLine,
  BadgeCheck,
  Building2,
  CircleAlert,
  CircleDollarSign,
  Clock3,
  DatabaseBackup,
  FileClock,
  KeyRound,
  Printer,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserPlus,
  Users,
  Wifi,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export default function ManagementPage({
  section,
  branch,
  branches,
  online,
  isAdmin,
  onBranchesChanged,
}: {
  section: string;
  branch: BranchView | undefined;
  branches: BranchView[];
  online: boolean;
  isAdmin: boolean;
  onBranchesChanged: () => void;
}) {
  if (section === "customers") return <CustomersPage online={online} />;
  if (section === "returns")
    return <ReturnsPage branch={branch} online={online} />;
  if (section === "branches")
    return (
      <BranchesPage
        branches={branches}
        isAdmin={isAdmin}
        onBranchesChanged={onBranchesChanged}
      />
    );
  if (section === "backups")
    return <BackupsPage isAdmin={isAdmin} online={online} />;
  return <SettingsPage isAdmin={isAdmin} online={online} />;
}

function CustomersPage({ online }: { online: boolean }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [identityNumber, setIdentityNumber] = useState("");
  const [kind, setKind] = useState<"customer" | "supplier">("customer");
  const [search, setSearch] = useState("");
  const list = trpc.customers.list.useQuery(
    { limit: 100 },
    { enabled: online, retry: false }
  );
  const create = trpc.customers.create.useMutation();
  const rows = useMemo(
    () =>
      (list.data ?? []).filter(item =>
        `${item.name} ${item.phone ?? ""}`
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      ),
    [list.data, search]
  );

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await create.mutateAsync({
        name: name.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(identityNumber.trim()
          ? { identityNumber: identityNumber.trim() }
          : {}),
        kind,
      });
      await list.refetch();
      toast.success("تم تسجيل العميل");
      setOpen(false);
      setName("");
      setPhone("");
      setIdentityNumber("");
      setKind("customer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل العميل");
    }
  };

  const applyCustomerDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    if (fields.name) setName(fields.name);
    if (fields.phone) setPhone(fields.phone);
    if (fields.identityNumber) setIdentityNumber(fields.identityNumber);
    if (fields.customerKind) setKind(fields.customerKind);
    toast.info("نُقلت المعلومات المتعرّف عليها إلى الحقول؛ راجعها ثم احفظ السجل بنفسك.");
  };

  return (
    <div>
      <div className="page-heading">
        <div>
          <h2>العملاء والموردون</h2>
          <p>
            يُستخدم سجل العميل لتسريع عمليات الشراء والبيع، وتُخفى الهوية من
            القوائم.
          </p>
        </div>
        <button
          className="button primary"
          onClick={() => setOpen(true)}
          disabled={!online}
        >
          <UserPlus size={15} /> إضافة سجل
        </button>
      </div>
      {!online && (
        <div className="notice warning" style={{ marginBottom: 14 }}>
          <Wifi size={16} />
          <div>
            <strong>إضافة العميل تحتاج اتصالاً حالياً</strong>لا تحفظ المنصة
            بيانات الهوية الحساسة في طابور محلي غير متزامن.
          </div>
        </div>
      )}
      <div className="filters-row">
        <label className="search-field" style={{ width: "min(360px,80vw)" }}>
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="بحث بالاسم أو رقم الهاتف"
          />
        </label>
        <span className="tag neutral">
          {rows.length.toLocaleString("ar-SA")} سجل
        </span>
      </div>
      {list.error && online ? (
        <div className="error-inline">{list.error.message}</div>
      ) : rows.length === 0 ? (
        <section className="panel empty-state">
          <div>
            <div className="empty-state-icon">
              <Users size={20} />
            </div>
            <strong>لا توجد سجلات عملاء</strong>
            <p>
              لن يتم استيراد بيانات قائمة؛ أضف سجلات جديدة عند الحاجة وبعد
              التحقق من العميل.
            </p>
          </div>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>الاسم</th>
                <th>رقم الهاتف</th>
                <th>النوع</th>
                <th>بيانات الهوية</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(customer => (
                <tr key={customer.id}>
                  <td>{customer.name}</td>
                  <td dir="ltr">{customer.phone || "—"}</td>
                  <td>
                    <span className="tag info">
                      {customer.kind === "supplier" ? "مورد" : "عميل"}
                    </span>
                  </td>
                  <td>
                    <span className="tag neutral">محفوظة بشكل محمي</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <Modal
          title="إضافة سجل عميل / مورد"
          subtitle="يتم تشفير رقم الهوية على الخادم عند حفظه."
          onClose={() => setOpen(false)}
        >
          <form onSubmit={save}>
            <VoiceCommandAssistant
              formKind="customer"
              disabled={!online}
              onApply={applyCustomerDraft}
            />
            <div className="form-grid">
              <Field label="الاسم" required>
                <input
                  autoFocus
                  value={name}
                  onChange={event => setName(event.target.value)}
                  required
                  maxLength={160}
                />
              </Field>
              <Field label="النوع" required>
                <select
                  value={kind}
                  onChange={event => setKind(event.target.value as typeof kind)}
                >
                  <option value="customer">عميل</option>
                  <option value="supplier">مورد</option>
                </select>
              </Field>
              <Field label="رقم الهاتف">
                <input
                  value={phone}
                  onChange={event => setPhone(event.target.value)}
                  dir="ltr"
                  inputMode="tel"
                  maxLength={32}
                />
              </Field>
              <Field label="رقم الهوية (اختياري)">
                <input
                  value={identityNumber}
                  onChange={event => setIdentityNumber(event.target.value)}
                  autoComplete="off"
                  maxLength={64}
                />
              </Field>
            </div>
            <div className="notice" style={{ marginTop: 12 }}>
              <Shield size={15} />
              <div>
                يُطلب رقم الهوية فقط عند الحاجة، ولا يظهر في نتائج البحث أو
                القوائم.
              </div>
            </div>
            <div className="modal-actions">
              <button
                className="button primary"
                type="submit"
                disabled={create.isPending || !name.trim()}
              >
                {create.isPending ? "جارٍ الحفظ…" : "حفظ السجل"}
              </button>
              <button
                className="button"
                type="button"
                onClick={() => setOpen(false)}
              >
                إلغاء
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function ReturnsPage({
  branch,
  online,
}: {
  branch: BranchView | undefined;
  online: boolean;
}) {
  const [saleId, setSaleId] = useState("");
  const [imei, setImei] = useState("");
  const [reason, setReason] = useState("");
  const [disposition, setDisposition] = useState<
    "restock" | "repair" | "damaged"
  >("restock");
  const sales = trpc.sales.list.useQuery(
    { branchId: branch?.id, limit: 100 },
    { enabled: Boolean(branch && online), retry: false }
  );
  const returns = trpc.salesReturns.list.useQuery(
    { branchId: branch?.id },
    { enabled: Boolean(branch && online), retry: false }
  );
  const record = trpc.salesReturns.return.useMutation();
  const api = trpc.useUtils();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!saleId || !/^\d{15}$/.test(imei.trim()) || !reason.trim()) {
      toast.error("أدخل رقم الفاتورة وIMEI كاملاً وسبب الإرجاع");
      return;
    }
    try {
      await record.mutateAsync({
        saleId: Number(saleId),
        imei: imei.trim(),
        reason: reason.trim(),
        disposition,
      });
      await Promise.all([
        sales.refetch(),
        returns.refetch(),
        api.inventory.list.invalidate(),
      ]);
      toast.success("سُجل طلب الإرجاع وحُفظ في سجل التدقيق");
      setImei("");
      setReason("");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "تعذر تسجيل الإرجاع؛ قد لا تكون لديك الصلاحية"
      );
    }
  };

  if (!branch)
    return (
      <Empty
        title="اختر فرعاً"
        text="المرتجع مرتبط بفاتورة وجهاز في فرع محدد."
        icon={<ArrowDownToLine size={20} />}
      />
    );
  return (
    <div>
      <div className="page-heading">
        <div>
          <h2>المرتجعات</h2>
          <p>
            إرجاع مخزني يتطلب مديراً وفاتورة وIMEI وسبباً. لا ينفذ رد أموال لدى
            أي مزود.
          </p>
        </div>
        <span className="tag warn">
          <ShieldCheck size={12} /> للمدراء المخولين فقط
        </span>
      </div>
      {!online && (
        <div className="notice warning" style={{ marginBottom: 14 }}>
          <Wifi size={16} />
          <div>
            <strong>المرتجعات غير متاحة دون اتصال</strong>تتطلب هذه العملية
            تحققاً مركزياً وصلاحية مدير.
          </div>
        </div>
      )}
      <div className="notice warning" style={{ marginBottom: 18 }}>
        <ShieldCheck size={17} />
        <div>
          <strong>التسوية المالية منفصلة</strong>هذا المسار يسجل إرجاع الجهاز
          فقط؛ لا يرد مبالغ للعميل أو لمزود الدفع. إرجاع فواتير الاستبدال غير
          متاح حتى تنفيذ تسوية المبلغ ورصيد الجهاز المستلم.
        </div>
      </div>
      <div className="management-two-col">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3>تسجيل مرتجع</h3>
              <p>اختر الفاتورة ثم أدخل IMEI للجهاز الذي عاد فعلياً.</p>
            </div>
          </div>
          <form onSubmit={submit}>
            <div className="form-grid">
              <Field label="الفاتورة الأصلية" required full>
                <select
                  value={saleId}
                  onChange={event => setSaleId(event.target.value)}
                  required
                >
                  <option value="">اختر فاتورة</option>
                  {(sales.data ?? [])
                    .filter(item => item.status === "completed")
                    .map(item => (
                      <option key={item.id} value={item.id}>
                        #{item.id} · {formatSar(item.totalHalala)} ·{" "}
                        {new Intl.DateTimeFormat("ar-SA", {
                          dateStyle: "short",
                        }).format(new Date(item.soldAt))}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="IMEI" required full>
                <input
                  dir="ltr"
                  inputMode="numeric"
                  value={imei}
                  onChange={event =>
                    setImei(event.target.value.replace(/\D/g, "").slice(0, 15))
                  }
                  placeholder="15 رقماً"
                  required
                />
              </Field>
              <Field label="مصير الجهاز" required full>
                <select
                  value={disposition}
                  onChange={event =>
                    setDisposition(event.target.value as typeof disposition)
                  }
                >
                  <option value="restock">إرجاع إلى المخزون</option>
                  <option value="repair">تحويل إلى الصيانة</option>
                  <option value="damaged">تصنيف تالف</option>
                </select>
              </Field>
              <Field label="سبب الإرجاع" required full>
                <textarea
                  rows={3}
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  placeholder="اكتب سبب الإرجاع"
                  required
                  maxLength={1000}
                />
              </Field>
            </div>
            <div className="modal-actions">
              <button
                className="button primary"
                type="submit"
                disabled={!online || record.isPending}
              >
                {record.isPending ? "جارٍ التسجيل…" : "تسجيل المرتجع"}
              </button>
            </div>
          </form>
        </section>
        <section className="settings-card">
          <h3>
            <Clock3
              size={15}
              style={{ verticalAlign: "middle", marginLeft: 5 }}
            />{" "}
            سجل الإرجاعات
          </h3>
          <p>العمليات المسجلة في الفرع المختار.</p>
          {returns.error ? (
            <div className="error-inline">{returns.error.message}</div>
          ) : (returns.data ?? []).length === 0 ? (
            <div className="form-hint">لا توجد مرتجعات مسجلة.</div>
          ) : (
            <div className="purchase-history">
              {returns.data?.map(item => (
                <div className="history-row" key={item.id}>
                  <span className="history-icon">
                    <ArrowDownToLine size={15} />
                  </span>
                  <div>
                    <b>فاتورة #{item.saleId}</b>
                    <small>
                      <span className="imei">{item.imei}</span> ·{" "}
                      {item.disposition === "restock"
                        ? "إلى المخزون"
                        : item.disposition === "repair"
                          ? "صيانة"
                          : "تالف"}
                    </small>
                  </div>
                  <strong>
                    {new Intl.DateTimeFormat("ar-SA", {
                      dateStyle: "short",
                    }).format(new Date(item.createdAt))}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function BranchesPage({
  branches,
  isAdmin,
  onBranchesChanged,
}: {
  branches: BranchView[];
  isAdmin: boolean;
  onBranchesChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [city, setCity] = useState("");
  const create = trpc.branches.create.useMutation();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await create.mutateAsync({
        name: name.trim(),
        code: code.trim().toUpperCase(),
        ...(city.trim() ? { city: city.trim() } : {}),
      });
      onBranchesChanged();
      toast.success("تمت إضافة الفرع");
      setName("");
      setCode("");
      setCity("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إضافة الفرع");
    }
  };
  if (!isAdmin)
    return (
      <Empty
        title="صلاحية مدير النظام مطلوبة"
        text="إعداد الفروع متاح للحسابات الإدارية فقط."
        icon={<Shield size={20} />}
      />
    );
  return (
    <div>
      <div className="page-heading">
        <div>
          <h2>الفروع</h2>
          <p>
            تهيئة ثلاثة فروع كحد أعلى. أدخل أسماء الفروع الحقيقية؛ لا تُنشأ
            بيانات تجريبية.
          </p>
        </div>
        <span className="tag info">{branches.length} / 3 فروع</span>
      </div>
      <div className="management-two-col">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h3>إضافة فرع</h3>
              <p>الكود يُستخدم كمعرّف داخلي ثابت.</p>
            </div>
          </div>
          {branches.length >= 3 ? (
            <div className="notice">
              <BadgeCheck size={16} />
              <div>
                تم إعداد الحد الأعلى من الفروع. لإعادة الهيكلة يلزم مسار إدارة
                مخصص يحافظ على سجل العمليات.
              </div>
            </div>
          ) : (
            <form onSubmit={submit}>
              <div className="form-grid">
                <Field label="اسم الفرع" required full>
                  <input
                    value={name}
                    onChange={event => setName(event.target.value)}
                    placeholder="مثال: فرع الرياض"
                    required
                    maxLength={120}
                  />
                </Field>
                <Field label="كود الفرع" required>
                  <input
                    value={code}
                    onChange={event =>
                      setCode(
                        event.target.value
                          .replace(/[^a-zA-Z0-9_-]/g, "")
                          .slice(0, 32)
                      )
                    }
                    placeholder="RIY-01"
                    required
                    maxLength={32}
                    dir="ltr"
                  />
                </Field>
                <Field label="المدينة">
                  <input
                    value={city}
                    onChange={event => setCity(event.target.value)}
                    placeholder="اختياري"
                    maxLength={100}
                  />
                </Field>
              </div>
              <div className="modal-actions">
                <button
                  className="button primary"
                  type="submit"
                  disabled={create.isPending || !name.trim() || !code.trim()}
                >
                  {create.isPending ? "جارٍ الإضافة…" : "إضافة الفرع"}
                </button>
              </div>
            </form>
          )}
        </section>
        <section className="settings-card">
          <h3>
            <Building2
              size={15}
              style={{ verticalAlign: "middle", marginLeft: 5 }}
            />{" "}
            الفروع المهيأة
          </h3>
          <p>عدد الفروع: {branches.length}</p>
          {branches.length === 0 ? (
            <div className="form-hint">لم يُضف أي فرع بعد.</div>
          ) : (
            <div className="branch-list">
              {branches.map(item => (
                <div className="branch-row" key={item.id}>
                  <div className="branch-info">
                    <div className="branch-badge">{item.code.slice(0, 3)}</div>
                    <div>
                      <strong>{item.name}</strong>
                      <span>
                        {item.city || "المدينة غير محددة"} · {item.code}
                      </span>
                    </div>
                  </div>
                  <span className="tag good">مفعّل</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function BackupsPage({
  isAdmin,
  online,
}: {
  isAdmin: boolean;
  online: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const api = trpc.useUtils();
  const [exporting, setExporting] = useState(false);
  const restoreMutation = trpc.backup.restore.useMutation();
  type BackupFile = Parameters<typeof restoreMutation.mutateAsync>[0]["backup"];
  const [restoreBackup, setRestoreBackup] = useState<BackupFile | null>(null);
  const [restoreFileName, setRestoreFileName] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  if (!isAdmin)
    return (
      <Empty
        title="النسخ الاحتياطي يتطلب مالك المنشأة"
        text="تصدير البيانات وحفظها مسؤولية الحساب الإداري فقط."
        icon={<Shield size={20} />}
      />
    );
  const exportBackup = async () => {
    setExporting(true);
    try {
      const backup = await api.backup.export.fetch();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `atpos-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success("تم تنزيل نسخة البيانات");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تنزيل النسخة");
    } finally {
      setExporting(false);
    }
  };
  const chooseRestoreFile = () => inputRef.current?.click();
  const readBackupFile = async (file: File) => {
    if (file.size > 45 * 1024 * 1024) {
      toast.error("حجم النسخة يتجاوز الحد المسموح (45 ميغابايت)");
      return;
    }
    try {
      const parsed = JSON.parse(await file.text()) as BackupFile;
      if (
        ![1, 2, 3].includes(parsed.version) ||
        !parsed.data ||
        typeof parsed.exportedAt !== "string"
      )
        throw new Error(
          "صيغة النسخة غير متوافقة؛ استخدم نسخة صادرة من A.T POS."
        );
      setRestoreBackup(parsed);
      setRestoreFileName(file.name);
      setConfirmPhrase("");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "تعذرت قراءة ملف النسخة"
      );
    }
  };
  const restoreNow = async () => {
    if (!restoreBackup || confirmPhrase !== "استعادة نسخة النظام") {
      toast.error("اكتب عبارة التأكيد كما هي تماماً");
      return;
    }
    try {
      const result = await restoreMutation.mutateAsync({
        backup: restoreBackup,
        confirmPhrase: "استعادة نسخة النظام",
      });
      toast.success(
        `تمت الاستعادة. عدد السجلات: ${Object.values(result.counts)
          .reduce((sum, count) => sum + count, 0)
          .toLocaleString("ar-SA")}`
      );
      setRestoreBackup(null);
      setRestoreFileName("");
      setConfirmPhrase("");
      window.setTimeout(() => window.location.reload(), 900);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "فشلت الاستعادة؛ لم يتم استبدال البيانات"
      );
    }
  };

  return (
    <div>
      <div className="page-heading">
        <div>
          <h2>النسخ الاحتياطي واستعادة البيانات</h2>
          <p>
            نسخة JSON يدوية من بيانات النطاق، دون حسابات الدخول أو مفاتيح API.
          </p>
        </div>
        <span className="tag info">مالك المنشأة</span>
      </div>
      <div className="backup-grid">
        <section className="settings-card backup-card">
          <div className="backup-icon">
            <DatabaseBackup size={20} />
          </div>
          <h3>تنزيل نسخة احتياطية</h3>
          <p>
            تصدير بيانات الفروع والمخزون والعملاء والفواتير والمدفوعات
            والمرتجعات وحركات الأجهزة والصندوق والتقفيلات وبصمات المزامنة وسجل
            التدقيق. احفظ الملف في مكان آمن ومشفّر خارج هذا الجهاز.
          </p>
          <div className="settings-line">
            <div>
              <strong>تصدير أحدث البيانات</strong>
              <span>نسخة يدوية حسب الطلب</span>
            </div>
            <button
              className="button primary small"
              onClick={() => void exportBackup()}
              disabled={!online || exporting}
            >
              {exporting ? (
                "جارٍ التصدير…"
              ) : (
                <>
                  <ArrowDownToLine size={13} /> تنزيل النسخة
                </>
              )}
            </button>
          </div>
        </section>
        <section className="settings-card backup-card">
          <div className="backup-icon restore">
            <RefreshCw size={20} />
          </div>
          <h3>استعادة نسخة</h3>
          <p>
            أوقف عمليات الفروع والمزامنة أولاً قبل الاستعادة. الاستعادة تستبدل
            بيانات التشغيل الحالية، ولذلك تتطلب تأكيداً صريحاً وتحققاً من
            الصلاحيات. حسابات الدخول لا تُستبدل.
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void readBackupFile(file);
            }}
          />
          <div className="settings-line">
            <div>
              <strong>ملف النسخة</strong>
              <span>{restoreFileName || "اختر ملف JSON صادر من النظام"}</span>
            </div>
            <button
              className="button small"
              onClick={chooseRestoreFile}
              disabled={!online || restoreMutation.isPending}
            >
              <Archive size={13} /> اختيار ملف
            </button>
          </div>
          {restoreBackup && (
            <>
              <div className="notice warning" style={{ marginTop: 12 }}>
                <CircleAlert size={16} />
                <div>
                  <strong>سيتم استبدال بيانات التشغيل الحالية</strong>تمت قراءة
                  نسخة إصدار {restoreBackup.version}. سيتحقق الخادم من السجلات
                  والعلاقات قبل إجراء أي حذف.
                </div>
              </div>
              <div className="form-field" style={{ marginTop: 11 }}>
                <label>للتأكيد اكتب: استعادة نسخة النظام</label>
                <input
                  value={confirmPhrase}
                  onChange={event => setConfirmPhrase(event.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="modal-actions">
                <button
                  className="button danger-button"
                  onClick={() => void restoreNow()}
                  disabled={
                    !online ||
                    confirmPhrase !== "استعادة نسخة النظام" ||
                    restoreMutation.isPending
                  }
                >
                  {restoreMutation.isPending
                    ? "جارٍ التحقق والاستعادة…"
                    : "استعادة واستبدال البيانات"}
                </button>
                <button
                  className="button"
                  onClick={() => {
                    setRestoreBackup(null);
                    setRestoreFileName("");
                    setConfirmPhrase("");
                  }}
                >
                  إلغاء
                </button>
              </div>
            </>
          )}
          {!restoreBackup && (
            <div className="form-hint" style={{ marginTop: 10 }}>
              لا تُرفع النسخة إلى الخادم حتى تضغط زر الاستعادة وتكتب عبارة
              التأكيد كاملة.
            </div>
          )}
        </section>
      </div>
      <div className="notice warning" style={{ marginTop: 14 }}>
        <CircleAlert size={16} />
        <div>
          <strong>تنبيه تشغيل</strong>التصدير الحالي يدوي، وليس نسخة تلقائية
          مجدولة. خزّن الملف خارج الخادم. ملفات النسخ القديمة التي تتضمن أرقام
          هوية غير مشفرة تُرفض لحماية البيانات.
        </div>
      </div>
      <div className="form-hint" style={{ marginTop: 12 }}>
        حالة الاتصال: {online ? "متصل" : "دون اتصال"}. يلزم اتصال لقراءة النسخة
        أو استعادتها.
      </div>
    </div>
  );
}

function SettingsPage({
  isAdmin,
  online,
}: {
  isAdmin: boolean;
  online: boolean;
}) {
  const [testPrint, setTestPrint] = useState(false);
  return (
    <div>
      <div className="page-heading">
        <div>
          <h2>إعدادات النظام والتكاملات</h2>
          <p>
            العناصر الخارجية تعرض الحالة بوضوح إلى حين استكمال بيانات الاعتماد
            والاختبار.
          </p>
        </div>
        <span className={`tag ${online ? "good" : "warn"}`}>
          {online ? "متصل" : "دون اتصال"}
        </span>
      </div>
      <div className="settings-grid">
        <section className="settings-card">
          <div className="settings-title">
            <KeyRound size={18} />
            <div>
              <h3>الفوترة الإلكترونية — ZATCA</h3>
              <p>إعداد تكامل الفوترة السعودية والاختبار حسب مرحلة المنشأة.</p>
            </div>
            <span className="tag warn">غير مهيأ</span>
          </div>
          <div className="notice warning">
            <CircleAlert size={15} />
            <div>
              <strong>لا ترسل هذه النسخة فواتير إلى ZATCA</strong>يلزم تحديد
              مرحلة التكامل وإدخال بيانات المنشأة والشهادات عبر مخزن أسرار آمن،
              ثم اختبار موافقات ورفض الفواتير قبل الإنتاج.
            </div>
          </div>
          <div className="settings-line">
            <div>
              <strong>حالة الاتصال</strong>
              <span>لا توجد شهادات أو مفاتيح مُضافة</span>
            </div>
            <span className="tag neutral">غير متصل</span>
          </div>
        </section>
        <section className="settings-card">
          <div className="settings-title">
            <CircleDollarSign size={18} />
            <div>
              <h3>مزودات الدفع</h3>
              <p>مدى، فيزا، تابي، تمارا، إمكان والتحويل البنكي.</p>
            </div>
            <span className="tag warn">غير مهيأ</span>
          </div>
          <div className="payment-method-tags">
            {["مدى", "فيزا", "تابي", "تمارا", "إمكان", "تحويل بنكي"].map(
              name => (
                <span key={name} className="tag neutral">
                  {name}
                </span>
              )
            )}
          </div>
          <div className="settings-line">
            <div>
              <strong>مفاتيح المزود</strong>
              <span>لا تحفظ المفاتيح في الشاشة أو داخل المتصفح</span>
            </div>
            <span className="tag neutral">لم تُضف</span>
          </div>
        </section>
        <section className="settings-card">
          <div className="settings-title">
            <Printer size={18} />
            <div>
              <h3>الطباعة الحرارية</h3>
              <p>إعدادات نقطة البيع لهذا الجهاز.</p>
            </div>
          </div>
          <div className="device-printer">
            <b>CN710-UEB</b>
            <span>80 مم · ESC/POS · قاطع تلقائي</span>
            <span>USB · Ethernet · Bluetooth</span>
          </div>
          <div className="settings-line">
            <div>
              <strong>طباعة تجريبية</strong>
              <span>تفتح نافذة طباعة المتصفح فقط</span>
            </div>
            <button
              className="button small"
              onClick={() => {
                setTestPrint(true);
                window.setTimeout(() => window.print(), 100);
              }}
            >
              <Printer size={13} /> اختبار
            </button>
          </div>
          {testPrint && (
            <div className="printer-test-print" id="printer-test">
              اختبار الطباعة · CN710-UEB · عرض 80 مم
            </div>
          )}
          <div className="form-hint">
            لم يتم تنفيذ اتصال مباشر بالقاطع التلقائي عبر ESC/POS؛ يحتاج ذلك إلى
            اختبار مكتبة الربط على جهاز نقطة البيع الفعلي.
          </div>
        </section>
        <section className="settings-card">
          <div className="settings-title">
            <FileClock size={18} />
            <div>
              <h3>الذكاء الاصطناعي</h3>
              <p>
                المساعدة الصوتية/الكتابية يجب ألا تعتمد أي عملية دون موافقة.
              </p>
            </div>
            <span className="tag info">مساعد اقتراحي</span>
          </div>
          <div className="notice">
            <Shield size={15} />
            <div>
              <strong>مراجعة بشرية لازمة</strong>أي قراءة IMEI أو أمر صوتي يجب
              أن يظهر للمراجعة قبل البيع أو الشراء. لا تُرسل معلومات هوية إلى
              مزود خارجي.
            </div>
          </div>
          <div className="settings-line">
            <div>
              <strong>تحويل الصوت العربي</strong>
              <span>الصوت والنص متاحان من شاشة البيع والشراء؛ يلزم اتصال</span>
            </div>
            <span className="tag neutral">متاح في نقطة البيع والشراء</span>
          </div>
        </section>
      </div>
      {!isAdmin && (
        <div className="form-hint" style={{ marginTop: 12 }}>
          بعض إعدادات التكامل متاحة للقراءة فقط؛ يلزم مدير النظام لإدارة بيانات
          الربط.
        </div>
      )}
    </div>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <section className="modal">
        <div className="modal-header">
          <div>
            <h3>{title}</h3>
            <p>{subtitle}</p>
          </div>
          <button className="close-btn" onClick={onClose} aria-label="إغلاق">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}
function Field({
  label,
  children,
  required = false,
  full = false,
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  full?: boolean;
}) {
  return (
    <div className={`form-field ${full ? "full" : ""}`}>
      <label>
        {label}
        {required && <span className="required-mark"> *</span>}
      </label>
      {children}
    </div>
  );
}
function Empty({
  title,
  text,
  icon,
}: {
  title: string;
  text: string;
  icon: React.ReactNode;
}) {
  return (
    <section className="panel empty-state">
      <div>
        <div className="empty-state-icon">{icon}</div>
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
    </section>
  );
}
