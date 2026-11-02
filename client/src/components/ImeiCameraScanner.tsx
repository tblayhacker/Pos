import { Camera, LoaderCircle, ScanLine, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Detection = { rawValue?: string };
type Detector = { detect: (source: HTMLVideoElement) => Promise<Detection[]> };
type DetectorConstructor = new (options?: { formats?: string[] }) => Detector;

export default function ImeiCameraScanner({ onCapture, onClose }: { onCapture: (value: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("جارٍ طلب إذن الكاميرا…");
  const [capturedText, setCapturedText] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (!active) { stream.getTracks().forEach(track => track.stop()); return; }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setReady(true);

        const browser = window as unknown as { BarcodeDetector?: DetectorConstructor; TextDetector?: DetectorConstructor };
        const detectors: Detector[] = [];
        if (browser.BarcodeDetector) {
          try { detectors.push(new browser.BarcodeDetector({ formats: ["code_128", "code_39", "ean_13", "qr_code", "data_matrix"] })); } catch { detectors.push(new browser.BarcodeDetector()); }
        }
        if (browser.TextDetector) { try { detectors.push(new browser.TextDetector()); } catch {} }
        setMessage(detectors.length ? "وجّه الكاميرا إلى ملصق IMEI أو الباركود؛ راجع الرقم قبل اعتماده." : "الكاميرا تعمل. التعرف التلقائي غير مدعوم في هذا المتصفح؛ أدخل IMEI يدوياً بعد قراءة الملصق.");

        if (detectors.length) {
          let busy = false;
          timer = setInterval(async () => {
            if (busy || !active || !video || video.readyState < 2) return;
            busy = true;
            try {
              for (const detector of detectors) {
                const results = await detector.detect(video);
                const value = results.map(item => item.rawValue ?? "").join(" ").trim();
                if (!value) continue;
                setCapturedText(value);
                const digitRuns = value.replace(/[^0-9٠-٩]/g, " ").split(/\s+/).filter(Boolean);
                const candidate = digitRuns.find(run => run.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).length === 15)
                  ?? digitRuns.find(run => run.length >= 4);
                if (candidate) { onCapture(candidate); onClose(); break; }
              }
            } catch { /* detector may reject individual frames */ }
            finally { busy = false; }
          }, 650);
        }
      } catch (error) {
        setMessage(error instanceof Error ? `تعذر فتح الكاميرا: ${error.message}` : "تعذر فتح الكاميرا. تحقق من الإذن أو أدخل الرقم يدوياً.");
      }
    };
    void start();
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [onCapture, onClose]);

  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="مسح IMEI بالكاميرا"><section className="modal scanner-modal"><div className="modal-header"><div><h3><Camera size={17} style={{ verticalAlign: "middle", marginLeft: 6 }} /> مسح IMEI بالكاميرا</h3><p>تُعرض النتيجة للمراجعة قبل استخدام الجهاز في عملية.</p></div><button className="close-btn" onClick={onClose} aria-label="إغلاق"><X size={16} /></button></div><div className="scanner-frame"><video ref={videoRef} autoPlay playsInline muted /><div className="scanner-reticle"><ScanLine size={35} /></div>{!ready && <div className="scanner-loading"><LoaderCircle size={19} className="spin" /> جارٍ تشغيل الكاميرا</div>}</div><div className="modal-body"><div className="notice"><ScanLine size={16} /><div>{message}{capturedText && <div className="scanner-capture">النص المقروء: <bdi>{capturedText}</bdi></div>}</div></div><div className="modal-actions"><button className="button" onClick={onClose}>إغلاق</button></div></div></section></div>;
}
