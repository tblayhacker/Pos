import ImeiCameraScanner from "@/components/ImeiCameraScanner";
import VoiceCommandAssistant, {
  type AssistantFormDraft,
} from "@/components/VoiceCommandAssistant";
import { enqueue, readQueue, readSnapshot } from "@/lib/offlineQueue";
import { formatSar, parseHalala } from "@/lib/money";
import { queuedOperationHasImei } from "@/lib/imei";
import { trpc } from "@/lib/trpc";
import type { BranchView } from "@/lib/types";
import { AlertTriangle, Camera, Check, CheckCircle2, ClipboardList, History, Search, Smartphone, UserRoundPlus, WalletCards, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import "./purchase.css";

type PaymentMethod = "cash" | "card" | "bank_transfer" | "other";
type DeviceCondition = "new" | "used";
type PurchaseForm = {
  personName: string;
  identityNumber: string;
  imei: string;
  company: string;
  model: string;
  color: string;
  capacity: string;
  condition: DeviceCondition;
  cost: string;
  paymentMethod: PaymentMethod;
  purchasedAt: string;
};
type PurchasePayload = {
  transactionId: string;
  branchId: number;
  personName: string;
  identityNumber: string;
  purchasedAt: Date;
  imei: string;
  company: string;
  model: string;
  color: string;
  capacity: string;
  condition: DeviceCondition;
  costHalala: number;
  paymentMethod: PaymentMethod;
  status: "completed" | "pending_sync";
};
type PurchaseSuccess = Pick<PurchasePayload, "company" | "model" | "imei" | "costHalala"> & { queued: boolean };
type OfflineSnapshotDevice = { imei?: string | null };

const companySuggestions = [
  "Apple", "Samsung", "Google", "Xiaomi", "Huawei", "Oppo", "OnePlus", "vivo", "Nokia", "Honor",
  "Motorola", "Sony", "Nothing", "realme", "Tecno", "Infinix", "ZTE", "Asus", "Lenovo",
];

const arabicDigitMap: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  "٫": ".", "٬": "",
};

function normalizeArabicDigits(value: string) {
  return value.replace(/[٠-٩۰-۹٫٬]/g, character => arabicDigitMap[character] ?? character);
}

function cleanImei(value: unknown) {
  return normalizeArabicDigits(typeof value === "string" ? value : "").replace(/\D/g, "").slice(0, 15);
}

