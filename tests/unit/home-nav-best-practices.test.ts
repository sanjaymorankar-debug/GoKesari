/**
 * Owner, 24-Dec-2026: "from any place I should be able to go to home screen", PageSpeed mobile
 * "Best Practices" (96/100: location asked on page load) and the site's security headers.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import nextConfig from "../../next.config";

const ROOT = path.join(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

async function pageHeaders(): Promise<Map<string, string>> {
  const rules = (await nextConfig.headers?.()) ?? [];
  const all = rules.find((r) => r.source === "/(.*)");
  expect(all, "a header rule for every path").toBeTruthy();
  return new Map(all!.headers.map((h) => [h.key.toLowerCase(), h.value]));
}

describe("security headers on every page", () => {
  it("keeps the existing protections", async () => {
    const h = await pageHeaders();
    expect(h.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(h.get("content-security-policy")).toContain("object-src 'none'");
    expect(h.get("x-frame-options")).toBe("DENY");
    expect(h.get("x-content-type-options")).toBe("nosniff");
    expect(h.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("sends a strong HSTS policy with preload", async () => {
    const hsts = (await pageHeaders()).get("strict-transport-security") ?? "";
    expect(hsts).toMatch(/max-age=(\d+)/);
    expect(Number(/max-age=(\d+)/.exec(hsts)![1])).toBeGreaterThanOrEqual(31_536_000);
    expect(hsts).toContain("includeSubDomains");
    expect(hsts).toContain("preload");
  });

  it("isolates the window with COOP but keeps popups (Cashfree, Google sign-in) working", async () => {
    expect((await pageHeaders()).get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
  });

  it("limits device features to the site's own pages and keeps the ones it uses", async () => {
    const policy = (await pageHeaders()).get("permissions-policy") ?? "";
    for (const used of ["camera=(self)", "microphone=(self)", "geolocation=(self)"]) expect(policy).toContain(used);
    for (const off of ["usb=()", "serial=()", "hid=()", "bluetooth=()", "browsing-topics=()"]) expect(policy).toContain(off);
    // Cashfree's checkout frame: payment stays at the browser default.
    expect(policy).not.toMatch(/\bpayment=/);
  });
});

describe("home screen reachable from every page", () => {
  it("site header: a labelled Home button on every page but home", () => {
    const src = read("src/components/site-header.tsx");
    expect(src).toContain('data-testid="header-home"');
    expect(src).toMatch(/pathname !== "\/" \?/);
    // The logo still leads home too.
    expect(src).toMatch(/<Link href="\/" prefetch=\{false\}[^>]*aria-label=\{`GoKesari — \$\{tr\(UI\.home, lang\)\}`\}/);
  });

  it("Seller Central: GoKesari home in the top bar, signed in or not", () => {
    const src = read("src/components/seller/seller-shell.tsx");
    const at = src.indexOf('data-testid="seller-gokesari-home"');
    expect(at).toBeGreaterThan(-1);
    // In the top bar itself, before the account menu — not only inside it.
    expect(at).toBeLessThan(src.indexOf('data-testid="seller-account-button"'));
    expect(src.slice(src.lastIndexOf("<Link", at), at)).toContain('href="/"');
  });

  it("404: Home next to Back to board", () => {
    const src = read("src/app/not-found.tsx");
    expect(src).toContain('data-testid="not-found-home"');
    expect(src).toContain('href="/"');
  });

  it("root error page (layout failed): its own html with a Home link", () => {
    const src = read("src/app/global-error.tsx");
    expect(src).toMatch(/^"use client";/);
    expect(src).toContain("<html");
    expect(src).toContain('data-testid="global-error-home"');
    expect(src).toContain('href="/"');
  });
});

describe("location is not asked for while the page loads (PageSpeed geolocation-on-start)", () => {
  it("waits for the first tap or key when the browser's answer is still open", () => {
    const src = read("src/components/auto-locate.tsx");
    expect(src).toMatch(/permission === "prompt"[\s\S]*await gesture\.done[\s\S]*findDevicePosition\(\)/);
    expect(src).toContain('"pointerdown", "keydown"');
    // Stopping the wait releases the one-at-a-time lock (the promise resolves, `finally` runs).
    expect(src).toMatch(/cancel = go;/);
  });
});
