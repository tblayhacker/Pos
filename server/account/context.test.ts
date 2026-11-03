import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./sessions", () => ({ readLocalSession: vi.fn() }));
import { createContext } from "../_core/context";
import { readLocalSession } from "./sessions";
import type { LocalSession } from "./sessions";

const active = {
  user: {
    id: 17,
    accountStatus: "active",
    accountRole: "employee",
    hasPin: true,
  },
  locked: false,
  session: { id: 2 },
} as LocalSession;
function options() {
  return {
    req: { headers: { authorization: "Bearer legacy-preview-identity" } },
    res: { setHeader: vi.fn() },
  } as never;
}
beforeEach(() => {
  vi.clearAllMocks();
});
describe("runtime local-only context", () => {
  it("ignores Preview identity without a local session", async () => {
    vi.mocked(readLocalSession).mockResolvedValue(null);
    const context = await createContext(options());
    expect(context.user).toBeNull();
    expect(context.localAuth).toEqual({
      hasSession: false,
      locked: false,
      accountStatus: null,
      sessionId: null,
    });
  });
  it("exposes only an active unlocked local user to the domain router", async () => {
    vi.mocked(readLocalSession).mockResolvedValue(active);
    const context = await createContext(options());
    expect(context.user).toBe(active.user);
    expect(context.localAuth).toMatchObject({
      hasSession: true,
      locked: false,
      accountStatus: "active",
    });
  });
  it("never populates domain ctx.user for locked accounts", async () => {
    vi.mocked(readLocalSession).mockResolvedValue({ ...active, locked: true });
    const context = await createContext(options());
    expect(context.user).toBeNull();
    expect(context.localAuth).toMatchObject({ hasSession: true, locked: true });
  });
  it("never populates domain ctx.user for pending accounts", async () => {
    vi.mocked(readLocalSession).mockResolvedValue({
      ...active,
      user: { ...active.user, accountStatus: "pending" },
    });
    const context = await createContext(options());
    expect(context.user).toBeNull();
    expect(context.localAuth).toMatchObject({ accountStatus: "pending" });
  });
  it("fails closed on unavailable database", async () => {
    vi.mocked(readLocalSession).mockRejectedValue(
      new Error("database unavailable")
    );
    const context = await createContext(options());
    expect(context.user).toBeNull();
    expect(context.localAuth?.hasSession).toBe(false);
  });
});
