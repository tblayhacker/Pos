import { trpc } from "@/lib/trpc";
import { formatSar } from "@/lib/money";
import { Camera, CornerDownLeft, LoaderCircle, Search, Smartphone, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export default function GlobalSearch({ branchId, online, onChoose, onTool }: {
  branchId?: number; online: boolean;
  onChoose: (imei: string, branchId: number) => void;
  onTool: (tool: "camera" | "assistant") => void;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const result = trpc.inventory.search.useQuery({ query, branchId, limit: 8 }, {
    enabled: online && query.trim().length >= 2, retry: false, staleTime: 10_000,
  });
  useEffect(() => { const timer = window.setTimeout(() => setQuery(text.trim()), 220); return () => window.clearTimeout(timer); }, [text]);
  useEffect(() => {
    const close = (event: PointerEvent) => { if (!region.current?.contains(event.target as Node)) setOpen(false); };
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); input.current?.focus(); setOpen(true); }
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", shortcut);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", shortcut); };
  }, []);
  const choose = (imei: string, selectedBranch: number) => { setOpen(false); setText(""); onChoose(imei, selectedBranch); };
  return <div className="global-search" ref={region}>
    <div className="global-search-input"><Search size={19} /><input ref={input} aria-label="البحث السريع عن الأجهزة" value={text} placeholder="ابحث عن جهاز، IMEI أو آخر ٤ أرقام…" onFocus={() => setOpen(true)} onChange={event => { setText(event.target.value); setOpen(true); }} onKeyDown={event => { if (event.key === "Enter" && online && query === text.trim() && !result.isFetching && result.data?.length === 1) { event.preventDefault(); choose(result.data[0].imei, result.data[0].branchId); } }} />
      {text ? <button type="button" aria-label="مسح البحث" onClick={() => setText("")}><X size={16} /></button> : <kbd className="search-shortcut" dir="ltr">⌘ K</kbd>}
      <button type="button" aria-label="فتح كاميرا البحث في نقطة البيع" title="مسح بالكاميرا" onClick={() => { setOpen(false); onTool("camera"); }}><Camera size={18} /></button><button type="button" className="ai-search-button" aria-label="فتح مساعد الإدخال الذكي" title="المساعد الذكي" onClick={() => { setOpen(false); onTool("assistant"); }}><Sparkles size={18} /></button>
    </div>
    {open && text.trim().length >= 2 && <div className="global-search-results"><div className="global-search-caption">أجهزة متاحة · اختر للمراجعة في نقطة البيع</div>
      {!online ? <div className="global-search-message">البحث المركزي يحتاج اتصالاً. استخدم بحث نقطة البيع للمخزون المحفوظ.</div> : result.isFetching ? <div className="global-search-message"><LoaderCircle size={16} className="spin" /> جارٍ البحث…</div> : result.error ? <div className="global-search-message">تعذر البحث المركزي. حاول مرة أخرى أو افتح مخزون الفرع.</div> : result.data?.length ? result.data.map(device => <button key={device.id} type="button" className="global-search-result" onClick={() => choose(device.imei, device.branchId)}><span className="result-phone-icon"><Smartphone size={19} /></span><span><b>{device.company} {device.model}</b><small>{[device.capacity, device.color].filter(Boolean).join(" · ")} <span className="imei">{device.imei}</span></small></span><strong>{formatSar(device.priceHalala)}</strong><CornerDownLeft size={15} /></button>) : <div className="global-search-message">لا توجد مطابقة. جرّب IMEI أو اسم الطراز.</div>}
    </div>}
  </div>;
}
