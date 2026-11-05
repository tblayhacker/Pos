import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("wouter", () => ({
  useLocation: () => ["/login", vi.fn()],
  Link: ({ href, children, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
}));
vi.mock("./GoogleLoginButton", () => ({
  GoogleLoginButton: ({ disabled }: { disabled?: boolean }) =>
    React.createElement(
      "button",
      { "data-google-login": "true", disabled },
      "Google"
    ),
}));
import { AccountGate } from "./AccountGate";

afterEach(() => vi.unstubAllGlobals());
describe("login gate without browser or live credentials", () => {
  it("accepts email or username, keeps recovery links, and places Google between the login form and new-account divider", () => {
    // The test-only config uses Vite's default JSX transformation.
    vi.stubGlobal("React", React);
    const markup = renderToStaticMarkup(
      React.createElement(AccountGate, {
        status: null,
        onAuthenticated: vi.fn(),
      })
    );
    expect(markup).toContain("البريد الإلكتروني أو اسم المستخدم");
    expect(markup).toContain("كلمة مرور A.T POS");
    expect(markup).not.toContain("وليس البريد الإلكتروني");
    const usernameInput = markup.match(/<input[^>]*name="username"[^>]*>/)?.[0];
    expect(usernameInput).toContain('maxLength="320"');
    expect(usernameInput).toContain('autoComplete="username"');
    expect(usernameInput).not.toContain("pattern=");
    expect(markup).toContain('href="/forgot-password"');
    expect(markup).toContain('href="/forgot-username"');
    expect(markup.indexOf("</form>")).toBeLessThan(
      markup.indexOf("data-google-login")
    );
    expect(markup.indexOf("data-google-login")).toBeLessThan(
      markup.indexOf("atpos-auth-divider")
    );
  });
});
