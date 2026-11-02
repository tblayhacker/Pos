import { trpc } from "@/lib/trpc";
import { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";

export default function SyncConflictsPage({ branchId }: { branchId?: number }) {
  const [notes, setNotes] = useState<Record<number,string>>({});
  const list = trpc.syncConflicts.list.useQuery({ branchId }, { enabled: Boolean(branchId), retry: false });
  const utils = trpc.useUtils();
  const resolve = trpc.syncConflicts.resolve.useMutation();
  const decide = async (conflictId:number, decision:"resolved"|"rejected") => {
    try { await resolve.mutateAsync({ conflictId, decision, note: notes[conflictId]?.slice(0,500) }); await utils.syncConflicts.list.invalidate(); toast.success("تم حفظ قرار المراجعة"); }
    catch (error) { toast.error(error instanceof Error ? error.message : "تعذر حفظ القرار؛ تحقق من صلاحية المدير"); }
  };
  return <div><div className="page-heading"><div><h2>مراجعة تعارضات المزامنة</h2><p>تظهر بيانات تعريفية آمنة فقط؛ لا تُعرض حمولة العملية أو بيانات العميل/الأجهزة.</p></div><span className="tag warn"><ShieldCheck size={13}/> يراجعها مدير مخول</span></div>
    <div className="notice warning" style={{marginBottom:14}}><ShieldCheck size={16}/><div><strong>لا يوجد تصحيح تلقائي</strong>سجل العملية الأصلية يبقى محفوظاً مشفراً على جهاز منشئها. بعد مراجعة المدير، يلزم إصلاح المشكلة وإعادة إدخال العملية يدوياً؛ قرار المراجعة لا يعدّل السجل المحلي ولا يعيد مزامنته.</div></div>
    {!branchId ? <section className="panel empty-state"><div><strong>اختر فرعاً</strong><p>يجب تحديد فرع لعرض التعارضات.</p></div></section> : list.error ? <div className="error-inline">تعذر تحميل التعارضات.</div> : (list.data ?? []).filter(c=>c.status==="open").length===0 ? <section className="panel empty-state"><div><strong>لا توجد تعارضات مفتوحة</strong></div></section> : <div className="purchase-history">{(list.data ?? []).filter(c=>c.status==="open").map(c=><section className="panel" key={c.id} style={{marginBottom:12}}><div className="panel-heading"><div><h3>معرّف العملية: <span dir="ltr">{c.transactionId}</span></h3><p>الفرع #{c.branchId} · {new Intl.DateTimeFormat("ar-SA",{dateStyle:"medium",timeStyle:"short"}).format(new Date(c.createdAt))}</p></div><span className="tag warn">{c.errorCode}</span></div><div className="form-grid"><label className="field"><span>ملاحظة المدير</span><textarea rows={2} maxLength={500} value={notes[c.id]??""} onChange={e=>setNotes({...notes,[c.id]:e.target.value})}/></label></div><div className="modal-actions"><button className="button primary" disabled={resolve.isPending} onClick={()=>void decide(c.id,"resolved")}>تمت المعالجة</button><button className="button" disabled={resolve.isPending} onClick={()=>void decide(c.id,"rejected")}>مرفوض</button></div></section>)}</div>}
  </div>;
}
