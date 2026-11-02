import { describe, expect, it } from "vitest";
import { positiveMoney } from "./routers";

describe("operational positive-money validation", () => {
  it("accepts a positive halala amount", () => {
    expect(positiveMoney.parse(1)).toBe(1);
  });

  it("rejects zero and negative amounts with an Arabic validation error", () => {
    for (const value of [0, -1]) {
      const result = positiveMoney.safeParse(value);
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues[0]?.message).toBe(
          "يجب أن يكون المبلغ أكبر من صفر."
        );
    }
  });
});
