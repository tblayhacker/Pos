import { afterEach, describe, expect, it, vi } from "vitest";
import { getExpectedPrincipal, principalHeaders, setExpectedPrincipal } from "../lib/principal";
import { accountApi } from "./api";

afterEach(() => { setExpectedPrincipal(null); vi.unstubAllGlobals(); });
describe("tab principal consistency", () => {
  it("binds requests to the tab user, never to a role or a secret", () => {
    setExpectedPrincipal(12);
    expect(getExpectedPrincipal()).toBe(12);
    expect(principalHeaders()).toEqual({ "X-ATPOS-User": "12" });
    setExpectedPrincipal(null);
    expect(principalHeaders()).toEqual({});
  });
  it("rejects invalid principal identifiers", () => {
    for (const id of [-1, 0, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      setExpectedPrincipal(id);
      expect(principalHeaders()).toEqual({});
    }
  });
  it("attaches the expected identity to authenticated account requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"success":true}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    setExpectedPrincipal(25);
    await accountApi.activity();
    expect(fetchMock.mock.calls[0][1].headers["X-ATPOS-User"]).toBe("25");
  });
});
