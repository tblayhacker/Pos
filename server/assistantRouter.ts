import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ENV } from "./_core/env";
import { invokeLLM } from "./_core/llm";
import { protectedProcedure, router } from "./_core/trpc";

const supportedMime = new Map([
  ["audio/webm", "audio.webm"], ["video/webm", "audio.webm"],
  ["audio/mp4", "audio.mp4"], ["video/mp4", "audio.mp4"],
  ["audio/mpeg", "audio.mp3"], ["audio/wav", "audio.wav"],
  ["audio/x-wav", "audio.wav"], ["audio/ogg", "audio.ogg"],
  ["audio/m4a", "audio.m4a"], ["audio/mp4a-latm", "audio.m4a"], ["audio/x-m4a", "audio.m4a"],
]);

const commandResult = z.object({
  intent: z.enum(["sale", "purchase", "unclear"]),
  imeiLast4: z.string().regex(/^\d{4}$/).nullable(),
  priceRiyal: z.number().finite().nonnegative().nullable(),
  company: z.string().max(100).nullable(),
  model: z.string().max(120).nullable(),
  summary: z.string().min(1).max(500),
}).strict();

export const assistantRouter = router({
  transcribe: protectedProcedure
    .input(z.object({ audioBase64: z.string().min(1).max(11_184_812), mimeType: z.string().min(1).max(100) }))
    .mutation(async ({ input }) => {
      const mime = input.mimeType.split(";")[0]!.trim().toLowerCase();
      const filename = supportedMime.get(mime);
      if (!filename) throw new TRPCError({ code: "BAD_REQUEST", message: "صيغة التسجيل الصوتي غير مدعومة." });

      const encoded = input.audioBase64.replace(/^data:[^,]*;base64,/i, "");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 === 1) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "بيانات التسجيل الصوتي غير صالحة." });
      }
      const bytes = Buffer.from(encoded, "base64");
      if (!bytes.length) throw new TRPCError({ code: "BAD_REQUEST", message: "التسجيل الصوتي فارغ." });
      if (bytes.length > 8 * 1024 * 1024) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "حجم التسجيل يتجاوز 8 ميغابايت." });
      if (!ENV.forgeApiUrl || !ENV.forgeApiKey) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "خدمة تحويل الصوت غير مهيأة." });

      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename);
      form.append("model", "whisper-1");
      form.append("response_format", "verbose_json");
      form.append("prompt", "حوّل الكلام إلى نص باللغة العربية. حافظ على أرقام IMEI بدقة، خصوصاً آخر أربعة أرقام، وتعرّف إلى أسماء شركات وطرازات الهواتف. لا تستنتج معلومات غير مسموعة.");

      let response: Response;
      try {
        response = await fetch(`${ENV.forgeApiUrl.replace(/\/$/, "")}/v1/audio/transcriptions`, {
          method: "POST", headers: { authorization: `Bearer ${ENV.forgeApiKey}` }, body: form,
        });
      } catch {
        throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر الاتصال بخدمة تحويل الصوت." });
      }
      if (!response.ok) {
        await response.text().catch(() => "");
        throw new TRPCError({ code: "BAD_GATEWAY", message: "فشل تحويل التسجيل الصوتي." });
      }
      let result: unknown;
      try { result = await response.json(); }
      catch { throw new TRPCError({ code: "BAD_GATEWAY", message: "استجابة تحويل الصوت غير صالحة." }); }
      const parsed = z.object({ text: z.string(), language: z.string().optional(), duration: z.number().finite().optional() }).safeParse(result);
      if (!parsed.success) throw new TRPCError({ code: "BAD_GATEWAY", message: "استجابة تحويل الصوت غير صالحة." });
      return { text: parsed.data.text, language: parsed.data.language ?? null, duration: parsed.data.duration ?? null };
    }),

  parseCommand: protectedProcedure
    .input(z.object({ text: z.string().trim().min(1).max(1000) }))
    .mutation(async ({ input }) => {
      // Remove Saudi mobile numbers and 10-digit national identifiers before the model call.
      const sanitized = input.text
        .replace(/(?:\+966|00966|966)?\s*0?5(?:[\s-]*\d){8}/g, "[محذوف]")
        .replace(/(?<!\d)\d{10}(?!\d)/g, "[محذوف]");
      const result = await invokeLLM({
        maxTokens: 500,
        messages: [
          { role: "system", content: "أنت محلل أوامر مساعد لنقطة بيع هواتف. استخرج اقتراحاً فقط ولا تنفذ أو تنشئ بيعاً أو شراءً ولا تدّع تأكيد عملية. أعد JSON صالحاً فقط بالحقول: intent إحدى sale|purchase|unclear، imeiLast4 أربع خانات أخيرة أو null، priceRiyal رقم بالريال أو null، company نص أو null، model نص أو null، summary موجز. لا تستنتج أرقاماً أو حقائق غير موجودة. لا تطلب أو تعيد أي هاتف أو هوية أو معلومات عميل." },
          { role: "user", content: `حلل هذا الأمر بعد تنقيحه، وأعد JSON فقط.\n${sanitized}` },
        ],
      });
      const raw = result.choices[0]?.message.content;
      const content = typeof raw === "string" ? raw : Array.isArray(raw) ? raw.filter(part => part.type === "text").map(part => part.text).join("\n") : "";
      const fenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const start = fenced.indexOf("{");
      const end = fenced.lastIndexOf("}");
      let value: unknown;
      try {
        if (start < 0 || end <= start) throw new Error("JSON object missing");
        value = JSON.parse(fenced.slice(start, end + 1));
      } catch {
        throw new TRPCError({ code: "BAD_GATEWAY", message: "تعذر التحقق من اقتراح المساعد." });
      }
      const parsed = commandResult.safeParse(value);
      if (!parsed.success) throw new TRPCError({ code: "BAD_GATEWAY", message: "أعاد المساعد اقتراحاً غير مكتمل؛ أدخل الأمر كتابةً بوضوح أكبر." });
      const priceHalala = parsed.data.priceRiyal === null ? null : Math.round(parsed.data.priceRiyal * 100);
      if (priceHalala !== null && !Number.isSafeInteger(priceHalala)) throw new TRPCError({ code: "BAD_GATEWAY", message: "قيمة السعر المقترح غير صالحة." });
      return { intent: parsed.data.intent, imeiLast4: parsed.data.imeiLast4, priceHalala, company: parsed.data.company, model: parsed.data.model, summary: parsed.data.summary };
    }),
});
