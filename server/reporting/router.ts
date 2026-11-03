import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { ReportData } from "../../shared/reporting";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import { isReportDateKey } from "./dates";
import { getReport, validatedReportRange } from "./service";

export const reportInput = z
  .object({
    from: z
      .string()
      .refine(isReportDateKey, "أدخل تاريخ بداية صحيحاً YYYY-MM-DD."),
    to: z
      .string()
      .refine(isReportDateKey, "أدخل تاريخ نهاية صحيحاً YYYY-MM-DD."),
    branchId: z.number().int().positive().max(2_147_483_647).optional(),
    search: z.string().trim().max(160).optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    try {
      validatedReportRange(input);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message:
          error instanceof Error ? error.message : "فترة التقرير غير صالحة.",
        path: ["to"],
      });
    }
  });

export const reportsRouter = router({
  report: protectedProcedure
    .input(reportInput)
    .query(async ({ ctx, input }): Promise<ReportData> => {
      if (
        ctx.user.accountRole !== undefined &&
        !["owner", "general_manager", "branch_manager"].includes(
          ctx.user.accountRole
        )
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "تقارير التكاليف والأرباح متاحة للمدير المخول فقط.",
        });
      }
      const db = await getDb();
      if (!db)
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "قاعدة البيانات غير متاحة؛ لم تُحمّل بيانات التقرير ولا يمكن اعتبارها صفراً.",
        });
      return getReport(db, ctx.user, input);
    }),
});
