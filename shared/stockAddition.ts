import { z } from "zod";
const id = z.number().int().positive().max(2_147_483_647);
const money = id;
export const stockAdditionMethods = ["cash", "bank_transfer", "other"] as const;
export type StockAdditionMethod = (typeof stockAdditionMethods)[number];
export const stockAdditionInput = z
  .object({
    transactionId: z.string().trim().min(8).max(80),
    branchId: id,
    imei: z.string().regex(/^\d{15}$/, "يجب أن يكون IMEI مكوّناً من 15 رقماً."),
    company: z.string().trim().min(1).max(100),
    model: z.string().trim().min(1).max(120),
    capacity: z.string().trim().min(1).max(40),
    color: z.string().trim().min(1).max(60),
    condition: z.enum(["new", "used"]),
    costHalala: money,
    suggestedPriceHalala: money.optional(),
    addedAt: z.coerce
      .date()
      .refine(
        d => d.getUTCFullYear() >= 2000 && d.getUTCFullYear() <= 2099,
        "تاريخ الإضافة غير صحيح."
      ),
    reason: z.string().trim().min(1).max(1000),
    payments: z
      .array(
        z
          .object({ method: z.enum(stockAdditionMethods), amountHalala: money })
          .strict()
      )
      .min(1)
      .max(10),
    status: z.enum(["completed", "pending_sync"]).default("completed"),
  })
  .strict()
  .superRefine((value, ctx) => {
    // All line amounts and cost are bounded integers; ten lines remain safe integers.
    if (
      value.payments.reduce((sum, p) => sum + p.amountHalala, 0) !==
      value.costHalala
    )
      ctx.addIssue({
        code: "custom",
        path: ["payments"],
        message: "يجب أن يساوي مجموع الدفعات تكلفة الجهاز تماماً بالهللة.",
      });
  });
export type StockAdditionInput = z.input<typeof stockAdditionInput>;
export type StockAdditionValidated = z.output<typeof stockAdditionInput>;
export const stockAdditionLabels: Record<StockAdditionMethod, string> = {
  cash: "نقد — صرف مخزون",
  bank_transfer: "تحويل بنكي — مصروف مخزون بنكي",
  other: "أخرى — دفع فعلي",
};
