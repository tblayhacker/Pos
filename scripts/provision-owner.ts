import { and, eq } from "drizzle-orm";
import { accountCredentials, users } from "../drizzle/schema";
import { hashSecret } from "../server/account/crypto";
import { accountDatabase, audit } from "../server/account/store";
import { OWNER_EMAIL, OWNER_USERNAME, strongPassword } from "../server/account/validation";

/** Operator-only, one-time migration authorized in the project-owner chat.
 * Never a public endpoint, startup seed, password reset, or default credential.
 * The setup secret must be removed from platform configuration after success.
 */
async function main() {
  const password = process.env.ATPOS_OWNER_SETUP_PASSWORD;
  if (!password) throw new Error("أدخل كلمة مرور المالك في حقل الأسرار المحمي أولاً.");
  if (!strongPassword.safeParse(password).success) throw new Error("يلزم سر جديد قوي من 12 إلى 128 محرفاً، أو عبارة مرور طويلة؛ لم يتم تعديل الحساب.");
  const hash = await hashSecret(password);
  const db = await accountDatabase();
  await db.transaction(async tx => {
    const candidates = await tx.select().from(users)
      .where(and(eq(users.email, OWNER_EMAIL), eq(users.role, "admin")))
      .limit(2).for("update");
    if (candidates.length !== 1) throw new Error("تعذر تحديد حساب المالك السابق بشكل فريد؛ لم يتم تعديل أي حساب.");
    const owner = candidates[0]!;
    const existing = await tx.select({ userId: accountCredentials.userId })
      .from(accountCredentials).where(eq(accountCredentials.userId, owner.id)).limit(1).for("update");
    const reserved = await tx.select({ userId: accountCredentials.userId })
      .from(accountCredentials).where(eq(accountCredentials.username, OWNER_USERNAME)).limit(1).for("update");
    if (existing.length || reserved.length) throw new Error("حساب المالك مهيأ بالفعل. لا تعيد هذه الأداة تعيين كلمات المرور.");
    await tx.insert(accountCredentials).values({
      userId: owner.id, username: OWNER_USERNAME, email: OWNER_EMAIL,
      passwordHash: hash, accountRole: "owner", accountStatus: "active",
      // Recovery still requires explicit mailbox verification, not just a typed address.
      emailVerifiedAt: null, pinHash: null,
    });
    await audit(tx, owner.id, owner.id, "owner_provisioned_secure_setup", { source: "authorized_operator_setup" });
  });
  console.log("تمت تهيئة دخول المالك دون تغيير معرّفه أو سجلاته. اسم المستخدم: atpos.owner. احذف سر التهيئة الآن. إعداد PIN وتوثيق البريد من حسابي.");
}
main().then(() => process.exit(0)).catch(() => {
  // Do not log driver objects, SQL parameters, configuration, or user-entered secrets.
  console.error("لم تكتمل تهيئة المالك. تحقق من قوة السر ومن عدم تهيئة الحساب مسبقاً؛ لم تتم طباعة أي بيانات سرية.");
  process.exit(1);
});
