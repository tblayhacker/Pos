import express from "express";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createGooglePrivacyRouter } from "./privacy";

let server: Server | undefined;
afterEach(async () => {
  if (!server) return;
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server!.close(error => (error ? reject(error) : resolve()))
  );
  server = undefined;
});
async function start() {
  const app = express();
  app.use(createGooglePrivacyRouter());
  app.use((_req, res) => res.status(404).send("missing"));
  server = createServer(app);
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("Google privacy disclosure", () => {
  it("serves an Arabic RTL notice without login or cookies and discloses exact scope and storage", async () => {
    const origin = await start();
    const response = await fetch(`${origin}/privacy`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("content-security-policy")).not.toContain(
      "frame-ancestors"
    );
    const html = await response.text();
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain("openid email");
    expect(html).toContain("البريد وقت الربط");
    expect(html).toContain("تاريخ الربط");
    expect(html).toContain("Brevo");
    expect(html).toContain("Manus");
    expect(html).toContain("smroon.ar@gmail.com");
    expect(html).toContain('href="/login"');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("client_secret");
  });
  it("does not mask any other route or invent a session", async () => {
    const origin = await start();
    const response = await fetch(`${origin}/not-privacy`);
    expect(response.status).toBe(404);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
