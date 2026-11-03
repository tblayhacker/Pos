import ImeiCameraScanner from "@/components/ImeiCameraScanner";
import VoiceCommandAssistant, {
  type AssistantFormDraft,
} from "@/components/VoiceCommandAssistant";
import { useBranchInventory } from "@/hooks/useBranchInventory";
import { enqueue, readQueue, writeSnapshot } from "@/lib/offlineQueue";
import { formatSar, parseHalala } from "@/lib/money";
import { trpc } from "@/lib/trpc";
import type { BranchView } from "@/lib/types";
import {
  AlertTriangle,
  Banknote,
  Camera,
  Check,
  ChevronDown,
  CircleDollarSign,
  CreditCard,
  Landmark,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Smartphone,
  Trash2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import "./pos.css";

type PaymentMethod = "cash" | "card" | "bank_transfer" | "mada_model" | "tabby_model" | "tamara_model" | "emkan_model" | "other";
type CartLine = {
  id: number;
  imei: string;
  company: string;
  model: string;
  capacity: string | null;
  color: string | null;
  costHalala: number;
  suggestedPriceHalala: number;
  voiceSuggestedPriceHalala: number | null;
  priceInput: string;
};
type PricedCartLine = Omit<CartLine, "suggestedPriceHalala" | "voiceSuggestedPriceHalala" | "priceInput"> & { priceHalala: number };
type PaymentLine = { id: string; method: PaymentMethod; amount: string };
type QuickCustomerDraft = { name: string; phone: string; identityNumber: string };
type TradeInForm = {
  personName: string;
  identityNumber: string;
  imei: string;
  company: string;
  model: string;
  color: string;
  capacity: string;
  condition: "new" | "used";
  cost: string;
  purchasedAt: string;
};
type Invoice = {
  id: string;
  date: Date;
  branchName: string;
  lines: PricedCartLine[];
  payments: { label: string; amount: number }[];
  subtotal: number;
  tradeIn: { personName: string; imei: string; company: string; model: string; color: string; capacity: string; credit: number } | null;
  total: number;
  queued: boolean;
};
type SaleQueuePayload = { branchId?: number; items?: Array<{ imei?: string }> };

const arabicDigitMap: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

const paymentMethods: { value: PaymentMethod; label: string; shortLabel: string }[] = [
  { value: "cash", label: "نقد", shortLabel: "نقد" },
  { value: "mada_model", label: "مدى / نقاط بيع", shortLabel: "مدى" },
  { value: "card", label: "فيزا / بطاقة", shortLabel: "بطاقة" },
  { value: "bank_transfer", label: "تحويل بنكي", shortLabel: "تحويل" },
  { value: "tabby_model", label: "تابي", shortLabel: "تابي" },
  { value: "tamara_model", label: "تمارا", shortLabel: "تمارا" },
  { value: "emkan_model", label: "إمكان", shortLabel: "إمكان" },
  { value: "other", label: "طريقة أخرى", shortLabel: "أخرى" },
];

const blankPayment = (): PaymentLine => ({ id: crypto.randomUUID(), method: "cash", amount: "" });
const blankTradeIn = (): TradeInForm => ({
  personName: "",
  identityNumber: "",
  imei: "",
  company: "",
  model: "",
  color: "",
  capacity: "",
  condition: "used",
  cost: "",
  purchasedAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16),
});

