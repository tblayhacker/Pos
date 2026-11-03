import { eq, sql } from "drizzle-orm";
import { accountMailQuota } from "../../drizzle/schema";
import { AccountError } from "./security";
import { accountDatabase } from "./store";

export const DAILY_MAIL_LIMIT = 200;
let unavailableUntil = 0;
export function mailConfigured(): boolean {
  return Boolean(
    process.env.BREVO_API_KEY?.trim() &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        process.env.ATPOS_MAIL_FROM?.trim() || ""
      )
  );
}
export function requireMailer() {
  if (!mailConfigured())
    throw new AccountError(
      503,
      "البريد غير مهيأ. يلزم إعداد BREVO_API_KEY وATPOS_MAIL_FROM والتحقق من المرسل لدى Brevo؛ لا توجد رسالة مرسلة حالياً"
    );
  if (Date.now() < unavailableUntil)
    throw new AccountError(
      503,
      "خدمة البريد غير متاحة حالياً؛ تحقق من إعداد المزود والمرسل وحاول لاحقاً"
    );
}
export async function reserveMailQuota() {
  const db = await accountDatabase();
  const day = new Date().toISOString().slice(0, 10);
  const allowed = await db.transaction(async tx => {
    await tx
      .insert(accountMailQuota)
      .values({ day, attempts: 0 })
      .onDuplicateKeyUpdate({ set: { day: sql`${accountMailQuota.day}` } });
    const [quota] = await tx
      .select()
      .from(accountMailQuota)
      .where(eq(accountMailQuota.day, day))
      .limit(1)
      .for("update");
    if (!quota || quota.attempts >= DAILY_MAIL_LIMIT) return false;
    await tx
      .update(accountMailQuota)
      .set({ attempts: quota.attempts + 1 })
      .where(eq(accountMailQuota.day, day));
    return true;
  });
  if (!allowed)
    throw new AccountError(
      503,
      "بلغ البريد الحد اليومي المجاني الآمن؛ حاول غداً. لم يتم تفعيل أي ترقية مدفوعة"
    );
}
export async function sendChallengeEmail(
  email: string,
  code: string,
  purpose: "password" | "username" | "verify_email",
  quotaReserved = false
) {
  requireMailer();
  if (!quotaReserved) await reserveMailQuota();
  const subject =
    purpose === "verify_email"
      ? "A.T POS — توثيق البريد"
      : "A.T POS — استعادة الحساب";
  let response: globalThis.Response;
  try {
    response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": process.env.BREVO_API_KEY!.trim(),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: process.env.ATPOS_MAIL_FROM!.trim(), name: "A.T POS" },
        to: [{ email }],
        subject,
        textContent: `رمز التحقق: ${code}\nصالح لمدة 10 دقائق ويستخدم مرة واحدة فقط. لا تشاركه مع أحد. إذا لم تطلبه فتجاهل هذه الرسالة.`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    unavailableUntil = Date.now() + 60_000;
    throw new AccountError(
      503,
      "تعذر إرسال البريد؛ تحقق من إعداد مزود البريد والمرسل وحاول لاحقاً"
    );
  }
  // Do not log provider bodies, recipient identities, API keys, or codes.
  if (!response.ok) {
    unavailableUntil = Date.now() + 60_000;
    await response.body?.cancel();
    throw new AccountError(
      503,
      "تعذر إرسال البريد؛ تحقق من إعداد مزود البريد والمرسل وحاول لاحقاً"
    );
  }
  await response.body?.cancel();
}
