import { beforeEach, describe, expect, it, vi } from "vitest";
import { assistantRouter } from "./assistantRouter";
import { invokeLLM } from "./_core/llm";
import type { TrpcContext } from "./_core/context";
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn() }));
const ctx: TrpcContext = {
  user: {
    id: 7,
    openId: "fixture",
    name: "Fixture",
    email: null,
    loginMethod: "fixture",
    role: "admin",
    createdAt: new Date(0),
    updatedAt: new Date(0),
    lastSignedIn: new Date(0),
  },
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
};
const fields = {
  name: null,
  identityNumber: null,
  phone: null,
  customerKind: null,
  imei: null,
  imeiLast4: null,
  company: "Fixture",
  model: "Phone",
  color: "Black",
  capacity: "128GB",
  condition: "new",
  amountRiyal: 1800,
  paymentTotalRiyal: 1800,
  paymentMethod: "cash",
  payments: [
    { method: "cash", amountRiyal: 1000 },
    { method: "bank_transfer", amountRiyal: 800 },
  ],
  paymentReference: null,
  purchasedAt: "2026-11-03T12:00",
  movementKind: null,
  recipient: null,
  reason: "توريد مخزون مدفوع",
  destinationBranchName: null,
  dueDate: null,
};
beforeEach(() => vi.clearAllMocks());
describe("stock addition assistant review-only context", () => {
  it("reuses purchase device/date parsing with explicit splits, no customer fields or missing seller warnings", async () => {
    vi.mocked(invokeLLM).mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              fields: { ...fields, name: "discarded", phone: "discarded" },
              summary: "مسودة إضافة مخزون",
              warnings: ["اسم البائع ناقص", "بيانات العميل ناقصة"],
            }),
          },
        },
      ],
    } as any);
    const result = await assistantRouter
      .createCaller(ctx)
      .parseFormDraft({
        formKind: "stockAddition",
        text: "إضافة مخزون IMEI 352099001234567 التكلفة 1800 دفعت 1000 نقد و800 تحويل",
      });
    expect(result.formKind).toBe("stockAddition");
    expect(result.fields).toMatchObject({
      imei: "352099001234567",
      name: null,
      phone: null,
      identityNumber: null,
      customerKind: null,
      purchasedAt: "2026-11-03T12:00",
      payments: fields.payments,
    });
    expect(result.warnings).toEqual([]);
    const prompt = JSON.stringify(vi.mocked(invokeLLM).mock.calls[0][0]);
    expect(prompt).toContain("بلا بائع أو عميل");
    expect(prompt).not.toContain("352099001234567");
  });
  it("warns incomplete splits but never supplies missing amount or saves devices", async () => {
    vi.mocked(invokeLLM).mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              fields: {
                ...fields,
                payments: [{ method: "cash", amountRiyal: null }],
              },
              summary: "مسودة فقط",
              warnings: [],
            }),
          },
        },
      ],
    } as any);
    const result = await assistantRouter
      .createCaller(ctx)
      .parseFormDraft({ formKind: "stockAddition", text: "إضافة مخزون نقد" });
    expect(result.fields.payments).toEqual([
      { method: "cash", amountRiyal: null },
    ]);
    expect(result.warnings.some(w => w.includes("بلا مبلغ"))).toBe(true);
    expect(result.warnings.some(w => w.includes("IMEI"))).toBe(true);
  });
});
