import StockAdditionPanel from "@/inventory/StockAdditionPanel";
import StockAdditionHistory from "@/inventory/StockAdditionHistory";
import ImeiCameraScanner from "@/components/ImeiCameraScanner";
import { useBranchInventory } from "@/hooks/useBranchInventory";
import { trpc } from "@/lib/trpc";
import { formatSar } from "@/lib/money";
import type { BranchView } from "@/lib/types";
import { Camera, LayoutGrid, List, Package, Plus, RefreshCw, Search, Smartphone, ArrowUpLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";

function normalize(value: string) { return value.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).toLowerCase().trim(); }
export default function InventoryPage({ ownerId, branch, online, onQueueChange = () => undefined }: { ownerId: number; branch: BranchView | undefined; online: boolean; onQueueChange?: () => void }) {
  const [, navigate] = useLocation();
  const inventory = useBranchInventory(ownerId, branch?.id ?? 0, online);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [view, setView] = useState<"cards" | "table">("cards");
  const [condition, setCondition] = useState("all");
  const [company, setCompany] = useState("all");
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(search.trim()), 220); return () => window.clearTimeout(timer); }, [search]);
  const remote = trpc.inventory.search.useQuery({ query: debounced, branchId: branch?.id, limit: 30 }, { enabled: online && Boolean(branch) && debounced.length >= 2, retry: false });
  const source = online && debounced.length >= 2 ? remote.data ?? [] : inventory.devices;
  const rows = useMemo(() => source.filter(device => {
    const haystack = normalize([device.imei, device.company, device.model, device.color, device.capacity].join(" "));
    return normalize(search).split(/\s+/).every(word => haystack.includes(word)) && (condition === "all" || device.condition === condition) && (company === "all" || device.company === company);
  }), [source, search, condition, company]);
  const companies = [...new Set(inventory.devices.map(device => device.company))].sort();
  const sale = (imei: string) => navigate(`/pos?search=${encodeURIComponent(imei)}`);
  const loading = inventory.loading || (debounced.length >= 2 && remote.isFetching);
  if (!branch) return <section className="panel empty-state"><div><div className="empty-state-icon"><Package size={26} /></div><strong>اختر الفرع الذي تريد استعراضه</strong><p>كل جهاز مرتبط بفرعه ورقم IMEI الخاص به.</p></div></section>;
  return <div>
    <div className="page-heading"><div><h2>مخزونك، بكل وضوح</h2><p>اعثر على الجهاز المناسب، راجع تفاصيله وابدأ البيع من نفس المكان.</p></div><button className="button primary" onClick={() => setAdding(true)}><Plus size={17} /> إضافة مخزون</button></div>
    {adding && <StockAdditionPanel ownerId={ownerId} branch={branch} online={online} onQueueChange={onQueueChange} onSaved={() => { if (online) void inventory.refresh(); }} onClose={() => setAdding(false)} />}
    <p className="form-hint">إضافة المخزون لا تتطلب بيانات بائع. <button className="text-button" onClick={() => navigate("/purchases")}>شراء جهاز من عميل أو مورد</button> يبقى بنموذجه وقواعده المستقلة.</p>
    <div className="inventory-summary"><div><span>الأجهزة المعروضة</span><strong>{rows.length.toLocaleString("ar-SA")}</strong></div><div><span>تكلفة الأجهزة المعروضة</span><strong>{formatSar(rows.reduce((sum, device) => sum + device.costHalala, 0))}</strong></div><div><span>الفرع</span><strong style={{ fontSize: 17 }}>{branch.name}</strong></div></div>
    <div className="filters-row"><div className="filters-left"><label className="search-field"><Search size={18} /><input aria-label="البحث في مخزون الفرع" value={search} onChange={event => setSearch(event.target.value)} placeholder="IMEI، آخر ٤ أرقام أو اسم الجهاز" /><button className="search-scan" onClick={() => setScanOpen(true)} aria-label="مسح IMEI بالكاميرا"><Camera size={17} /></button></label><select className="inventory-filter" aria-label="تصفية الشركة" value={company} onChange={event => setCompany(event.target.value)}><option value="all">كل الشركات</option>{companies.map(name => <option key={name}>{name}</option>)}</select><select className="inventory-filter" aria-label="حالة الجهاز" value={condition} onChange={event => setCondition(event.target.value)}><option value="all">كل الحالات</option><option value="new">جديد</option><option value="used">مستخدم</option></select></div><div className="filters-left"><button className="icon-quiet" aria-label="تحديث المخزون" disabled={!online} onClick={() => { void inventory.refresh(); if (debounced.length >= 2) void remote.refetch(); }}><RefreshCw size={18} /></button><div className="inventory-switch"><button className={view === "cards" ? "active" : ""} onClick={() => setView("cards")} aria-label="عرض البطاقات" aria-pressed={view === "cards"}><LayoutGrid size={17} /></button><button className={view === "table" ? "active" : ""} onClick={() => setView("table")} aria-label="عرض الجدول" aria-pressed={view === "table"}><List size={18} /></button></div></div></div>
    {!online && <div className="notice warning" style={{ marginBottom: 20 }}><Package size={18} /><div><strong>آخر مخزون محفوظ على هذا المتصفح</strong>لا يشمل تغييرات لم تصل من الخادم؛ تحقق من الجهاز فعلياً قبل البيع.</div></div>}
    {(inventory.error || remote.error) && online && <div className="error-inline">تعذر تحميل بعض البيانات. تحقق من الاتصال وأعد المحاولة.</div>}
    {loading ? <section className="panel"><div className="skeleton" /><div className="skeleton" style={{ marginTop: 15 }} /><div className="skeleton" style={{ marginTop: 15 }} /></section> : !rows.length ? <section className="panel empty-state"><div><div className="empty-state-icon"><Smartphone size={25} /></div><strong>{search || condition !== "all" || company !== "all" ? "لم نعثر على جهاز مطابق" : "ابدأ بأول جهاز في المخزون"}</strong><p>{search ? "جرّب الرقم كاملاً أو آخر أربعة أرقام أو ألغِ الفلاتر." : "أضف جهازاً مدفوعاً للمحل كإضافة مخزون مستقلة، أو سجل شراءً من عميل بنموذجه. لا توجد أجهزة افتراضية."}</p><button className="button primary" style={{ marginTop: 18 }} onClick={() => setAdding(true)}><Plus size={16} /> إضافة مخزون</button></div></section> : view === "cards" ? <div className="device-card-list">{rows.map(device => <article className="device-card" key={device.id}><div className="device-card-head"><div className="device-card-symbol"><Smartphone size={28} strokeWidth={1.5} /></div><span className={`tag ${device.condition === "new" ? "info" : "neutral"}`}>{device.condition === "new" ? "جديد" : "مستخدم"}</span></div><h3>{device.company} {device.model}</h3><p>{[device.capacity, device.color].filter(Boolean).join(" · ") || "جهاز متاح للبيع"}</p><div className="device-card-imei"><span>IMEI</span><b className="imei">{device.imei}</b></div><div className="device-card-price"><span>سعر مسجل / اقتراحي</span><strong>{device.priceHalala > 0 ? formatSar(device.priceHalala) : "سعر البيع غير مسجل"}</strong></div><button className="button" onClick={() => sale(device.imei)}>مراجعة وإضافة للبيع <ArrowUpLeft size={16} /></button></article>)}</div> : <div className="table-wrap"><table className="data-table"><thead><tr><th>الجهاز</th><th>IMEI</th><th>الحالة</th><th>التكلفة</th><th>السعر المسجل</th><th /></tr></thead><tbody>{rows.map(device => <tr key={device.id}><td><div className="device-name">{device.company} {device.model}</div><div className="device-sub">{[device.capacity, device.color].filter(Boolean).join(" · ")}</div></td><td><span className="imei">{device.imei}</span></td><td><span className={`tag ${device.condition === "new" ? "info" : "neutral"}`}>{device.condition === "new" ? "جديد" : "مستخدم"}</span></td><td>{formatSar(device.costHalala)}</td><td>{device.priceHalala > 0 ? formatSar(device.priceHalala) : "سعر البيع غير مسجل"}</td><td><button className="button small" onClick={() => sale(device.imei)}>مراجعة للبيع <ArrowUpLeft size={14} /></button></td></tr>)}</tbody></table></div>}
    <p className="form-hint" style={{ marginTop: 19 }}>{online && debounced.length >= 2 ? "البحث المركزي يعرض حتى ٣٠ مطابقة. ضيّق البحث للوصول للجهاز المطلوب." : "الاستعراض يعرض حتى ٢٠٠ جهاز متاح؛ البحث المركزي يبحث في كامل مخزون الفرع عند الاتصال."} القيم أعلاه للأجهزة المعروضة فقط؛ الجرد الإجمالي في لوحة التحكم.</p>
    <StockAdditionHistory branchId={branch.id} online={online} />
    {scanOpen && <ImeiCameraScanner onCapture={value => { setSearch(value); setScanOpen(false); }} onClose={() => setScanOpen(false)} />}
  </div>;
}