function normalizeSearch(value: string) {
  return value
    .toLowerCase()
    .replace(/[٠-٩۰-۹]/g, digit => arabicDigitMap[digit] ?? digit)
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function rawMoneyValue(halala: number) {
  return (halala / 100).toFixed(2);
}

function paymentLabel(method: PaymentMethod) {
  return paymentMethods.find(item => item.value === method)?.label ?? method;
}

function PaymentMethodIcon({ method, size = 15 }: { method: PaymentMethod; size?: number }) {
  const Icon = method === "cash" ? Banknote : method === "bank_transfer" ? Landmark : method === "card" || method === "mada_model" ? CreditCard : Wallet;
  return <Icon size={size} aria-hidden="true" />;
}

export default function PosPage({ ownerId, branch, online, onQueueChange }: { ownerId: number; branch: BranchView | undefined; online: boolean; onQueueChange: () => void }) {
  const branchId = branch?.id ?? 0;
  const inventory = useBranchInventory(ownerId, branchId, online);
  const api = trpc.useUtils();
  const createSale = trpc.sales.create.useMutation();
  const createCustomer = trpc.customers.create.useMutation();
  const customers = trpc.customers.list.useQuery({ limit: 100 }, { enabled: online, retry: false, staleTime: 60_000 });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const voiceAssistantRef = useRef<HTMLDivElement>(null);

  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [payments, setPayments] = useState<PaymentLine[]>([blankPayment()]);
  const [customerId, setCustomerId] = useState<number | undefined>();
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [customerDraft, setCustomerDraft] = useState<QuickCustomerDraft>({ name: "", phone: "", identityNumber: "" });
  const [belowCostReason, setBelowCostReason] = useState("");
  const [tradeInEnabled, setTradeInEnabled] = useState(false);
  const [tradeIn, setTradeIn] = useState<TradeInForm>(blankTradeIn);
  const [voicePrice, setVoicePrice] = useState<number | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingSaleImeis, setPendingSaleImeis] = useState<Set<string>>(() => new Set());
  const [locallySoldImeis, setLocallySoldImeis] = useState<Set<string>>(() => new Set());
  const [queueChecked, setQueueChecked] = useState(false);
  const [assistantRequested, setAssistantRequested] = useState(false);
  const remoteSearch = trpc.inventory.search.useQuery({ query: search.trim(), branchId, limit: 30 }, {
    enabled: online && branchId > 0 && search.trim().length >= 2,
    retry: false,
    staleTime: 10_000,
  });

  const refreshPendingSaleImeis = useCallback(async () => {
    if (!branchId || ownerId <= 0) {
      setPendingSaleImeis(new Set());
      setQueueChecked(true);
      return;
    }
    setQueueChecked(false);
    try {
      const operations = await readQueue(ownerId, true);
      const queuedImeis = new Set<string>();
      for (const operation of operations) {
        if (operation.kind !== "sale" || (operation.status !== "queued" && operation.status !== "conflicted")) continue;
        const payload = operation.payload as SaleQueuePayload;
        if (payload.branchId !== branchId) continue;
        for (const item of payload.items ?? []) if (item.imei) queuedImeis.add(item.imei);
      }
      setPendingSaleImeis(queuedImeis);
    } catch {
      setQueueChecked(false);
      toast.error("تعذرت قراءة العمليات المحلية؛ لا تبدأ بيعاً جديداً حتى التحقق من التخزين.");
      return;
    }
    setQueueChecked(true);
  }, [branchId, ownerId]);

  useEffect(() => {
    setLocallySoldImeis(new Set());
    void refreshPendingSaleImeis();
  }, [refreshPendingSaleImeis]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const applySearch = (value: unknown) => {
      if (typeof value !== "string" || !value.trim()) return;
      setSearch(value.trim());
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    };
    const query = new URLSearchParams(window.location.search);
    applySearch(query.get("search"));
    if (query.get("camera") === "1") setScanOpen(true);
    if (query.get("assistant") === "1") setAssistantRequested(true);

    const onHeaderSearch = (event: Event) => {
      const detail = (event as CustomEvent<string | { search?: string; query?: string }>).detail;
      applySearch(typeof detail === "string" ? detail : detail?.search ?? detail?.query);
    };
    const onHeaderCamera = () => setScanOpen(true);
    const onHeaderAssistant = () => setAssistantRequested(true);
    window.addEventListener("branchpos-search", onHeaderSearch as EventListener);
    window.addEventListener("branchpos-camera", onHeaderCamera);
    window.addEventListener("branchpos-assistant", onHeaderAssistant);
    return () => {
      window.removeEventListener("branchpos-search", onHeaderSearch as EventListener);
      window.removeEventListener("branchpos-camera", onHeaderCamera);
      window.removeEventListener("branchpos-assistant", onHeaderAssistant);
    };
  }, []);

  useEffect(() => {
    if (!assistantRequested) return;
    const toggle = voiceAssistantRef.current?.querySelector<HTMLButtonElement>("button[aria-expanded='false']");
    toggle?.click();
    setAssistantRequested(false);
  }, [assistantRequested]);

  const unavailableImeis = useMemo(() => new Set([...pendingSaleImeis, ...locallySoldImeis]), [pendingSaleImeis, locallySoldImeis]);
  const availableDevices = useMemo(() => inventory.devices.filter(device => !unavailableImeis.has(device.imei)), [inventory.devices, unavailableImeis]);
  const matches = useMemo(() => {
    const terms = normalizeSearch(search).split(" ").filter(Boolean);
    if (!terms.length || !queueChecked) return [];
    if (online) return (remoteSearch.data ?? []).filter(device => !unavailableImeis.has(device.imei));
    return availableDevices.filter(device => {
      const searchable = normalizeSearch([device.imei, device.imei.slice(-4), device.company, device.model, device.color, device.capacity].filter(Boolean).join(" "));
      return terms.every(term => searchable.includes(term));
    }).slice(0, 8);
  }, [availableDevices, online, queueChecked, remoteSearch.data, search, unavailableImeis]);
  const customerMatches = useMemo(() => {
    const needle = normalizeSearch(customerSearch);
    if (needle.length < 2 || customerId) return [];
    return (customers.data ?? []).filter(item => normalizeSearch(`${item.name} ${item.phone ?? ""}`).includes(needle)).slice(0, 5);
  }, [customerSearch, customerId, customers.data]);

  const pricedCart = useMemo<Array<PricedCartLine | null>>(() => cart.map(line => {
    const priceHalala = parseHalala(line.priceInput);
    if (priceHalala === null) return null;
    const { suggestedPriceHalala: _suggestedPriceHalala, voiceSuggestedPriceHalala: _voiceSuggestedPriceHalala, priceInput: _priceInput, ...pricedLine } = line;
    return { ...pricedLine, priceHalala };
  }), [cart]);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("branchpos-draft", { detail: cart.length > 0 || tradeInEnabled }));
    return () => { window.dispatchEvent(new CustomEvent("branchpos-draft", { detail: false })); };
  }, [cart.length, tradeInEnabled]);
  const priceInputsValid = cart.length > 0 && pricedCart.every((line): line is PricedCartLine => line !== null && line.priceHalala > 0);
  const saleLines = pricedCart.filter((line): line is PricedCartLine => line !== null);
  const subtotal = saleLines.reduce((sum, line) => sum + line.priceHalala, 0);
  const tradeInCredit = tradeInEnabled ? (parseHalala(tradeIn.cost) ?? 0) : 0;
  const total = Math.max(0, subtotal - tradeInCredit);
  const tradeInImei = tradeIn.imei.replace(/[٠-٩۰-۹]/g, digit => arabicDigitMap[digit] ?? digit).replace(/\D/g, "");
  const tradeInDateIsValid = Boolean(tradeIn.purchasedAt && !Number.isNaN(new Date(tradeIn.purchasedAt).getTime()));
  const tradeInValid = !tradeInEnabled || Boolean(
    tradeIn.personName.trim() && tradeIn.identityNumber.trim() && /^\d{15}$/.test(tradeInImei) &&
    tradeIn.company.trim() && tradeIn.model.trim() && tradeIn.color.trim() && tradeIn.capacity.trim() &&
    tradeInDateIsValid && tradeInCredit > 0 && tradeInCredit < subtotal,
  );
  const parsedPayments = payments.map(line => ({ ...line, amountHalala: parseHalala(line.amount) }));
  const paid = parsedPayments.reduce((sum, line) => sum + (line.amountHalala ?? 0), 0);
  const paymentDelta = paid - total;
  const paymentAmountsValid = parsedPayments.every(line => line.amountHalala !== null && line.amountHalala > 0);
  const paymentsValid = parsedPayments.length > 0 && paymentAmountsValid && paymentDelta === 0 && total > 0;
  const belowCost = saleLines.some(line => line.priceHalala < line.costHalala);
  const saleReady = priceInputsValid && tradeInValid && paymentsValid && (!belowCost || (online && Boolean(belowCostReason.trim())));

  const addDevice = (device: (typeof inventory.devices)[number]) => {
    if (unavailableImeis.has(device.imei)) {
      toast.error("هذا الجهاز محفوظ في عملية بيع محلية بانتظار المزامنة ولا يمكن بيعه مرة أخرى من هذا الجهاز.");
      return;
    }
    if (cart.some(line => line.imei === device.imei)) {
      toast.info("هذا الجهاز موجود في السلة بالفعل");
      return;
    }
    setCart(current => [...current, {
      id: device.id,
      imei: device.imei,
      company: device.company,
      model: device.model,
      capacity: device.capacity,
      color: device.color,
      costHalala: device.costHalala,
      suggestedPriceHalala: device.priceHalala,
      voiceSuggestedPriceHalala: voicePrice,
      priceInput: "",
    }]);
    if (voicePrice !== null) {
      toast.info("أُضيف اقتراح السعر الصوتي للمراجعة؛ لم يُعتمد تلقائياً.");
      setVoicePrice(null);
    }
    setSearch("");
  };

  const updatePrice = (id: number, value: string) => {
    setCart(current => current.map(line => line.id === id ? { ...line, priceInput: value } : line));
  };
  const applySuggestedPrice = (id: number, priceHalala: number) => {
    setCart(current => current.map(line => line.id === id ? { ...line, priceInput: rawMoneyValue(priceHalala) } : line));
  };
  const addPayment = (method: PaymentMethod) => {
    setPayments(current => {
      const currentPaid = current.reduce((sum, line) => sum + (parseHalala(line.amount) ?? 0), 0);
      const remaining = total - currentPaid;
      return [...current, { id: crypto.randomUUID(), method, amount: remaining > 0 ? rawMoneyValue(remaining) : "" }];
    });
  };
  const updatePayment = (id: string, patch: Partial<PaymentLine>) => setPayments(current => current.map(line => line.id === id ? { ...line, ...patch } : line));
  const removePayment = (id: string) => setPayments(current => current.length <= 1 ? current : current.filter(line => line.id !== id));
  const updateTradeIn = (key: keyof TradeInForm, value: string) => setTradeIn(current => ({ ...current, [key]: value }));

  const applyCustomerDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    setCustomerDraft(current => ({
      name: fields.name ?? current.name,
      phone: fields.phone ?? current.phone,
      identityNumber: fields.identityNumber ?? current.identityNumber,
    }));
  };

  const applySaleDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    const deviceQuery = [fields.company, fields.model].filter(Boolean).join(" ");
    if (fields.imei) setSearch(fields.imei);
    else if (fields.imeiLast4) setSearch(fields.imeiLast4);
    else if (deviceQuery) setSearch(deviceQuery);
    if (fields.amountRiyal !== null && fields.amountRiyal > 0)
      setVoicePrice(Math.round(fields.amountRiyal * 100));
    if (fields.payments.length > 0) {
      const unsupportedPayments = fields.payments.filter(payment =>
        !paymentMethods.some(method => method.value === payment.method)
      );
      setPayments(fields.payments.map(payment => ({
        id: crypto.randomUUID(),
        method: paymentMethods.find(method => method.value === payment.method)?.value ?? "other",
        amount: payment.amountRiyal === null ? "" : payment.amountRiyal.toFixed(2),
      })));
      if (unsupportedPayments.length > 0)
        toast.warning("توجد وسيلة غير معروفة؛ عُرضت كطريقة أخرى حتى تراجعها وتختار الخيار المعتمد.");
    } else if (fields.paymentMethod && paymentMethods.some(method => method.value === fields.paymentMethod)) {
      setPayments(current => current.map((line, index) =>
        index === 0 ? { ...line, method: fields.paymentMethod as PaymentMethod } : line
      ));
    } else if (fields.paymentMethod === "other") {
      toast.warning("وسيلة الدفع المقروءة غير مفعّلة في نقطة البيع؛ اختر وسيلة متاحة يدوياً.");
    }
    if (fields.name || fields.phone || fields.identityNumber) {
      const exactMatches = (customers.data ?? []).filter(item =>
        fields.name && normalizeSearch(item.name) === normalizeSearch(fields.name)
      );
      if (exactMatches.length === 1 && (!fields.phone || exactMatches[0]?.phone === fields.phone)) {
        setCustomerId(exactMatches[0]!.id);
        setCustomerSearch("");
      } else {
        setCustomerDraft({
          name: fields.name ?? "",
          phone: fields.phone ?? "",
          identityNumber: fields.identityNumber ?? "",
        });
        setCustomerDialogOpen(true);
      }
    }
    toast.info("نُقلت الحقول المتعرّف عليها إلى مسودة البيع؛ راجع الجهاز والسعر والدفعات قبل الاعتماد.");
  };

  const applyTradeInDraft = (draft: AssistantFormDraft) => {
    const fields = draft.fields;
    setTradeIn(current => ({
      ...current,
      personName: fields.name ?? current.personName,
      identityNumber: fields.identityNumber ?? current.identityNumber,
      imei: fields.imei ?? fields.imeiLast4 ?? current.imei,
      company: fields.company ?? current.company,
      model: fields.model ?? current.model,
      color: fields.color ?? current.color,
      capacity: fields.capacity ?? current.capacity,
      condition: fields.condition ?? current.condition,
      cost: fields.amountRiyal !== null ? fields.amountRiyal.toFixed(2) : current.cost,
      purchasedAt: fields.purchasedAt
        ? fields.purchasedAt.includes("T")
          ? fields.purchasedAt
          : `${fields.purchasedAt}T${current.purchasedAt.split("T")[1] ?? "00:00"}`
        : current.purchasedAt,
    }));
    if (fields.purchasedAt && !fields.purchasedAt.includes("T"))
      toast.warning("تم التعرف على تاريخ الاستلام فقط؛ بقي الوقت الظاهر في الحقل، راجعه أو عدّله.");
    else toast.info("نُقلت بيانات الاستبدال إلى مسودة قابلة للتعديل؛ راجع IMEI والهوية والتكلفة.");
  };

  const saveQuickCustomer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!customerDraft.name.trim()) {
      toast.error("أدخل اسم العميل أولاً.");
      return;
    }
    try {
      const existing = (customers.data ?? []).filter(item =>
        normalizeSearch(item.name) === normalizeSearch(customerDraft.name)
      );
      const matched = existing.length === 1 &&
        (!customerDraft.phone || existing[0]?.phone === customerDraft.phone)
        ? existing[0]
        : undefined;
      const customerId = matched?.id ?? (await createCustomer.mutateAsync({
        name: customerDraft.name.trim(),
        ...(customerDraft.phone.trim() ? { phone: customerDraft.phone.trim() } : {}),
        ...(customerDraft.identityNumber.trim() ? { identityNumber: customerDraft.identityNumber.trim() } : {}),
        kind: "customer",
      })).customerId;
      setCustomerId(customerId);
      setCustomerSearch("");
      setCustomerDialogOpen(false);
      setCustomerDraft({ name: "", phone: "", identityNumber: "" });
      await customers.refetch();
      toast.success(matched ? "تم اختيار سجل العميل الموجود." : "تم حفظ العميل وإرفاقه بمسودة البيع.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ سجل العميل");
    }
  };

  const explainInvalidSale = () => {
    if (!cart.length) toast.error("اختر جهازاً واحداً على الأقل.");
    else if (!priceInputsValid) toast.error("أدخل سعر بيع صحيحاً لكل جهاز. الأسعار المقترحة لا تُعتمد تلقائياً.");
    else if (!tradeInValid) toast.error("أكمل جميع بيانات الاستبدال الإلزامية، بما فيها اللون والسعة وتاريخ الاستلام، وتحقق من قيمة الرصيد.");
    else if (!paymentAmountsValid) toast.error("أدخل مبلغاً صحيحاً أكبر من صفر لكل وسيلة دفع.");
    else if (paymentDelta !== 0) toast.error(paymentDelta > 0 ? `يوجد مبلغ زائد قدره ${formatSar(paymentDelta)}.` : `المتبقي للتحصيل ${formatSar(Math.abs(paymentDelta))}.`);
    else if (belowCost && !online) toast.error("اعتماد بيع بأقل من التكلفة يتطلب اتصالاً للتحقق من صلاحية المدير.");
    else if (belowCost && !belowCostReason.trim()) toast.error("اكتب سبب البيع بأقل من التكلفة ليُسجل في سجل التدقيق.");
    else toast.error("راجع بيانات البيع قبل المتابعة.");
  };

  const requestConfirmation = () => {
    if (!saleReady) {
      explainInvalidSale();
      return;
    }
    setConfirmationOpen(true);
  };

  const completeSale = async () => {
    if (!branch || !saleReady) {
      explainInvalidSale();
      return;
    }
    const transactionId = crypto.randomUUID();
    const tradeInPayload = tradeInEnabled ? {
      personName: tradeIn.personName.trim(),
      identityNumber: tradeIn.identityNumber.trim(),
      imei: tradeInImei,
      company: tradeIn.company.trim(),
      model: tradeIn.model.trim(),
      color: tradeIn.color.trim(),
      capacity: tradeIn.capacity.trim(),
      condition: tradeIn.condition,
      costHalala: tradeInCredit,
      purchasedAt: new Date(tradeIn.purchasedAt),
    } : undefined;
    const payload = {
      transactionId,
      branchId,
      ...(customerId ? { customerId } : {}),
      ...(tradeInPayload ? { tradeIn: tradeInPayload } : {}),
      ...(belowCost ? { belowCostReason: belowCostReason.trim() } : {}),
      subtotalHalala: subtotal,
      totalHalala: total,
      status: online ? "completed" as const : "pending_sync" as const,
      items: saleLines.map(line => ({ imei: line.imei, unitPriceHalala: line.priceHalala })),
      payments: parsedPayments.map(line => ({ method: line.method, amountHalala: line.amountHalala! })),
    };
    const invoiceDraft: Invoice = {
      id: transactionId,
      date: new Date(),
      branchName: branch.name,
      lines: saleLines,
      payments: parsedPayments.map(line => ({ label: paymentLabel(line.method), amount: line.amountHalala ?? 0 })),
      subtotal,
      tradeIn: tradeInPayload ? {
        personName: tradeInPayload.personName,
        imei: tradeInPayload.imei,
        company: tradeInPayload.company,
        model: tradeInPayload.model,
        color: tradeInPayload.color,
        capacity: tradeInPayload.capacity,
        credit: tradeInCredit,
      } : null,
      total,
      queued: !online,
    };

    setBusy(true);
    try {
      if (!online) {
        await enqueue("sale", payload, ownerId);
        const soldImeis = new Set(saleLines.map(line => line.imei));
        setLocallySoldImeis(current => new Set([...current, ...soldImeis]));
        setPendingSaleImeis(current => new Set([...current, ...soldImeis]));
        await writeSnapshot(ownerId, branch.id, inventory.devices.filter(device => !soldImeis.has(device.imei))).catch(() => undefined);
        setInvoice(invoiceDraft);
        onQueueChange();
        toast.success("حُفظ البيع محلياً كعملية واحدة؛ سيُزامن البيع والاستبدال معاً عند عودة الإنترنت.");
      } else {
        const result = await createSale.mutateAsync(payload);
        await Promise.all([
          api.inventory.list.invalidate(),
          api.sales.list.invalidate(),
          ...(tradeInPayload ? [api.purchases.list.invalidate()] : []),
        ]).catch(() => undefined);
        setInvoice({ ...invoiceDraft, id: result.transactionId ?? transactionId });
        toast.success("سُجلت الفاتورة في النظام.");
      }
      setConfirmationOpen(false);
      setCart([]);
      setPayments([blankPayment()]);
      setCustomerId(undefined);
      setCustomerSearch("");
      setBelowCostReason("");
      setTradeInEnabled(false);
      setTradeIn(blankTradeIn());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ عملية البيع.");
    } finally {
      setBusy(false);
    }
  };

  if (!branch) {
    return <section className="panel empty-state"><div><div className="empty-state-icon"><CircleDollarSign size={22} /></div><strong>يلزم اختيار فرع</strong><p>اختر أحد الفروع المخصصة لك قبل بدء البيع.</p></div></section>;
  }

  return <main className="pos-page" dir="rtl">
    <header className="pos-page-heading">
      <div>
        <span className="pos-eyebrow">بيع جهاز</span>
        <h2>ابحث عن الجهاز وابدأ البيع</h2>
        <p>تُراجع الأسعار وطرق الدفع قبل اعتماد العملية. لا تُطبع الفاتورة تلقائياً.</p>
      </div>
      <div className={`pos-connection ${online ? "online" : "offline"}`}><span className="pos-status-dot" />{online ? "متصل بالخادم" : "حفظ محلي مشفر"}</div>
    </header>

    <div className="pos-workspace">
      <div className="pos-primary-column">
        <section className="pos-card pos-search-card" aria-label="البحث في المخزون">
          <div className="pos-card-heading">
            <div><h3><Search size={18} /> ابحث في مخزون الفرع</h3><p>IMEI كامل أو آخر 4 أرقام أو اسم الشركة والطراز.</p></div>
          </div>
          <label className="pos-search-field">
            <Search size={19} aria-hidden="true" />
            <input
              ref={searchInputRef}
              value={search}
              onChange={event => setSearch(event.target.value)}
              onKeyDown={event => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (matches.length === 1) addDevice(matches[0]);
                else if (matches.length > 1) toast.info("توجد عدة نتائج؛ اختر الجهاز الصحيح من القائمة قبل إضافته.");
              }}
              placeholder="ابحث بالـ IMEI أو باسم الجهاز"
              autoComplete="off"
              aria-describedby="pos-search-help"
            />
            <button type="button" className="pos-camera-button" onClick={() => setScanOpen(true)} aria-label="مسح IMEI بالكاميرا"><Camera size={19} /></button>
          </label>
          <p id="pos-search-help" className="pos-search-help">اضغط Enter للإضافة فقط عندما تكون النتيجة الوحيدة واضحة. الأرقام العربية مدعومة.</p>
          {search && <div className="pos-search-results" aria-live="polite">
            {!queueChecked ? <div className="pos-no-results">جارٍ التحقق من العمليات المحلية المحفوظة…</div>
              : online && remoteSearch.isFetching ? <div className="pos-no-results">جارٍ البحث في المخزون المتاح للفرع…</div>
              : online && remoteSearch.error ? <div className="pos-no-results">تعذر البحث في المخزون المركزي. تحقق من الاتصال ثم أعد المحاولة.</div>
              : matches.length === 0 ? <div className="pos-no-results">{inventory.cached ? "لا توجد مطابقة ضمن آخر نسخة مخزون محفوظة أو الجهاز محفوظ لبيع محلي." : "لم يُعثر على جهاز متاح مطابق."}</div>
              : <>
                {matches.length > 1 && <p className="pos-result-review"><AlertTriangle size={15} /> توجد {matches.length.toLocaleString("ar-SA")} نتائج؛ اختر الجهاز الصحيح بعد مراجعة IMEI.</p>}
                {matches.map(device => <button type="button" key={device.id} className="pos-device-result" onClick={() => addDevice(device)}>
                  <span className="pos-device-icon"><Smartphone size={19} /></span>
                  <span className="pos-result-main"><b>{device.company} {device.model}</b><small><span className="imei" dir="ltr">{device.imei}</span>{[device.capacity, device.color].filter(Boolean).length > 0 && <> · {[device.capacity, device.color].filter(Boolean).join(" · ")}</>}</small></span>
                  <span className="pos-result-suggestion">مقترح<br /><strong>{formatSar(device.priceHalala)}</strong></span>
                  <Plus size={17} aria-hidden="true" />
                </button>)}
              </>}
          </div>}
          {voicePrice !== null && <div className="pos-voice-suggestion"><CircleDollarSign size={16} /><span>اقتراح المساعد: <b>{formatSar(voicePrice)}</b> — يظهر بجانب الجهاز للمراجعة ولا يُطبق تلقائياً.</span></div>}
          <div ref={voiceAssistantRef}><VoiceCommandAssistant formKind="sale" disabled={!online} onApply={applySaleDraft} /></div>
        </section>

        <section className="pos-card pos-cart-card" aria-label="الأجهزة في السلة">
          <div className="pos-card-heading pos-card-heading-actions">
            <div><h3><ShoppingCart size={18} /> الأجهزة في الفاتورة <span className="pos-count-badge">{cart.length.toLocaleString("ar-SA")}</span></h3><p>أدخل سعر البيع لكل جهاز؛ السعر المقترح اختياري ولا يُعتمد دون اختيارك.</p></div>
            <button type="button" className="button small" onClick={() => setCart([])} disabled={!cart.length}><Trash2 size={14} /> تفريغ السلة</button>
          </div>
          {!cart.length ? <div className="pos-cart-empty"><Smartphone size={24} /><div><strong>لا توجد أجهزة في السلة</strong><span>استخدم البحث أو الكاميرا لإضافة IMEI محدد من مخزون الفرع.</span></div></div>
            : <div className="pos-cart-lines">{cart.map(line => {
              const parsedPrice = parseHalala(line.priceInput);
              const suggestions = Array.from(new Set([line.voiceSuggestedPriceHalala, line.suggestedPriceHalala].filter((value): value is number => typeof value === "number" && value >= 0)));
              return <article className="pos-cart-line" key={line.imei}>
                <div className="pos-cart-device"><span className="pos-line-device-icon"><Smartphone size={18} /></span><div><b>{line.company} {line.model}</b><span className="imei" dir="ltr">IMEI {line.imei}</span><small>{[line.capacity, line.color].filter(Boolean).join(" · ") || "تفاصيل إضافية غير مسجلة"}</small></div></div>
                <div className="pos-price-editor">
                  <label htmlFor={`price-${line.id}`}>سعر البيع <span>(ر.س)</span></label>
                  <input id={`price-${line.id}`} dir="ltr" inputMode="decimal" value={line.priceInput} onChange={event => updatePrice(line.id, event.target.value)} placeholder="أدخل السعر" aria-invalid={Boolean(line.priceInput && (parsedPrice === null || parsedPrice <= 0))} />
                  <div className="pos-price-meta"><span>التكلفة {formatSar(line.costHalala)}</span>{suggestions.map((suggestion, index) => <button type="button" key={`${line.imei}-${suggestion}`} onClick={() => applySuggestedPrice(line.id, suggestion)}>{index === 0 && line.voiceSuggestedPriceHalala === suggestion ? "استخدم اقتراح المساعد" : "استخدم المقترح"} {formatSar(suggestion)}</button>)}</div>
                </div>
                <button type="button" className="pos-remove-line" onClick={() => setCart(current => current.filter(item => item.imei !== line.imei))} aria-label={`إزالة ${line.company} ${line.model}`}><X size={18} /></button>
              </article>;
            })}</div>}
        </section>

        <section className="pos-card pos-tradein-card" aria-label="استبدال جهاز من العميل">
          <div className="pos-card-heading pos-card-heading-actions">
            <div><h3><Users size={18} /> استبدال جهاز من العميل <span className="pos-optional-badge">اختياري</span></h3><p>يُحفظ البيع والجهاز المستلم كعملية واحدة، أو ينتظران المزامنة معاً عند العمل دون اتصال.</p></div>
            <button type="button" className={`button small ${tradeInEnabled ? "pos-expanded-button" : ""}`} onClick={() => { setTradeInEnabled(enabled => !enabled); if (tradeInEnabled) setTradeIn(blankTradeIn()); }} aria-expanded={tradeInEnabled}><Plus size={14} /> {tradeInEnabled ? "إزالة الاستبدال" : "إضافة استبدال"}<ChevronDown size={14} className={tradeInEnabled ? "pos-chevron-open" : ""} /></button>
          </div>
          {tradeInEnabled && <div className="pos-tradein-fields">
            <div className="pos-field-wide"><VoiceCommandAssistant formKind="purchase" disabled={!online} onApply={applyTradeInDraft} /></div>
            <div className="form-field"><label>اسم العميل / البائع *</label><input value={tradeIn.personName} onChange={event => updateTradeIn("personName", event.target.value)} maxLength={160} required /></div>
            <div className="form-field"><label>رقم الهوية *</label><input dir="ltr" inputMode="numeric" value={tradeIn.identityNumber} onChange={event => updateTradeIn("identityNumber", event.target.value)} maxLength={64} required /></div>
            <div className="form-field pos-field-wide"><label>IMEI للجهاز المستلم (15 رقماً) *</label><input dir="ltr" inputMode="numeric" value={tradeIn.imei} onChange={event => updateTradeIn("imei", event.target.value.replace(/[^0-9٠-٩۰-۹]/g, "").slice(0, 15))} placeholder="15 رقماً" required /><span className="form-hint">يُسجل الجهاز المستلم كشراء مرتبط بهذه الفاتورة بعد المراجعة.</span></div>
            <div className="form-field"><label>الشركة *</label><input value={tradeIn.company} onChange={event => updateTradeIn("company", event.target.value)} maxLength={100} required /></div>
            <div className="form-field"><label>الطراز *</label><input value={tradeIn.model} onChange={event => updateTradeIn("model", event.target.value)} maxLength={120} required /></div>
            <div className="form-field"><label>اللون *</label><input value={tradeIn.color} onChange={event => updateTradeIn("color", event.target.value)} maxLength={60} required /></div>
            <div className="form-field"><label>السعة *</label><input value={tradeIn.capacity} onChange={event => updateTradeIn("capacity", event.target.value)} placeholder="مثال: 256 GB" maxLength={40} required /></div>
            <div className="form-field"><label>الحالة *</label><select value={tradeIn.condition} onChange={event => updateTradeIn("condition", event.target.value as TradeInForm["condition"])}><option value="used">مستخدم</option><option value="new">جديد</option></select></div>
            <div className="form-field"><label>قيمة الاستبدال (ر.س) *</label><input dir="ltr" inputMode="decimal" value={tradeIn.cost} onChange={event => updateTradeIn("cost", event.target.value)} placeholder="0.00" required /></div>
            <div className="form-field"><label>تاريخ ووقت الاستلام *</label><input type="datetime-local" value={tradeIn.purchasedAt} onChange={event => updateTradeIn("purchasedAt", event.target.value)} required /></div>
            {tradeInCredit >= subtotal && tradeInCredit > 0 && <div className="pos-field-wide pos-inline-error">يجب أن تكون قيمة الاستبدال أقل من إجمالي الأجهزة المباعة حتى يبقى مبلغ قابل للتحصيل.</div>}
          </div>}
        </section>
      </div>

      <aside className="pos-checkout-column">
        <section className="pos-card pos-payment-card" aria-label="تقسيم مبلغ الدفع">
          <div className="pos-card-heading"><div><h3><CircleDollarSign size={18} /> تقسيم مبلغ الدفع</h3><p>اضغط على أي وسيلة لإضافة سطر جديد بالمبلغ المتبقي. يمكن تكرار الوسيلة نفسها.</p></div></div>
          <div className="pos-method-chips" aria-label="إضافة وسيلة دفع">
            {paymentMethods.map(method => <button type="button" key={method.value} className="pos-method-chip" onClick={() => addPayment(method.value)}><PaymentMethodIcon method={method.value} /><span>{method.shortLabel}</span><Plus size={13} /></button>)}
          </div>
          <div className="pos-payment-lines">
            {payments.map((line, index) => <div className="pos-payment-row" key={line.id}>
              <div className="pos-payment-select"><PaymentMethodIcon method={line.method} /><select aria-label={`وسيلة الدفع ${index + 1}`} value={line.method} onChange={event => updatePayment(line.id, { method: event.target.value as PaymentMethod })}>{paymentMethods.map(method => <option key={method.value} value={method.value}>{method.label}</option>)}</select></div>
              <input dir="ltr" inputMode="decimal" placeholder="0.00" value={line.amount} onChange={event => updatePayment(line.id, { amount: event.target.value })} aria-label={`مبلغ ${paymentLabel(line.method)}`} />
              <button type="button" className="pos-payment-remove" onClick={() => removePayment(line.id)} disabled={payments.length <= 1} aria-label="حذف سطر الدفع"><Minus size={17} /></button>
            </div>)}
          </div>
          <div className="pos-payment-balance">
            <span>إجمالي الدفعات <b>{formatSar(paid)}</b></span>
            <strong className={paymentsValid ? "is-settled" : paymentDelta > 0 ? "is-overpaid" : "is-remaining"}>{paymentsValid ? "المبلغ موزع بالكامل" : !paymentAmountsValid ? "أدخل مبالغ صحيحة" : paymentDelta > 0 ? `مبلغ زائد ${formatSar(paymentDelta)}` : `المتبقي ${formatSar(Math.abs(paymentDelta))}`}</strong>
          </div>
        </section>

        <section className="pos-summary-card" aria-label="ملخص البيع">
          <div className="pos-summary-top"><span>ملخص البيع</span><b>{branch.name}</b></div>
          <div className="pos-summary-total"><small>المبلغ المستحق</small><strong>{formatSar(total)}</strong><span>{cart.length.toLocaleString("ar-SA")} جهاز</span></div>
          <div className="pos-summary-lines">
            <span>إجمالي الأجهزة <b>{formatSar(subtotal)}</b></span>
            {tradeInEnabled && <span className="pos-summary-tradein">خصم الاستبدال <b>− {formatSar(tradeInCredit)}</b></span>}
            <span>عدد أسطر الدفع <b>{payments.length.toLocaleString("ar-SA")}</b></span>
          </div>
          <div className="form-field pos-customer-picker"><label htmlFor="customer-search">العميل (اختياري)</label>{customerId ? <div className="pos-selected-customer"><Users size={15} /><span>{customers.data?.find(item => item.id === customerId)?.name ?? `عميل #${customerId}`}</span><button type="button" onClick={() => { setCustomerId(undefined); setCustomerSearch(""); }} aria-label="إزالة العميل"><X size={15} /></button></div> : <><div className="pos-customer-add-row"><input id="customer-search" value={customerSearch} onChange={event => setCustomerSearch(event.target.value)} placeholder="ابحث بالاسم أو رقم الهاتف" autoComplete="off" /><button type="button" className="text-button" disabled={!online} onClick={() => { setCustomerDraft({ name: customerSearch, phone: "", identityNumber: "" }); setCustomerDialogOpen(true); }}>إضافة سجل</button></div>{customerMatches.length > 0 && <div className="pos-customer-matches">{customerMatches.map(item => <button type="button" key={item.id} onClick={() => { setCustomerId(item.id); setCustomerSearch(""); }}><span><b>{item.name}</b><small>{item.phone || "بدون رقم هاتف"}</small></span><span>اختيار</span></button>)}</div>}</>}</div>
          {belowCost && <div className="pos-notice pos-warning"><AlertTriangle size={17} /><div><strong>سعر أقل من التكلفة</strong><p>يتطلب موافقة مدير مخوّل واتصالاً بالخادم.</p><textarea rows={2} value={belowCostReason} onChange={event => setBelowCostReason(event.target.value)} placeholder="سبب اعتماد السعر" maxLength={500} /></div></div>}
          {!online && <div className="pos-notice pos-warning"><AlertTriangle size={17} /><div><strong>عملية محلية بانتظار المزامنة</strong><p>لن تظهر مركزياً قبل عودة الإنترنت. التسويات الإلكترونية تبقى غير مؤكدة.</p></div></div>}
          <div className="pos-notice pos-neutral"><CircleDollarSign size={17} /><div><strong>التسوية غير مؤكدة · ZATCA غير مهيأة</strong><p>تحقق من جهاز الدفع أو التحويل؛ لا توجد فوترة إلكترونية رسمية مفعّلة حالياً.</p></div></div>
          <button type="button" className="button primary pos-review-button" onClick={requestConfirmation} disabled={busy || !saleReady}><Check size={18} /> مراجعة واعتماد البيع</button>
          {!saleReady && <p className="pos-review-hint">لا يتاح الاعتماد إلا عند تطابق مجموع الدفعات مع المستحق تماماً.</p>}
        </section>
      </aside>
    </div>

    {scanOpen && <ImeiCameraScanner onCapture={value => setSearch(value)} onClose={() => setScanOpen(false)} />}
    {confirmationOpen && <ConfirmSaleDialog branchName={branch.name} lines={saleLines} payments={parsedPayments.map(line => ({ label: paymentLabel(line.method), amount: line.amountHalala ?? 0 }))} subtotal={subtotal} total={total} tradeIn={tradeInEnabled ? { company: tradeIn.company, model: tradeIn.model, imei: tradeInImei, color: tradeIn.color, capacity: tradeIn.capacity, credit: tradeInCredit } : null} online={online} busy={busy} onCancel={() => setConfirmationOpen(false)} onConfirm={() => void completeSale()} />}
    {invoice && <InvoiceDialog invoice={invoice} onClose={() => setInvoice(null)} />}
    {customerDialogOpen && <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="quick-customer-title"><section className="modal pos-quick-customer-modal"><header className="modal-header"><div><span className="pos-eyebrow">سجل العميل</span><h3 id="quick-customer-title">إضافة العميل إلى مسودة البيع</h3><p>يمكنك كتابة البيانات أو وصفها بالصوت؛ لا يُحفظ السجل إلا بعد الضغط على الزر أدناه.</p></div><button type="button" className="close-btn" onClick={() => setCustomerDialogOpen(false)} aria-label="إغلاق"><X size={18} /></button></header><div className="modal-body"><VoiceCommandAssistant formKind="customer" disabled={!online} onApply={applyCustomerDraft} /><form onSubmit={saveQuickCustomer}><div className="form-grid"><div className="form-field"><label>اسم العميل *</label><input autoFocus value={customerDraft.name} onChange={event => setCustomerDraft(current => ({ ...current, name: event.target.value }))} maxLength={160} required /></div><div className="form-field"><label>رقم الهاتف</label><input dir="ltr" inputMode="tel" autoComplete="off" value={customerDraft.phone} onChange={event => setCustomerDraft(current => ({ ...current, phone: event.target.value }))} maxLength={32} /></div><div className="form-field"><label>رقم الهوية (اختياري)</label><input autoComplete="off" value={customerDraft.identityNumber} onChange={event => setCustomerDraft(current => ({ ...current, identityNumber: event.target.value }))} maxLength={64} /></div></div><div className="notice" style={{ marginTop: 12 }}><AlertTriangle size={15} /><div>راجع الاسم وأرقام العميل؛ رقم الهوية يُشفّر عند حفظ السجل.</div></div><div className="modal-actions"><button className="button primary" type="submit" disabled={!online || createCustomer.isPending || !customerDraft.name.trim()}>{createCustomer.isPending ? "جارٍ الحفظ…" : "حفظ العميل واختياره"}</button><button className="button" type="button" onClick={() => setCustomerDialogOpen(false)}>إلغاء</button></div></form></div></section></div>}
  </main>;
}

