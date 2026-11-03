import { useState } from "react";
import { Camera, PackageCheck } from "lucide-react";
import type { BranchView } from "@/lib/types";
import { parseHalala, formatSar } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import VoiceCommandAssistant, {
  type AssistantFormDraft,
} from "@/components/VoiceCommandAssistant";
import ImeiCameraScanner from "@/components/ImeiCameraScanner";
import type { MovementKind } from "../../../server/operations/contracts";
import { OpsDialog, OpsField, OpsFeedback, operationKindLabels } from "./ui";
import { toast } from "sonner";

export function CreateMovement({
  branches,
  branchId,
  online,
  onClose,
  onSaved,
}: {
  branches: BranchView[];
  branchId: number;
  online: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [source, setSource] = useState(branchId || branches[0]?.id || 0);
  const [kind, setKind] = useState<MovementKind>("custody");
  const [imei, setImei] = useState("");
  const [destination, setDestination] = useState("");
  const [recipient, setRecipient] = useState("");
  const [reason, setReason] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [amount, setAmount] = useState("");
  const [camera, setCamera] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const create = trpc.movements.create.useMutation();
  const destinations = trpc.movements.destinations.useQuery(undefined, {
    retry: false,
  });
  const stock = trpc.inventory.search.useQuery(
    { query: imei || "_", branchId: source || undefined, limit: 8 },
    { enabled: source > 0 && imei.length >= 4, retry: false }
  );
  const device = stock.data?.find(row => row.imei === imei);
  const cleanImei = (value: string) =>
    value
      .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/\D/g, "")
      .slice(0, 15);
  const applyMovementDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    let unresolvedDestination = false;
    setError(null);
    if (fields.movementKind) setKind(fields.movementKind);
    if (fields.imei) setImei(cleanImei(fields.imei));
    else if (fields.imeiLast4) setImei(cleanImei(fields.imeiLast4));
    if (fields.recipient) setRecipient(fields.recipient);
    if (fields.reason) setReason(fields.reason);
    if (fields.amountRiyal !== null && fields.amountRiyal > 0)
      setAmount(fields.amountRiyal.toFixed(2));
    if (fields.dueDate) setDueDate(fields.dueDate);
    if (fields.destinationBranchName) {
      const matches = (destinations.data ?? []).filter(
        row => row.name.trim().toLocaleLowerCase("ar-SA") === fields.destinationBranchName?.trim().toLocaleLowerCase("ar-SA")
      );
      if (matches.length === 1 && matches[0]!.id !== source)
        setDestination(String(matches[0]!.id));
      else unresolvedDestination = true;
    }
    setReviewing(false);
    if (unresolvedDestination)
      toast.warning("لم يطابق اسم فرع الوجهة فرعاً واحداً؛ اختره يدوياً من القائمة.");
    else toast.info("نُقلت المعلومات إلى مسودة الحركة؛ راجع IMEI والجهة والغرض قبل التسجيل.");
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const value = parseHalala(amount);
    if (
      !source ||
      !/^\d{15}$/.test(imei) ||
      !recipient.trim() ||
      !reason.trim()
    ) {
      setError("أكمل الفرع وIMEI والجهة المستلمة والسبب.");
      return;
    }
    if (
      kind === "transfer" &&
      (!destination || Number(destination) === source)
    ) {
      setError("اختر فرع وجهة مختلفاً عن المصدر.");
      return;
    }
    if (kind === "pending_sale" && (value === null || value <= 0)) {
      setError("حدد قيمة البيع المعلق بالريال.");
      return;
    }
    if (!reviewing) {
      setReviewing(true);
      return;
    }
    try {
      await create.mutateAsync({
        requestId,
        branchId: source,
        imei,
        kind,
        recipientName: recipient.trim(),
        reason: reason.trim(),
        ...(kind === "transfer"
          ? { destinationBranchId: Number(destination) }
          : {}),
        ...(kind === "pending_sale" ? { expectedAmountHalala: value! } : {}),
        ...(dueDate ? { dueAt: new Date(`${dueDate}T23:59:59+03:00`) } : {}),
      });
      await onSaved();
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "تعذر تسجيل الخروج. احتفظ بالبيانات وأعد المحاولة."
      );
    }
  };
  return (
    <>
      {!camera && (
        <OpsDialog
          title={reviewing ? "راجع خروج الجهاز" : "تسجيل خروج جهاز"}
          description="الخروج ليس مبيعاً. يُحجز الجهاز من نقطة البيع حتى تأكيد الاستلام أو العودة أو إتمام البيع المعلق."
          busy={create.isPending}
          onClose={onClose}
        >
          <form onSubmit={submit} onChange={() => setReviewing(false)}>
            <OpsFeedback error={error} />
            {!reviewing && (
              <div className="full" style={{ marginBottom: 16 }}>
                <VoiceCommandAssistant
                  formKind="movement"
                  disabled={!online}
                  onApply={applyMovementDraft}
                />
              </div>
            )}
            {reviewing ? (
              <>
                <dl className="ops-details">
                  <div>
                    <dt>الغرض</dt>
                    <dd>{operationKindLabels[kind]}</dd>
                  </div>
                  <div>
                    <dt>من الفرع</dt>
                    <dd>{branches.find(row => row.id === source)?.name}</dd>
                  </div>
                  <div>
                    <dt>الجهة المستلمة</dt>
                    <dd>{recipient}</dd>
                  </div>
                  <div>
                    <dt>IMEI</dt>
                    <dd className="imei" dir="ltr">
                      {imei}
                    </dd>
                  </div>
                  <div>
                    <dt>الجهاز</dt>
                    <dd>
                      {device
                        ? `${device.company} ${device.model}`
                        : "يتحقق الخادم من الجهاز قبل الاعتماد"}
                    </dd>
                  </div>
                  <div>
                    <dt>القيمة المستحقة</dt>
                    <dd>
                      {kind === "pending_sale"
                        ? formatSar(parseHalala(amount))
                        : "غير نقدية"}
                    </dd>
                  </div>
                  <div>
                    <dt>فرع الوجهة</dt>
                    <dd>
                      {kind === "transfer"
                        ? destinations.data?.find(
                            row => row.id === Number(destination)
                          )?.name
                        : "—"}
                    </dd>
                  </div>
                  <div>
                    <dt>موعد العودة / المتابعة</dt>
                    <dd>{dueDate || "لم يحدد"}</dd>
                  </div>
                  <div>
                    <dt>السبب</dt>
                    <dd>{reason}</dd>
                  </div>
                </dl>
                <div className="notice warning">
                  <PackageCheck size={18} />
                  <div>
                    <strong>تأكيد حركة فعلية</strong>اعتمد فقط بعد تسليم الجهاز
                    فعلياً للجهة المحددة. لن تُضاف مبيعات أو شراء جديد بسبب
                    التحويل.
                  </div>
                </div>
              </>
            ) : (
              <div className="form-grid">
                <OpsField label="فرع خروج الجهاز *">
                  <select
                    value={source}
                    onChange={event => {
                      setSource(Number(event.target.value));
                      setImei("");
                    }}
                    required
                  >
                    {branches.map(branch => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </OpsField>
                <OpsField label="نوع الحركة *">
                  <select
                    value={kind}
                    onChange={event =>
                      setKind(event.target.value as MovementKind)
                    }
                  >
                    {Object.entries(operationKindLabels).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </OpsField>
                <OpsField label="IMEI — كامل أو آخر 4 أرقام للبحث *" full>
                  <div className="ops-actions">
                    <input
                      value={imei}
                      dir="ltr"
                      inputMode="numeric"
                      required
                      maxLength={15}
                      onChange={event => setImei(cleanImei(event.target.value))}
                      placeholder="15 رقماً قبل الاعتماد"
                    />
                    <button
                      className="button"
                      type="button"
                      onClick={() => setCamera(true)}
                      aria-label="مسح IMEI بالكاميرا"
                    >
                      <Camera size={18} />
                    </button>
                  </div>
                </OpsField>
                {imei.length >= 4 && (
                  <div className="full">
                    {stock.isFetching ? (
                      <p className="form-hint">
                        جارٍ البحث في الأجهزة المتاحة…
                      </p>
                    ) : stock.error ? (
                      <div className="error-inline">{stock.error.message}</div>
                    ) : stock.data?.length ? (
                      <div className="ops-panel-note">
                        {stock.data.map(row => (
                          <button
                            type="button"
                            className="text-button"
                            key={row.id}
                            onClick={() => {
                              setImei(row.imei);
                              setReviewing(false);
                            }}
                            style={{ display: "block", padding: 7 }}
                          >
                            {row.company} {row.model} · {row.capacity} ·{" "}
                            <span dir="ltr">{row.imei}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="form-hint">
                        لا يوجد جهاز متاح مطابق في الفرع. لن يعتمد الخادم حركة
                        لجهاز غير متاح.
                      </p>
                    )}
                  </div>
                )}
                {kind === "transfer" && (
                  <OpsField label="الفرع المستلم *" full>
                    <select
                      value={destination}
                      onChange={event => setDestination(event.target.value)}
                      required
                    >
                      <option value="">اختر فرع الوجهة</option>
                      {(destinations.data ?? [])
                        .filter(branch => branch.id !== source)
                        .map(branch => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                    </select>
                    {destinations.error && (
                      <span className="form-hint">
                        تعذر تحميل فروع الوجهة؛ أعد فتح النموذج بعد التحقق من
                        الاتصال.
                      </span>
                    )}
                  </OpsField>
                )}
                <OpsField label="اسم المحل / الشخص المستلم *" full>
                  <input
                    value={recipient}
                    onChange={event => setRecipient(event.target.value)}
                    required
                    maxLength={160}
                    placeholder="الجهة أو الموظف الذي تسلّم الجهاز"
                  />
                </OpsField>
                {kind === "pending_sale" && (
                  <OpsField label="قيمة البيع المتفق عليها — ريال *">
                    <input
                      value={amount}
                      onChange={event => setAmount(event.target.value)}
                      required
                      inputMode="decimal"
                      placeholder="0.00"
                    />
                  </OpsField>
                )}
                <OpsField label="موعد العودة أو المتابعة">
                  <input
                    type="date"
                    value={dueDate}
                    onChange={event => setDueDate(event.target.value)}
                  />
                </OpsField>
                <OpsField label="سبب الخروج *" full>
                  <textarea
                    value={reason}
                    onChange={event => setReason(event.target.value)}
                    required
                    maxLength={1000}
                    rows={3}
                  />
                </OpsField>
              </div>
            )}
            <div className="ops-actions">
              <button
                className="button primary"
                type="submit"
                disabled={create.isPending || !branches.length}
              >
                {create.isPending
                  ? "جارٍ الاعتماد…"
                  : reviewing
                    ? "تأكيد الخروج وحجز الجهاز"
                    : "مراجعة الحركة"}
              </button>
              {reviewing && (
                <button
                  type="button"
                  className="button"
                  onClick={() => setReviewing(false)}
                >
                  تعديل البيانات
                </button>
              )}
              <button
                className="button"
                type="button"
                onClick={onClose}
                disabled={create.isPending}
              >
                إلغاء
              </button>
            </div>
          </form>
        </OpsDialog>
      )}
      {camera && (
        <ImeiCameraScanner
          onCapture={value => {
            setImei(cleanImei(value));
            setReviewing(false);
          }}
          onClose={() => setCamera(false)}
        />
      )}
    </>
  );
}
