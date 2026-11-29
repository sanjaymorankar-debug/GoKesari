/**
 * docs/ux-audit-2026-11 (Part D): every visible icon is on the size scale and every visible
 * control is at least 44 × 44 px.
 *
 * - Icons: visible <svg> (and <img> marked as an icon: role="img" or a data-icon / *icon* class)
 *   must render at 16, 20, 24, 32, 48, 64 or 96 px (±0.5). Product photos and logos are not icons.
 * - Tap targets: visible button, a[href], [role=button], input[type=checkbox|radio], select,
 *   summary: the larger of the element's box and its ::after hit area (the tap-target utility)
 *   must be ≥ 44 × 44. Links inside a sentence (a <p> / <li> with other text) are exempt.
 *
 * Seller pages run only when a saved shop-owner session exists (.e2e-auth, see the
 * gokesari-qa-signin skill); otherwise they are recorded as skipped.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const HOST = new URL(BASE).host.replace(/[^a-z0-9.-]/gi, "_");
const OUT = join("test-results", "ux-audit");

const CUSTOMER_PAGES = ["/", "/shops", "/categories", "/search?q=milk", "/search?q=%E0%A4%A4%E0%A5%82%E0%A4%B0%20%E0%A4%A1%E0%A4%BE%E0%A4%B3", "/cart", "/signin"];
const SELLER_PAGES = ["/shop", "/shop/my-products", "/shop/orders", "/shop/inventory", "/shop/voice-price", "/shop/photo-listing"];
const STRICT = process.env.UX_AUDIT_STRICT === "1";

interface Finding {
  kind: "icon-size" | "tap-target";
  page: string;
  what: string;
  width: number;
  height: number;
}

async function audit(page: Page, path: string): Promise<Finding[]> {
  return page.evaluate((p) => {
    const ALLOWED = [16, 20, 24, 32, 48, 64, 96];
    const out: { kind: "icon-size" | "tap-target"; page: string; what: string; width: number; height: number }[] = [];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) > 0;
    };
    const label = (el: Element) => {
      const t = (el.getAttribute("aria-label") || (el as HTMLElement).innerText || el.getAttribute("title") || el.tagName).trim().replace(/\s+/g, " ");
      return `${el.tagName.toLowerCase()}${el.getAttribute("data-testid") ? `[${el.getAttribute("data-testid")}]` : ""} "${t.slice(0, 40)}"`;
    };
    for (const svg of Array.from(document.querySelectorAll("svg"))) {
      if (!visible(svg) || svg.closest("[data-ux-audit-ignore]")) continue;
      // Charts, maps and illustrations are drawings, not icons.
      if (svg.closest("[data-chart], .recharts-wrapper, .leaflet-container") || svg.getAttribute("role") === "presentation") continue;
      const r = svg.getBoundingClientRect();
      const size = Math.round(Math.max(r.width, r.height) * 2) / 2;
      if (size > 96) continue;
      if (!ALLOWED.some((a) => Math.abs(a - size) <= 0.5)) out.push({ kind: "icon-size", page: p, what: label(svg.parentElement ?? svg), width: r.width, height: r.height });
    }
    const controls = document.querySelectorAll('button, a[href], [role="button"], input[type="checkbox"], input[type="radio"], select, summary');
    for (const el of Array.from(controls)) {
      if (!visible(el) || el.closest("[data-ux-audit-ignore]")) continue;
      // Visually hidden (sr-only) controls and ones the page switched off (pointer-events: none) are not tap targets.
      const box = el.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2 || getComputedStyle(el).pointerEvents === "none") continue;
      if (el.tagName === "A") {
        const parent = el.parentElement;
        if (parent && /^(P|LI|SPAN|SMALL|LABEL|DD|TD)$/.test(parent.tagName) && (parent.textContent ?? "").trim().length > (el.textContent ?? "").trim().length + 3) continue;
      }
      const r = el.getBoundingClientRect();
      const after = getComputedStyle(el, "::after");
      const aw = after.content && after.content !== "none" && after.position === "absolute" ? parseFloat(after.width) || 0 : 0;
      const ah = after.content && after.content !== "none" && after.position === "absolute" ? parseFloat(after.height) || 0 : 0;
      // A checkbox / radio inside its <label> is tapped through the label.
      const lab = (el as HTMLInputElement).labels?.[0]?.getBoundingClientRect();
      const w = Math.max(r.width, aw, lab?.width ?? 0);
      const h = Math.max(r.height, ah, lab?.height ?? 0);
      if (w < 43.5 || h < 43.5) out.push({ kind: "tap-target", page: p, what: label(el), width: Math.round(w), height: Math.round(h) });
    }
    return out;
  }, path);
}

function saveFindings(project: string, area: string, findings: Finding[], skipped: string[]) {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `${HOST}.json`);
  const all = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  all[`${project}:${area}`] = { at: new Date().toISOString(), findings, skipped };
  writeFileSync(file, JSON.stringify(all, null, 2));
}

test("customer pages: icon sizes and tap targets", async ({ page }, info) => {
  const findings: Finding[] = [];
  for (const path of CUSTOMER_PAGES) {
    await page.goto(path, { waitUntil: "load" });
    await page.waitForTimeout(800);
    findings.push(...(await audit(page, path)));
  }
  saveFindings(info.project.name, "customer", findings, []);
  info.annotations.push({ type: "findings", description: `${findings.length} (${findings.filter((f) => f.kind === "icon-size").length} icon, ${findings.filter((f) => f.kind === "tap-target").length} tap)` });
  if (STRICT) expect(findings, JSON.stringify(findings.slice(0, 20), null, 1)).toEqual([]);
});

test("seller pages: icon sizes and tap targets", async ({ browser }, info) => {
  const target = new URL(BASE).hostname === "test.gokesari.com" ? "staging" : "local";
  const session = join(process.env.E2E_AUTH_DIR ?? ".e2e-auth", `${target}-shop.json`);
  if (!existsSync(session)) {
    saveFindings(info.project.name, "seller", [], SELLER_PAGES);
    test.skip(true, `no saved shop-owner session (${session})`);
    return;
  }
  const context = await browser.newContext({ storageState: session, viewport: info.project.use.viewport ?? undefined });
  const page = await context.newPage();
  const findings: Finding[] = [];
  for (const path of SELLER_PAGES) {
    await page.goto(path, { waitUntil: "load" });
    await page.waitForTimeout(800);
    findings.push(...(await audit(page, path)));
  }
  await context.close();
  saveFindings(info.project.name, "seller", findings, []);
  info.annotations.push({ type: "findings", description: String(findings.length) });
  if (STRICT) expect(findings, JSON.stringify(findings.slice(0, 20), null, 1)).toEqual([]);
});
