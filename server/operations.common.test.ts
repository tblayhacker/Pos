import { TRPCError } from "@trpc/server";
import { describe, expect, it, vi } from "vitest";
import {
  atomic,
  databaseErrorCode,
  type OperationsDatabase,
} from "./operations/common";
vi.mock("./db", () => ({ getDb: vi.fn() }));
const driverError = (code: string) =>
  new Error("fixture query wrapper", {
    cause: Object.assign(new Error("fixture driver failure"), { code }),
  });
describe("shared atomic error classification", () => {
  it.each([
    ["ER_LOCK_DEADLOCK", "INTERNAL_SERVER_ERROR"],
    ["ER_LOCK_WAIT_TIMEOUT", "TIMEOUT"],
    ["ER_DUP_ENTRY", "CONFLICT"],
    ["ER_UNKNOWN_ERROR", "INTERNAL_SERVER_ERROR"],
  ])(
    "maps nested %s to %s without message/SQL parsing",
    async (code, expected) => {
      const error = driverError(code);
      const db = {
        transaction: vi.fn().mockRejectedValue(error),
      } as unknown as OperationsDatabase;
      await expect(atomic(db, vi.fn())).rejects.toMatchObject({
        code: expected,
        cause: error,
      });
      expect(databaseErrorCode(error)).toBe(code);
    }
  );
  it.each(["CONFLICT", "FORBIDDEN", "BAD_REQUEST"] as const)(
    "preserves genuine %s domain errors unchanged for existing operations",
    async code => {
      const error = new TRPCError({ code, message: "fixture domain error" });
      const db = {
        transaction: async (callback: () => Promise<unknown>) => callback(),
      } as unknown as OperationsDatabase;
      await expect(
        atomic(db, async () => {
          throw error;
        })
      ).rejects.toBe(error);
    }
  );
  it("unknown failures remain retryable, and a later transaction may succeed", async () => {
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(new Error("fixture unavailable"))
      .mockResolvedValueOnce({ receipt: 1 });
    const db = { transaction } as unknown as OperationsDatabase;
    await expect(atomic(db, vi.fn())).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    await expect(atomic(db, vi.fn())).resolves.toEqual({ receipt: 1 });
    expect(transaction).toHaveBeenCalledTimes(2);
  });
  it("handles cyclic cause chains without inventing a conflict", () => {
    const error: { cause?: unknown } = {};
    error.cause = error;
    expect(databaseErrorCode(error)).toBeUndefined();
  });
});
