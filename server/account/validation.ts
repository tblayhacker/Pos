import { z } from "zod";

export const OWNER_EMAIL = "smroon.ar@gmail.com";
export const OWNER_USERNAME = "atpos.owner";
export const normalizeIdentifier = (value: string) =>
  value.trim().toLowerCase();
const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9._-]{3,40}$/,
    "اسم المستخدم من 3 إلى 40 حرفاً إنجليزياً أو رقماً أو . _ -"
  );
const email = z.string().trim().toLowerCase().email().max(320);
const loginIdentifier = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .refine(
    value => (value.includes("@") ? email : username).safeParse(value).success,
    "أدخل البريد الإلكتروني أو اسم المستخدم الصحيح"
  );
export const strongPassword = z
  .string()
  .min(12, "كلمة المرور 12 حرفاً على الأقل")
  .max(128)
  .refine(value => {
    const groups = [
      /[a-z]/i.test(value),
      /\d/.test(value),
      /[^a-z0-9\s]/i.test(value),
      /[a-z]/.test(value) && /[A-Z]/.test(value),
    ].filter(Boolean).length;
    return (
      !/^(.)\1+$/.test(value) &&
      (groups >= 3 || (value.length >= 20 && new Set(value).size >= 8))
    );
  }, "استخدم كلمة مرور قوية بمزيج أحرف وأرقام ورموز، أو عبارة مرور طويلة");
export const pinSchema = z
  .string()
  .regex(/^\d{4}$/, "PIN يجب أن يتكون من 4 أرقام");
const code = z.string().regex(/^\d{6}$/);
const id = z.number().int().positive().max(2_147_483_647);
export const accountSchemas = {
  empty: z.object({}).strict(),
  login: z
    .object({ username: loginIdentifier, password: z.string().min(1).max(128) })
    .strict(),
  register: z
    .object({
      name: z.string().trim().min(1).max(160),
      username,
      email,
      password: strongPassword,
    })
    .strict()
    .refine(
      v => v.username !== OWNER_USERNAME && v.email !== OWNER_EMAIL,
      "اسم المستخدم أو البريد محجوز؛ استخدم حساباً آخر"
    ),
  bootstrap: z
    .object({ password: strongPassword, pin: pinSchema.optional() })
    .strict(),
  recovery: z
    .object({ email, purpose: z.enum(["password", "username"]) })
    .strict(),
  reset: z.object({ email, code, password: strongPassword }).strict(),
  recoverUsername: z.object({ email, code }).strict(),
  confirmEmail: z.object({ code }).strict(),
  unlock: z.object({ pin: pinSchema }).strict(),
  pin: z
    .object({ password: z.string().min(1).max(128), pin: pinSchema })
    .strict(),
  password: z
    .object({
      currentPassword: z.string().min(1).max(128),
      newPassword: strongPassword,
    })
    .strict(),
  approve: z
    .object({
      userId: id,
      role: z.enum(["general_manager", "branch_manager", "employee"]),
      branchId: id.optional(),
    })
    .strict()
    .refine(
      v => v.role === "general_manager" || v.branchId !== undefined,
      "يجب اختيار فرع"
    ),
  suspend: z.object({ userId: id }).strict(),
};