function localDateTimeValue(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function blankPurchase(): PurchaseForm {
  return {
    personName: "", identityNumber: "", imei: "", company: "", model: "", color: "", capacity: "",
    condition: "used", cost: "", paymentMethod: "cash", purchasedAt: localDateTimeValue(),
  };
}

export default function PurchasesPage({ ownerId, branch, online, onQueueChange }: { ownerId: number; branch: BranchView | undefined; online: boolean; onQueueChange: () => void }) {
  const [, setLocation] = useLocation();
  const [form, setForm] = useState<PurchaseForm>(blankPurchase);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [voiceSuffix, setVoiceSuffix] = useState("");
  const [reviewPurchase, setReviewPurchase] = useState<PurchasePayload | null>(null);
  const [success, setSuccess] = useState<PurchaseSuccess | null>(null);
  const [customerLookup, setCustomerLookup] = useState("");
  const [selectedCustomerName, setSelectedCustomerName] = useState<string | null>(null);
  const createPurchase = trpc.purchases.create.useMutation();
  const purchaseHistory = trpc.purchases.list.useQuery({ branchId: branch?.id, limit: 50 }, { enabled: Boolean(branch && online), retry: false });
  const customers = trpc.customers.list.useQuery({ limit: 100 }, { enabled: online, retry: false, staleTime: 60_000 });
  const api = trpc.useUtils();

  useEffect(() => {
    const dirty = !success && [form.personName, form.identityNumber, form.imei, form.company, form.model, form.color, form.capacity, form.cost].some(value => value.trim());
    window.dispatchEvent(new CustomEvent("branchpos-draft", { detail: dirty }));
    return () => { window.dispatchEvent(new CustomEvent("branchpos-draft", { detail: false })); };
  }, [form, success]);

  const customerMatches = useMemo(() => {
    const needle = customerLookup.trim().toLocaleLowerCase("ar-SA");
    if (needle.length < 2) return [];
    return (customers.data ?? []).filter(customer => customer.name.toLocaleLowerCase("ar-SA").includes(needle)).slice(0, 5);
  }, [customerLookup, customers.data]);

  const update = <Key extends keyof PurchaseForm>(key: Key, value: PurchaseForm[Key]) => {
    setForm(current => ({ ...current, [key]: value }));
  };

  const resetDraft = () => {
    setForm(blankPurchase());
    setVoiceSuffix("");
    setCustomerLookup("");
    setSelectedCustomerName(null);
    setReviewPurchase(null);
  };

  const updatePersonName = (value: string) => {
    update("personName", value);
    if (selectedCustomerName && value !== selectedCustomerName) setSelectedCustomerName(null);
  };

  const applyPurchaseDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    const purchasePaymentMethods: Record<string, PaymentMethod> = {
      cash: "cash",
      card: "card",
      mada_model: "card",
      bank_transfer: "bank_transfer",
      other: "other",
    };
    const purchaseMethod = fields.paymentMethod
      ? purchasePaymentMethods[fields.paymentMethod]
      : undefined;
    setForm(current => {
      const next = { ...current };
      if (fields.name) next.personName = fields.name;
      if (fields.identityNumber) next.identityNumber = fields.identityNumber;
      if (fields.imei) next.imei = cleanImei(fields.imei);
      if (fields.company) next.company = fields.company;
      if (fields.model) next.model = fields.model;
      if (fields.color) next.color = fields.color;
      if (fields.capacity) next.capacity = fields.capacity;
      if (fields.condition) next.condition = fields.condition;
      if (fields.amountRiyal !== null && fields.amountRiyal > 0)
        next.cost = fields.amountRiyal.toFixed(2);
      if (purchaseMethod) next.paymentMethod = purchaseMethod;
      if (fields.purchasedAt) {
        const time = current.purchasedAt.split("T")[1] ?? "00:00";
        next.purchasedAt = fields.purchasedAt.includes("T")
          ? fields.purchasedAt
          : `${fields.purchasedAt}T${time}`;
      }
      return next;
    });
    if (fields.name) setSelectedCustomerName(null);
    if (!fields.imei && fields.imeiLast4) setVoiceSuffix(fields.imeiLast4);
    else if (fields.imei) setVoiceSuffix("");
    if (fields.paymentMethod && !purchaseMethod) {
      toast.warning("وسيلة الدفع المقروءة غير متاحة في نموذج الشراء؛ اختر طريقة معتمدة يدوياً.");
    } else if (
      fields.purchasedAt &&
      !fields.purchasedAt.includes("T")
    ) {
      toast.warning("تم التعرف على تاريخ الشراء فقط؛ بقي الوقت الظاهر في الحقل، راجعه أو عدّله.");
    } else {
      toast.info("نُقلت الحقول المتعرّف عليها إلى مسودة الشراء؛ راجعها وأكمل الناقص قبل الاعتماد.");
    }
  };

  const buildPayload = (): PurchasePayload | null => {
    if (!branch || ownerId <= 0) {
      toast.error("تعذر تحديد المستخدم أو الفرع لهذه العملية.");
      return null;
    }
    const personName = form.personName.trim();
    const identityNumber = normalizeArabicDigits(form.identityNumber).trim();
    const imei = cleanImei(form.imei);
    const company = form.company.trim();
    const model = form.model.trim();
    const color = form.color.trim();
    const capacity = form.capacity.trim();
    const costHalala = parseHalala(normalizeArabicDigits(form.cost));
    const purchasedAt = new Date(form.purchasedAt);

    if (!personName || !identityNumber || !form.purchasedAt || !company || !model || !color || !capacity || !form.condition || !form.paymentMethod) {
      toast.error("أكمل جميع الحقول الإلزامية قبل المراجعة.");
      return null;
    }
    if (Number.isNaN(purchasedAt.getTime())) {
      toast.error("أدخل تاريخ ووقت شراء صحيحين.");
      return null;
    }
    if (!/^\d{15}$/.test(imei)) {
      toast.error("يجب إدخال IMEI مكوّن من 15 رقماً.");
      return null;
    }
    if (costHalala === null || costHalala <= 0) {
      toast.error("أدخل تكلفة شراء صحيحة بالريال السعودي.");
      return null;
    }

    return {
      transactionId: crypto.randomUUID(), branchId: branch.id, personName, identityNumber, purchasedAt, imei,
      company, model, color, capacity, condition: form.condition, costHalala, paymentMethod: form.paymentMethod,
      status: online ? "completed" : "pending_sync",
    };
  };

  const hasKnownOfflineDuplicate = async (imei: string) => {
    if (!branch) return false;
    const [operations, snapshot] = await Promise.all([
      readQueue(ownerId, true),
      readSnapshot<OfflineSnapshotDevice[]>(ownerId, branch.id),
    ]);
    const queuedDuplicate = operations.some(operation => queuedOperationHasImei(operation.kind, operation.payload, imei));
    const snapshotDuplicate = Array.isArray(snapshot) && snapshot.some(device => cleanImei(device.imei) === imei);
    return queuedDuplicate || snapshotDuplicate;
  };

  const openReview = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = buildPayload();
    if (!payload) return;

    if (!online) {
      setReviewing(true);
      try {
        if (await hasKnownOfflineDuplicate(payload.imei)) {
          toast.error("رقم IMEI موجود في المخزون المحلي المعروف أو ضمن عملية معلّقة. لا يمكن حفظ شراء مكرر.");
          return;
        }
      } catch {
        toast.error("تعذر التحقق من المخزون والطابور المحليين؛ لم يُحفظ الشراء لحماية السجل من التكرار.");
        return;
      } finally {
        setReviewing(false);
      }
    }
    setReviewPurchase(payload);
  };

  const confirmPurchase = async () => {
    if (!reviewPurchase || !branch) return;
    setBusy(true);
    try {
      if (online) {
        await createPurchase.mutateAsync(reviewPurchase);
        await Promise.all([purchaseHistory.refetch(), api.inventory.list.invalidate()]);
        toast.success("تم تسجيل شراء الجهاز وإضافته إلى المخزون.");
      } else {
        if (await hasKnownOfflineDuplicate(reviewPurchase.imei)) {
          setReviewPurchase(null);
          toast.error("اكتُشف رقم IMEI مكرر محلياً قبل الحفظ؛ راجع الرقم أو المشتريات المعلّقة.");
          return;
        }
        await enqueue("purchase", reviewPurchase, ownerId);
        onQueueChange();
        toast.success("تم حفظ شراء الجهاز محلياً. سيظهر في المخزون بعد اكتمال المزامنة.");
      }
      setSuccess({
        company: reviewPurchase.company,
        model: reviewPurchase.model,
        imei: reviewPurchase.imei,
        costHalala: reviewPurchase.costHalala,
        queued: !online,
      });
      resetDraft();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تسجيل عملية الشراء.");
    } finally {
      setBusy(false);
    }
  };

  if (!branch) {
    return <section className="panel empty-state"><div><div className="empty-state-icon"><Smartphone size={21} /></div><strong>يلزم اختيار فرع</strong><p>عمليات الشراء تُسجل على فرع محدد، والجهاز الجديد لا ينتقل للمخزون قبل حفظ العملية.</p></div></section>;
  }

  return <div className="purchase-page" dir="rtl">
    <div className="page-heading"><div><h2>شراء جهاز</h2><p>أدخل بيانات البائع والجهاز والتكلفة، ثم راجع الملخص قبل الاعتماد.</p></div><span className={`tag ${online ? "good" : "warn"}`}>{online ? "متصل بالخادم" : "حفظ محلي مشفر"}</span></div>
    <div className="purchase-layout">
      <section className="panel purchase-entry-card">
        <div className="panel-heading"><div><h3><UserRoundPlus size={17} /> تسجيل شراء جهاز</h3><p>الحقول بعلامة النجمة إلزامية، والخادم يبقى المرجع النهائي للتحقق والحفظ.</p></div><span className="tag info">{branch.name}</span></div>
        {success ? <PurchaseSuccessState success={success} onAnother={() => setSuccess(null)} onOpenInventory={() => setLocation("/inventory")} /> : <>
          <div className="purchase-ai"><VoiceCommandAssistant formKind="purchase" disabled={!online} onApply={applyPurchaseDraft} /><p><AlertTriangle size={14} /> اقتراحات الصوت والذكاء الاصطناعي لا تحفظ أي عملية؛ يلزم مراجعة الحقول ثم تأكيدك الصريح.</p></div>
          <form onSubmit={openReview} noValidate>
            <FormSection number="١" title="بيانات البائع" description="ابحث بالاسم إن كان مسجلاً، ثم راجع الاسم وأدخل الهوية يدوياً.">
              <Field label="البحث باسم عميل أو مورد مسجل" full>
                <div className="purchase-customer-picker">
                  <div className="purchase-input-icon"><Search size={16} /><input value={customerLookup} onChange={event => setCustomerLookup(event.target.value)} placeholder={online ? "اكتب حرفين من الاسم للاختيار" : "البحث يحتاج اتصالاً بالخادم"} autoComplete="off" disabled={!online} /></div>
                  {customerMatches.length > 0 && <div className="purchase-customer-matches">{customerMatches.map(customer => <button type="button" key={customer.id} onClick={() => { update("personName", customer.name); setSelectedCustomerName(customer.name); setCustomerLookup(""); }}><span><b>{customer.name}</b><small>{customer.kind === "supplier" ? "مورد مسجل" : "عميل مسجل"}</small></span><span className="tag neutral">استخدام الاسم</span></button>)}</div>}
                </div>
                <span className="form-hint">{online ? "يعيد الخادم الاسم فقط في هذا المسار؛ لا تُملأ الهوية تلقائياً، ويجب إدخالها ومراجعتها قبل الحفظ." : "البحث في الأسماء غير متاح دون اتصال."}</span>
              </Field>
              <Field label="اسم البائع أو المورد" required><input value={form.personName} onChange={event => updatePersonName(event.target.value)} maxLength={160} placeholder="الاسم الكامل" required />{selectedCustomerName && <span className="purchase-selected-name"><Check size={13} /> اختير اسم مسجل؛ راجعه قبل المتابعة.</span>}</Field>
              <Field label="رقم الهوية أو الإقامة" required><input dir="ltr" inputMode="numeric" value={form.identityNumber} onChange={event => update("identityNumber", normalizeArabicDigits(event.target.value))} maxLength={64} placeholder="رقم الهوية أو الإقامة" required autoComplete="off" /></Field>
            </FormSection>

            <FormSection number="٢" title="بيانات الجهاز" description="امسح IMEI أو أدخله يدوياً، ثم أكمل مواصفات الجهاز الفعلية.">
              <Field label="رقم IMEI" required full><div className="purchase-imei-field"><input dir="ltr" inputMode="numeric" value={form.imei} onChange={event => update("imei", cleanImei(event.target.value))} placeholder="15 رقماً" required /><button type="button" className="purchase-camera-button" onClick={() => setScanOpen(true)} aria-label="مسح IMEI بالكاميرا"><Camera size={18} /><span>مسح</span></button></div><span className="form-hint">يرفض النظام IMEI المكرر. {voiceSuffix ? `اقتراح الصوت يطابق آخر أربعة أرقام: ${voiceSuffix}؛ أدخل الرقم الكامل أو امسحه ثم راجعه.` : "تُراجع نتيجة الكاميرا قبل استخدامها."}</span></Field>
              <Field label="الشركة المصنعة" required><input value={form.company} onChange={event => update("company", event.target.value)} list="purchase-company-suggestions" placeholder="اختر أو اكتب الشركة" required /><datalist id="purchase-company-suggestions">{companySuggestions.map(company => <option key={company} value={company} />)}</datalist></Field>
              <Field label="طراز الجهاز" required><input value={form.model} onChange={event => update("model", event.target.value)} maxLength={120} placeholder="مثال: iPhone 16 Pro" required /></Field>
              <Field label="اللون" required><input value={form.color} onChange={event => update("color", event.target.value)} maxLength={60} placeholder="مثال: أسود" required /></Field>
              <Field label="السعة التخزينية" required><input value={form.capacity} onChange={event => update("capacity", event.target.value)} maxLength={40} placeholder="مثال: 256 GB" required /></Field>
              <Field label="حالة الجهاز" required><select value={form.condition} onChange={event => update("condition", event.target.value as DeviceCondition)} required><option value="used">مستخدم</option><option value="new">جديد</option></select></Field>
            </FormSection>

            <FormSection number="٣" title="التكلفة وطريقة الشراء" description="سجّل وقت الاستلام الفعلي وقيمة الشراء قبل إرسال العملية للمراجعة.">
              <Field label="تاريخ ووقت الشراء" required><input type="datetime-local" value={form.purchasedAt} onChange={event => update("purchasedAt", event.target.value)} required /></Field>
              <Field label="تكلفة الشراء (ريال سعودي)" required><input dir="ltr" inputMode="decimal" value={form.cost} onChange={event => update("cost", normalizeArabicDigits(event.target.value))} placeholder="0.00" required /></Field>
              <Field label="طريقة الشراء أو الدفع" required><select value={form.paymentMethod} onChange={event => update("paymentMethod", event.target.value as PaymentMethod)} required><option value="cash">نقد</option><option value="card">مدى / نقاط بيع / فيزا</option><option value="bank_transfer">تحويل بنكي</option><option value="other">استبدال / أخرى</option></select></Field>
              <div className="purchase-cost-summary"><span><WalletCards size={16} /> تكلفة الشراء</span><strong>{formatSar(parseHalala(normalizeArabicDigits(form.cost)))}</strong></div>
            </FormSection>

            {!online && <div className="notice warning purchase-offline-note"><AlertTriangle size={17} /><div><strong>حدود الحفظ المحلي</strong>يُتحقق من IMEI مقابل آخر لقطة مخزون معروفة والعمليات المعلّقة لهذا المستخدم. لا تُحدّث اللقطة المحلية هنا؛ سيظهر الجهاز في المخزون بعد نجاح المزامنة فقط.</div></div>}
            <div className="purchase-form-actions"><button className="button primary purchase-submit" type="submit" disabled={busy || reviewing}>{reviewing ? "جارٍ التحقق المحلي…" : <><Check size={17} /> مراجعة الشراء قبل الحفظ</>}</button><button className="button" type="button" onClick={resetDraft} disabled={busy || reviewing}>مسح الحقول</button></div>
          </form>
        </>}
      </section>

      <aside className="purchase-side">
        <section className="notice warning"><ClipboardList size={17} /><div><strong>عملية شراء مستقلة</strong>الجهاز المستلم في الاستبدال يُسجل أولاً كشراء مستقل، ثم تُراجع قيمة الاستبدال ضمن عملية البيع الجديدة.</div></section>
        <section className="settings-card purchase-history-card"><h3><History size={16} /> عمليات الشراء الأخيرة</h3><p>آخر عمليات الشراء المسجلة لهذا الفرع.</p>{!online ? <div className="form-hint">السجل المركزي غير متاح دون اتصال. الشراء المحفوظ محلياً ينتظر المزامنة ولا يظهر كمخزون جاهز.</div> : purchaseHistory.error ? <div className="error-inline">{purchaseHistory.error.message}</div> : (purchaseHistory.data ?? []).length === 0 ? <div className="form-hint">لا توجد عمليات شراء بعد.</div> : <div className="purchase-history">{purchaseHistory.data?.slice(0, 8).map(item => <div className="history-row" key={item.id}><span className="history-icon"><Smartphone size={15} /></span><div><b>{item.personName || "شراء مسجل"}</b><small><span className="imei">{item.imei}</span> · {new Intl.DateTimeFormat("ar-SA", { dateStyle: "short" }).format(item.purchasedAt)}</small></div><strong>{formatSar(item.costHalala)}</strong></div>)}</div>}</section>
      </aside>
    </div>
    {scanOpen && <ImeiCameraScanner onCapture={value => { update("imei", cleanImei(value)); setScanOpen(false); }} onClose={() => setScanOpen(false)} />}
    {reviewPurchase && <PurchaseReviewDialog purchase={reviewPurchase} branchName={branch.name} online={online} busy={busy} onCancel={() => setReviewPurchase(null)} onConfirm={() => void confirmPurchase()} />}
  </div>;
}