function ConfirmSaleDialog({ branchName, lines, payments, subtotal, total, tradeIn, online, busy, onCancel, onConfirm }: {
  branchName: string;
  lines: PricedCartLine[];
  payments: { label: string; amount: number }[];
  subtotal: number;
  total: number;
  tradeIn: { company: string; model: string; imei: string; color: string; capacity: string; credit: number } | null;
  online: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sale-confirm-title">
    <section className="modal pos-confirm-modal">
      <header className="modal-header"><div><span className="pos-eyebrow">مراجعة قبل التسجيل</span><h3 id="sale-confirm-title">هل تريد اعتماد هذا البيع؟</h3><p>راجع IMEI وتقسيم الدفعات. لن تُطبع الفاتورة تلقائياً بعد التسجيل.</p></div><button type="button" className="close-btn" onClick={onCancel} disabled={busy} aria-label="إغلاق"><X size={18} /></button></header>
      <div className="modal-body pos-confirm-body">
        <div className="pos-confirm-branch"><span>الفرع</span><b>{branchName}</b><span className={online ? "tag good" : "tag warn"}>{online ? "سيُسجل الآن" : "سيُحفظ محلياً"}</span></div>
        <section><h4>الأجهزة ({lines.length.toLocaleString("ar-SA")})</h4><div className="pos-confirm-list">{lines.map(line => <div key={line.imei}><span><b>{line.company} {line.model}</b><small className="imei" dir="ltr">IMEI {line.imei}</small></span><strong>{formatSar(line.priceHalala)}</strong></div>)}</div></section>
        {tradeIn && <section><h4>جهاز الاستبدال المرتبط</h4><div className="pos-confirm-tradein"><span><b>{tradeIn.company} {tradeIn.model}</b><small className="imei" dir="ltr">IMEI {tradeIn.imei}</small><small>{tradeIn.capacity} · {tradeIn.color}</small></span><strong>− {formatSar(tradeIn.credit)}</strong></div><p className="pos-confirm-atomic">سيُحفظ جهاز الاستبدال والبيع معاً في نفس العملية.</p></section>}
        <section><h4>تقسيم الدفع</h4><div className="pos-confirm-list">{payments.map((payment, index) => <div key={`${payment.label}-${index}`}><span>{payment.label}</span><strong>{formatSar(payment.amount)}</strong></div>)}</div></section>
        <div className="pos-confirm-total"><span>إجمالي الأجهزة <b>{formatSar(subtotal)}</b></span><span>المبلغ المستحق <strong>{formatSar(total)}</strong></span></div>
        <div className="pos-confirm-disclaimer"><AlertTriangle size={16} /><span>التسوية الإلكترونية غير مؤكدة وZATCA غير مهيأة. راجع جهاز الدفع أو التحويل قبل تسليم الجهاز.</span></div>
      </div>
      <footer className="modal-actions"><button type="button" className="button" onClick={onCancel} disabled={busy}>رجوع للتعديل</button><button type="button" className="button primary" onClick={onConfirm} disabled={busy}>{busy ? "جارٍ التسجيل…" : online ? "اعتماد وتسجيل البيع" : "اعتماد وحفظ محلياً"}</button></footer>
    </section>
  </div>;
}

function InvoiceDialog({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="معاينة الفاتورة"><section className="modal invoice-modal">
    <div className="modal-header no-print"><div><h3>معاينة الفاتورة</h3><p>{invoice.queued ? "محفوظة محلياً — تنتظر المزامنة" : "مسجلة في النظام"}</p></div><button type="button" className="close-btn" onClick={onClose} aria-label="إغلاق"><X size={16} /></button></div>
    <div className="modal-body"><article className="receipt-paper" id="receipt-paper">
      <div className="receipt-head"><div className="brand-mark receipt-mark">M</div><b>فاتورة بيع أجهزة جوال</b><div>{invoice.branchName}</div><small>ZATCA غير مهيأة · التسوية غير مؤكدة</small></div>
      <div className="receipt-line"><span>رقم الفاتورة</span><span className="imei receipt-full-id" dir="ltr">{invoice.id}</span></div>
      <div className="receipt-line"><span>التاريخ</span><span>{new Intl.DateTimeFormat("ar-SA", { dateStyle: "short", timeStyle: "short" }).format(invoice.date)}</span></div><hr />
      {invoice.lines.map(line => <div key={line.imei}><div className="receipt-line"><b>{line.company} {line.model}</b><span>{formatSar(line.priceHalala)}</span></div><div className="receipt-imei" dir="ltr">IMEI: {line.imei}</div></div>)}
      {invoice.tradeIn && <><hr /><div className="receipt-line"><b>جهاز مستلم بالاستبدال</b><span>{formatSar(invoice.tradeIn.credit)}</span></div><div className="receipt-line"><span>{invoice.tradeIn.company} {invoice.tradeIn.model}</span><span>{invoice.tradeIn.capacity} · {invoice.tradeIn.color}</span></div><div className="receipt-imei" dir="ltr">IMEI: {invoice.tradeIn.imei}</div></>}
      <hr /><div className="receipt-line"><span>إجمالي الأجهزة</span><b>{formatSar(invoice.subtotal)}</b></div>
      {invoice.tradeIn && <div className="receipt-line"><span>خصم الاستبدال</span><b>− {formatSar(invoice.tradeIn.credit)}</b></div>}
      <div className="receipt-line"><b>المبلغ المستحق</b><b>{formatSar(invoice.total)}</b></div>
      <div className="receipt-payments"><b>تفصيل الدفع</b>{invoice.payments.map((payment, index) => <div className="receipt-line" key={`${payment.label}-${index}`}><span>{payment.label}</span><span>{formatSar(payment.amount)}</span></div>)}</div>
      <div className="receipt-status">{invoice.queued ? "بانتظار المزامنة المركزية؛ التسوية تحتاج تحققاً" : "سُجلت العملية؛ التسوية تحتاج تحققاً منفصلاً"}</div><div className="receipt-thanks">شكراً لزيارتكم</div>
    </article>
    <div className="modal-actions no-print"><button type="button" className="button primary" onClick={() => window.print()}><Printer size={15} /> طباعة بعد المراجعة</button><button type="button" className="button" onClick={onClose}>إغلاق</button></div>
    <p className="form-hint no-print">الطباعة عبر نافذة المتصفح حالياً؛ يتطلب القطع التلقائي اختبار اتصال ESC/POS بالطابعة CN710-UEB على الجهاز الفعلي.</p>
    </div>
  </section></div>;
}
