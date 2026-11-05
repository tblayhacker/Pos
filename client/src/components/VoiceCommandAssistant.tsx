import { trpc } from "@/lib/trpc";
import {
  AlertCircle,
  Check,
  LoaderCircle,
  Mic,
  MicOff,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export type AssistantFormKind = "sale" | "purchase" | "stockAddition" | "customer" | "movement";
export type AssistantValidationContext =
  | AssistantFormKind
  | "movement-action-payment"
  | "movement-action-confirm"
  | "movement-action-return"
  | "movement-action-receive"
  | "movement-action-finalize";
export type AssistantPaymentMethod =
  | "cash"
  | "card"
  | "mada_model"
  | "bank_transfer"
  | "tabby_model"
  | "tamara_model"
  | "emkan_model"
  | "other";
export type AssistantMovementKind =
  | "transfer"
  | "custody"
  | "pending_sale"
  | "repair";
export type AssistantPaymentDraft = {
  method: AssistantPaymentMethod;
  amountRiyal: number | null;
};

export type AssistantFormDraft = {
  formKind: AssistantFormKind;
  fields: {
    name: string | null;
    identityNumber: string | null;
    phone: string | null;
    customerKind: "customer" | "supplier" | null;
    imei: string | null;
    imeiLast4: string | null;
    company: string | null;
    model: string | null;
    color: string | null;
    capacity: string | null;
    condition: "new" | "used" | null;
    amountRiyal: number | null;
    paymentTotalRiyal: number | null;
    paymentMethod: AssistantPaymentMethod | null;
    payments: AssistantPaymentDraft[];
    paymentReference: string | null;
    purchasedAt: string | null;
    movementKind: AssistantMovementKind | null;
    recipient: string | null;
    reason: string | null;
    destinationBranchName: string | null;
    dueDate: string | null;
  };
  summary: string;
  warnings: string[];
};

const fieldLabels: Record<keyof AssistantFormDraft["fields"], string> = {
  name: "الاسم",
  identityNumber: "رقم الهوية",
  phone: "الهاتف",
  customerKind: "نوع السجل",
  imei: "IMEI",
  imeiLast4: "آخر أربعة أرقام من IMEI",
  company: "الشركة",
  model: "الطراز",
  color: "اللون",
  capacity: "السعة",
  condition: "الحالة",
  amountRiyal: "المبلغ",
  paymentTotalRiyal: "إجمالي الدفع المذكور صراحة",
  paymentMethod: "وسيلة الدفع",
  payments: "تفصيل الدفعات",
  paymentReference: "مرجع التحصيل",
  purchasedAt: "تاريخ/وقت الشراء",
  movementKind: "نوع الحركة",
  recipient: "الجهة المستلمة",
  reason: "سبب الحركة",
  destinationBranchName: "فرع الوجهة",
  dueDate: "موعد المتابعة",
};

const enumLabels: Record<string, string> = {
  customer: "عميل",
  supplier: "مورد",
  new: "جديد",
  used: "مستخدم",
  cash: "نقد",
  card: "بطاقة",
  mada_model: "مدى",
  bank_transfer: "تحويل بنكي",
  tabby_model: "تابي",
  tamara_model: "تمارا",
  emkan_model: "إمكان",
  other: "أخرى",
  transfer: "تحويل بين الفروع",
  custody: "عهدة",
  pending_sale: "بيع معلق",
  repair: "صيانة",
};

const examples: Record<AssistantFormKind, string> = {
  sale: "مثال: ابحث عن آيفون ١٦ برو، آخر أربعة أرقام ٣٤١٤، والسعر المقترح ٢٨٠٠ ريال.",
  purchase:
    "مثال: شراء آيفون ١٥ برو أسود ٢٥٦ جيجا مستعمل، اسم البائع ...، التكلفة ٢٤٠٠ ريال، وطريقة الدفع تحويل.",
  stockAddition: "مثال: أضف للمخزون آيفون ١٥ أسود ٢٥٦ جيجا جديد، IMEI ...، التكلفة ١٨٠٠ ريال دفعت ١٠٠٠ نقد و٨٠٠ تحويل، تاريخ الإضافة ...، السبب توريد للمحل.",
  customer:
    "مثال: أضف عميلاً اسمه ...، ورقم هاتفه ...، ونوع السجل عميل.",
  movement:
    "مثال: أخرج الجهاز لصيانة عند ...، آخر أربعة أرقام ...، والسبب ...، والمتابعة يوم ...",
};

function printableValue(key: keyof AssistantFormDraft["fields"], value: unknown) {
  if (value === null || value === undefined || value === "") return "";
  if (key === "amountRiyal" && typeof value === "number") {
    return new Intl.NumberFormat("ar-SA", {
      style: "currency",
      currency: "SAR",
      maximumFractionDigits: 2,
    }).format(value);
  }
  return enumLabels[String(value)] ?? String(value);
}

export default function VoiceCommandAssistant({
  formKind,
  validationContext = formKind,
  disabled,
  onApply,
}: {
  formKind: AssistantFormKind;
  validationContext?: AssistantValidationContext;
  disabled: boolean;
  onApply: (draft: AssistantFormDraft) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<AssistantFormDraft | null>(null);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const transcribe = trpc.assistant.transcribe.useMutation();
  const parseDraft = trpc.assistant.parseFormDraft.useMutation();
  const busy = transcribe.isPending || parseDraft.isPending;
  const canRecord =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";
  const formLabel = {
    sale: "البيع",
    purchase: "الشراء والاستبدال",
    stockAddition: "إضافة المخزون",
    customer: "العميل أو المورد",
    movement: "حركة الجهاز",
  }[formKind];

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      try {
        recorderRef.current?.stop();
      } catch {
        // The recorder may already be stopped.
      }
      streamRef.current?.getTracks().forEach(track => track.stop());
    },
    []
  );

  const stopRecording = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const startRecording = async () => {
    if (disabled || busy || !canRecord) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
      ].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, {
          type: recorder.mimeType || "audio/webm",
        });
        if (!blob.size) {
          toast.error("لم يُلتقط صوت؛ حاول مرة أخرى");
          return;
        }
        if (blob.size > 8 * 1024 * 1024) {
          toast.error("التسجيل كبير؛ أعد تسجيل عبارة أقصر (حد 8 ميغابايت)");
          return;
        }
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error("تعذرت قراءة التسجيل"));
            reader.onload = () =>
              resolve(String(reader.result).split(",")[1] ?? "");
            reader.readAsDataURL(blob);
          });
          const result = await transcribe.mutateAsync({
            audioBase64: base64,
            mimeType: blob.type.split(";")[0] || "audio/webm",
          });
          const transcript = result.text.trim();
          if (text.trim().length + transcript.length + (text.trim() ? 1 : 0) > 2000)
            toast.warning("اقتُصر النص المضاف على حد الحقل؛ راجع الجزء الأخير قبل التحليل.");
          setText(current =>
            `${current.trim() ? `${current.trim()}\n` : ""}${transcript}`.slice(0, 2000)
          );
          setDraft(null);
          toast.success("تم تفريغ الصوت؛ راجع النص ثم حلله");
        } catch (error) {
          toast.error(
            error instanceof Error ? error.message : "تعذر تحويل الصوت"
          );
        }
      };
      recorder.start();
      setRecording(true);
      timerRef.current = window.setTimeout(stopRecording, 30_000);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? "تعذر تشغيل الميكروفون؛ تحقق من الإذن واتصال HTTPS"
          : "تعذر تشغيل الميكروفون"
      );
    }
  };

  const analyze = async () => {
    const cleaned = text.trim();
    if (!cleaned) {
      toast.error("اكتب تفاصيل النموذج أو حوّل التسجيل إلى نص أولاً");
      return;
    }
    try {
      const result = await parseDraft.mutateAsync({
        formKind,
        text: cleaned,
      });
      setDraft(result as AssistantFormDraft);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحليل النص");
    }
  };

  const populatedFields = draft
    ? (Object.entries(draft.fields) as [
        keyof AssistantFormDraft["fields"],
        unknown,
      ][]).filter(([key, value]) =>
        key !== "payments" && value !== null && value !== ""
      )
    : [];
  const missingWarnings = draft ? (() => {
    const fields = draft.fields;
    const missing: string[] = [];
    const hasDeviceLocator = Boolean(fields.imei || fields.imeiLast4 || (fields.company && fields.model));
    const hasPayment = fields.payments.length > 0 || Boolean(fields.paymentMethod);
    if (validationContext === "sale") {
      if (!hasDeviceLocator) missing.push("لم يُحدد IMEI أو آخر أربعة أرقام أو شركة وطراز للبحث عن الجهاز.");
      if (fields.amountRiyal === null || fields.amountRiyal <= 0) missing.push("لم يُتعرف على سعر البيع؛ أدخله وراجعه في نقطة البيع.");
      if (!hasPayment) missing.push("لم تُحدد وسيلة دفع؛ اخترها أو اذكر تقسيم الدفعات صراحةً.");
    } else if (validationContext === "purchase") {
      const required: Array<[unknown, string]> = [
        [fields.name, "اسم البائع"], [fields.identityNumber, "رقم الهوية"],
        [fields.company, "الشركة"], [fields.model, "الطراز"], [fields.color, "اللون"],
        [fields.capacity, "السعة"], [fields.condition, "حالة الجهاز"],
        [fields.amountRiyal, "تكلفة الشراء"], [fields.paymentMethod, "طريقة الشراء"],
        [fields.purchasedAt, "تاريخ الشراء"],
      ];
      if (!fields.imei) missing.push("يلزم IMEI كامل؛ آخر أربعة أرقام لا تكفي لتسجيل الشراء.");
      for (const [value, label] of required) if (value === null || value === "") missing.push(`لم يُتعرف على ${label}.`);
      if (fields.purchasedAt && !fields.purchasedAt.includes("T")) missing.push("لم يُذكر وقت الشراء؛ راجع الوقت الحالي في الحقل قبل الاعتماد.");
    } else if (validationContext === "stockAddition") {
      if (!fields.imei) missing.push("يلزم IMEI كامل من 15 رقماً لإضافة المخزون.");
      for (const [value, label] of [[fields.company, "الشركة"], [fields.model, "الطراز"], [fields.color, "اللون"], [fields.capacity, "السعة"], [fields.condition, "حالة الجهاز"], [fields.amountRiyal, "التكلفة"], [fields.purchasedAt, "تاريخ الإضافة"], [fields.reason, "سبب الإضافة"]]) if (value === null || value === "") missing.push(`لم يُتعرف على ${label}.`);
      if (!hasPayment) missing.push("حدد طريقة الدفع الفعلي أو تقسيم الدفعات.");
    } else if (validationContext === "customer") {
      if (!fields.name) missing.push("اسم العميل أو المورد مطلوب لإضافة السجل.");
    } else if (validationContext === "movement") {
      if (!fields.movementKind) missing.push("حدد الغرض: تحويل، عهدة، بيع معلق أو صيانة.");
      if (!fields.imei && !fields.imeiLast4) missing.push("لم يُحدد IMEI أو آخر أربعة أرقام للجهاز.");
      if (!fields.recipient) missing.push("اسم الجهة المستلمة مطلوب.");
      if (!fields.reason) missing.push("سبب الحركة مطلوب.");
      if (fields.movementKind === "transfer" && !fields.destinationBranchName) missing.push("حدد فرع الوجهة للتحويل.");
      if (fields.movementKind === "pending_sale" && (fields.amountRiyal === null || fields.amountRiyal <= 0)) missing.push("حدد قيمة البيع المعلق.");
    } else if (validationContext === "movement-action-payment") {
      if (fields.amountRiyal === null || fields.amountRiyal <= 0) missing.push("حدد مبلغ التحصيل الفعلي.");
      if (!fields.paymentMethod) missing.push("حدد وسيلة التحصيل.");
    } else if (validationContext === "movement-action-confirm") {
      if (!fields.paymentReference) missing.push("مرجع إثبات التحصيل إلزامي ويجب مراجعته في الحقل.");
      if (!fields.reason) missing.push("سبب المراجعة مطلوب.");
    } else if (validationContext === "movement-action-return" || validationContext === "movement-action-finalize") {
      if (!fields.reason) missing.push("سبب الإجراء مطلوب.");
    }
    return missing;
  })() : [];

  return (
    <section className="voice-assistant" aria-label={`مساعد إدخال ${formLabel}`}>
      <div className="voice-assistant-head">
        <div>
          <span className="voice-badge">
            <Sparkles size={14} />
          </span>
          <div>
            <strong>أدخل {formLabel} كتابةً أو بالصوت</strong>
            <small>تحليل عربي يقترح حقولاً قابلة للتعديل، ولا يحفظ نيابةً عنك</small>
          </div>
        </div>
        <button
          type="button"
          className="button small"
          onClick={() => setExpanded(value => !value)}
          aria-expanded={expanded}
        >
          {expanded ? "إخفاء" : "فتح المساعد"}
        </button>
      </div>
      {expanded && (
        <div className="voice-assistant-body">
          <div className="voice-privacy">
            <AlertCircle size={14} />
            <span>
              أرسل التسجيل لخدمة التفريغ والنص للتحليل. لا يحتفظ التطبيق بملف
              الصوت. تُحجب أرقام الهوية والهاتف وIMEI الكامل من تحليل AI قدر
              الإمكان؛ راجع النص والحقول بنفسك، ولا يتم الحفظ من هنا.
            </span>
          </div>
          <label className="form-field">
            <span>اكتب ما تريد إدخاله، أو سجّل وصفك بالعربية</span>
            <textarea
              rows={3}
              maxLength={2000}
              value={text}
              onChange={event => {
                setText(event.target.value);
                setDraft(null);
              }}
              placeholder={examples[formKind]}
            />
          </label>
          <div className="voice-actions">
            {recording ? (
              <button
                type="button"
                className="button danger-button"
                onClick={stopRecording}
              >
                <MicOff size={14} /> إيقاف التسجيل
              </button>
            ) : (
              <button
                type="button"
                className="button"
                onClick={() => void startRecording()}
                disabled={disabled || busy || !canRecord}
              >
                <Mic size={14} /> تسجيل صوتي
              </button>
            )}
            <button
              type="button"
              className="button primary"
              onClick={() => void analyze()}
              disabled={disabled || busy || !text.trim()}
            >
              {busy ? (
                <>
                  <LoaderCircle size={14} className="spin" /> جارٍ التحليل…
                </>
              ) : (
                <>
                  <WandSparkles size={14} /> تحليل المسودة
                </>
              )}
            </button>
          </div>
          {!canRecord && (
            <div className="form-hint">
              المتصفح أو الجهاز لا يدعم تسجيل الصوت؛ يمكنك كتابة الوصف أو تعبئة
              الحقول يدوياً.
            </div>
          )}
          {disabled && (
            <div className="form-hint">
              يلزم الاتصال بالإنترنت للصوت وتحليل AI؛ تظل الكتابة المباشرة في
              حقول النموذج متاحة.
            </div>
          )}
          {draft && (
            <div className="voice-result" aria-live="polite">
              <div className="voice-draft-title">
                <b>مسودة {formLabel}</b>
                <span className="tag info">تحتاج مراجعتك</span>
              </div>
              <p>{draft.summary}</p>
              {populatedFields.length > 0 ? (
                <dl className="voice-result-fields">
                  {populatedFields.map(([key, value]) => (
                    <div key={key}>
                      <dt>{fieldLabels[key]}</dt>
                      <dd dir={key === "imei" || key === "imeiLast4" || key === "phone" || key === "identityNumber" ? "ltr" : undefined}>
                        {printableValue(key, value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="form-hint">
                  لم يتم التعرف على حقول مؤكدة؛ أعد صياغة الوصف أو أدخلها يدوياً.
                </div>
              )}
              {draft.fields.payments.length > 0 && (
                <div className="voice-draft-payments">
                  <b>تقسيم الدفعات المقترح</b>
                  <ul>
                    {draft.fields.payments.map((payment, index) => (
                      <li key={`${payment.method}-${index}`}>
                        <span>{enumLabels[payment.method] ?? payment.method}</span>
                        <strong>
                          {payment.amountRiyal === null
                            ? "المبلغ غير محدد"
                            : new Intl.NumberFormat("ar-SA", {
                                style: "currency",
                                currency: "SAR",
                                maximumFractionDigits: 2,
                              }).format(payment.amountRiyal)}
                        </strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {[...draft.warnings, ...missingWarnings].length > 0 && (
                <ul className="voice-draft-warnings">
                  {[...draft.warnings, ...missingWarnings].map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                className="button small"
                onClick={() => onApply(draft)}
                disabled={populatedFields.length === 0 && draft.fields.payments.length === 0}
              >
                <Check size={13} /> نقل الحقول للمسودة للمراجعة
              </button>
            </div>
          )}
          <p className="voice-disclaimer">
            مراجعة AI تقارن النص بالحقول التي تعرّف عليها فقط؛ لا تثبت هوية
            العميل أو ملكية الجهاز. تبقى المراجعة والحفظ والتأكيد عليك.
          </p>
        </div>
      )}
    </section>
  );
}