function FormSection({ number, title, description, children }: { number: string; title: string; description: string; children: React.ReactNode }) {
  return <fieldset className="purchase-section"><legend><span>{number}</span><div><b>{title}</b><small>{description}</small></div></legend><div className="form-grid purchase-section-grid">{children}</div></fieldset>;
}

function Field({ label, children, required = false, full = false }: { label: string; children: React.ReactNode; required?: boolean; full?: boolean }) {
  return <div className={`form-field ${full ? "full" : ""}`}><label>{label}{required && <span className="required-mark"> *</span>}</label>{children}</div>;
}

function PurchaseSuccessState({ success, onAnother, onOpenInventory }: { success: PurchaseSuccess; onAnother: () => void; onOpenInventory: () => void }) {
  return <div className="purchase-success-state" role="status"><div className="purchase-success-icon"><CheckCircle2 size={26} /></div><div><h3>{success.queued ? "تم حفظ الشراء محلياً" : "تم اعتماد شراء الجهاز"}</h3><p>{success.company} {success.model} · <span className="imei">{success.imei}</span> · {formatSar(success.costHalala)}</p><small>{success.queued ? "ينتظر الجهاز المزامنة؛ لن يظهر في المخزون حتى ينجح الإرسال إلى الخادم." : "أُضيف الجهاز إلى مخزون الفرع ويمكن فتح المخزون لمراجعته."}</small></div><div className="purchase-success-actions"><button className="button primary" type="button" onClick={onAnother}><UserRoundPlus size={16} /> شراء جهاز آخر</button><button className="button" type="button" onClick={onOpenInventory}><Smartphone size={16} /> فتح المخزون</button></div></div>;
}

