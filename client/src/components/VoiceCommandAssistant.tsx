import { trpc } from "@/lib/trpc";
import { AlertCircle, Check, LoaderCircle, Mic, MicOff, Sparkles, WandSparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export type VoiceCommand = {
  intent: "sale" | "purchase" | "unclear";
  imeiLast4: string | null;
  priceHalala: number | null;
  company: string | null;
  model: string | null;
  summary: string;
};

export default function VoiceCommandAssistant({ disabled, onApply }: { disabled: boolean; onApply: (command: VoiceCommand) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const [command, setCommand] = useState<VoiceCommand | null>(null);
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const transcribe = trpc.assistant.transcribe.useMutation();
  const parseCommand = trpc.assistant.parseCommand.useMutation();
  const busy = transcribe.isPending || parseCommand.isPending;
  const canRecord = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    try { recorderRef.current?.stop(); } catch { /* recorder may already be stopped */ }
    streamRef.current?.getTracks().forEach(track => track.stop());
  }, []);

  const stopRecording = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  const startRecording = async () => {
    if (disabled || busy || !canRecord) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      streamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (!blob.size) { toast.error("لم يُلتقط صوت؛ حاول مرة أخرى"); return; }
        if (blob.size > 8 * 1024 * 1024) { toast.error("التسجيل كبير؛ أعد تسجيل عبارة أقصر (حد 8 ميغابايت)"); return; }
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error("تعذرت قراءة التسجيل"));
            reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
            reader.readAsDataURL(blob);
          });
          const result = await transcribe.mutateAsync({ audioBase64: base64, mimeType: blob.type.split(";")[0] || "audio/webm" });
          setText(result.text.slice(0, 1000));
          setCommand(null);
          toast.success("تم تحويل الصوت إلى نص؛ راجعه ثم حلله");
        } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحويل الصوت"); }
      };
      recorder.start();
      setRecording(true);
      timerRef.current = window.setTimeout(stopRecording, 30_000);
    } catch (error) {
      toast.error(error instanceof Error ? "تعذر تشغيل الميكروفون؛ تحقق من الإذن واتصال HTTPS" : "تعذر تشغيل الميكروفون");
    }
  };

  const analyze = async () => {
    const cleaned = text.trim();
    if (!cleaned) { toast.error("اكتب الأمر أو حوّل التسجيل إلى نص أولاً"); return; }
    try {
      const result = await parseCommand.mutateAsync({ text: cleaned });
      setCommand(result as VoiceCommand);
    } catch (error) { toast.error(error instanceof Error ? error.message : "تعذر تحليل الأمر"); }
  };

  return <section className="voice-assistant">
    <div className="voice-assistant-head"><div><span className="voice-badge"><Sparkles size={14} /></span><div><strong>مساعد الإدخال الذكي</strong><small>يفهم الأمر ويقترح مسودة؛ لا ينفّذ بيعاً أو شراءً</small></div></div><button type="button" className="button small" onClick={() => setExpanded(value => !value)} aria-expanded={expanded}>{expanded ? "إخفاء" : "فتح المساعد"}</button></div>
    {expanded && <div className="voice-assistant-body">
      <div className="voice-privacy"><AlertCircle size={14} /><span>لا تذكر اسم العميل أو رقم هويته أو هاتفه. لا يُحفظ التسجيل أو النص في بيانات النظام، وتُراجع النتيجة قبل استخدامها.</span></div>
      <label className="form-field"><span>الأمر بالعربية</span><textarea rows={2} maxLength={1000} value={text} onChange={event => { setText(event.target.value); setCommand(null); }} placeholder="مثال: بيع آيفون، آخر أربعة أرقام ٣٤١٤، بسعر ٢٨٠٠ ريال" /></label>
      <div className="voice-actions">
        {recording ? <button type="button" className="button danger-button" onClick={stopRecording}><MicOff size={14} /> إيقاف التسجيل</button> : <button type="button" className="button" onClick={() => void startRecording()} disabled={disabled || busy || !canRecord}><Mic size={14} /> تسجيل صوتي</button>}
        <button type="button" className="button primary" onClick={() => void analyze()} disabled={disabled || busy || !text.trim()}>{busy ? <><LoaderCircle size={14} className="spin" /> جارٍ التحليل…</> : <><WandSparkles size={14} /> تحليل الأمر</>}</button>
      </div>
      {!canRecord && <div className="form-hint">المتصفح أو الجهاز لا يدعم تسجيل الصوت؛ يمكنك إدخال الأمر كتابةً.</div>}
      {disabled && <div className="form-hint">يلزم الاتصال بالإنترنت لاستخدام التحليل الذكي؛ البحث اليدوي ما زال متاحاً.</div>}
      {command && <div className="voice-result"><div><b>الاقتراح</b><span className={`tag ${command.intent === "unclear" ? "warn" : "info"}`}>{command.intent === "sale" ? "بيع" : command.intent === "purchase" ? "شراء" : "يلزم التوضيح"}</span></div><p>{command.summary}</p><div className="voice-result-details">{command.imeiLast4 && <span>آخر IMEI: <b dir="ltr">{command.imeiLast4}</b></span>}{command.priceHalala !== null && <span>السعر المقترح: <b>{new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" }).format(command.priceHalala / 100)}</b></span>}{(command.company || command.model) && <span>الجهاز: <b>{[command.company, command.model].filter(Boolean).join(" ")}</b></span>}</div><button type="button" className="button small" onClick={() => { onApply(command); setExpanded(false); }}><Check size={13} /> استخدام كمسودة للمراجعة</button></div>}
      <p className="voice-disclaimer">تأكد من مطابقة الجهاز والمبلغ قبل المتابعة. يظل اعتماد البيع/الشراء خطوة منفصلة بصلاحيات النظام.</p>
    </div>}
  </section>;
}