function PurchaseReviewDialog({ purchase, branchName, online, busy, onCancel, onConfirm }: { purchase: PurchasePayload; branchName: string; online: boolean; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const paymentLabels: Record<PaymentMethod, string> = { cash: "نقد", card: "مدى / نقاط بيع / فيزا", bank_transfer: "تحويل بنكي", other: "استبدال / أخرى" };
  const maskedIdentity = purchase.identityNumber.length > 4 ? `••••••${purchase.identityNumber.slice(-4)}` : "••••";
  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="purchase-review-title"><section className="modal purchase-review-modal"><div className="modal-header"><div><h3 id="purchase-review-title">مراجعة شراء الجهاز</h3><p>تحقق من الملخص قبل حفظ العملية. لا يمكن للتوصية الصوتية أو الكاميرا الاعتماد نيابةً عنك.</p></div><button className="close-btn" type="button" onClick={onCancel} disabled={busy} aria-label="إغلاق المراجعة"><X size={17} /></button></div><div className="modal-body"><div className="purchase-review-device"><Smartphone size={23} /><div><b>{purchase.company} {purchase.model}</b><span className="imei">{purchase.imei}</span></div><strong>{formatSar(purchase.costHalala)}</strong></div><dl className="purchase-review-list"><ReviewRow label="الفرع" value={branchName} /><ReviewRow label="البائع أو المورد" value={purchase.personName} /><ReviewRow label="الهوية" value={<span dir="ltr">{maskedIdentity}</span>} /><ReviewRow label="الجهاز" value={`${purchase.company} ${purchase.model}`} /><ReviewRow label="المواصفات" value={`${purchase.color} · ${purchase.capacity} · ${purchase.condition === "new" ? "جديد" : "مستخدم"}`} /><ReviewRow label="وقت الشراء" value={new Intl.DateTimeFormat("ar-SA", { dateStyle: "medium", timeStyle: "short" }).format(purchase.purchasedAt)} /><ReviewRow label="طريقة الدفع" value={paymentLabels[purchase.paymentMethod]} /></dl>{!online && <div className="notice warning purchase-review-offline"><AlertTriangle size={16} /><div><strong>سيُحفظ محلياً بانتظار المزامنة</strong>لا يظهر الجهاز في المخزون أو السجل المركزي قبل نجاح المزامنة، وقد يرفض الخادم العملية عند وجود تعارض.</div></div>}<div className="modal-actions purchase-review-actions"><button className="button" type="button" onClick={onCancel} disabled={busy}>العودة للتعديل</button><button className="button primary" type="button" onClick={onConfirm} disabled={busy}>{busy ? "جارٍ الحفظ…" : <><Check size={16} /> {online ? "تأكيد وحفظ الشراء" : "تأكيد الحفظ المحلي"}</>}</button></div></div></section></div>;
}

function ReviewRow({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}
