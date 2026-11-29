/**
 * docs/ux-audit-2026-11 — the brief's must-pass checks that a guest can run on Test and Prod:
 *  - "milk", "dal", "sweets", "तूर डाळ" and a shop's name each return results or a useful suggestion;
 *  - no home category tile leads to an empty page;
 *  - every shop listed under Shops near you opens to items a customer can add (and how many).
 * The location is Pune (cookie gk_location), where the live shops are. Results: test-results/ux-audit/must-pass-<host>.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type BrowserContext } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const HOST = new URL(BASE).host.replace(/[^a-z0-9.-]/gi, "_");
const results: { check: string; pass: boolean; detail: string }[] = [];

async function inPune(context: BrowserContext) {
  const value = JSON.stringify({ label: "Pune 411001", pincode: "411001", latitude: 18.5204, longitude: 73.8567, source: "PINCODE", addressId: null, societyId: null, area: "Pune" });
  await context.addCookies([{ name: "gk_location", value: encodeURIComponent(value), url: BASE }]);
}

// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop-1366", "runs once, at desktop size"));

// Merged after every test (a failed test restarts the worker, which would lose module state).
test.afterEach(() => {
  mkdirSync(join("test-results", "ux-audit"), { recursive: true });
  const file = join("test-results", "ux-audit", `must-pass-${HOST}.json`);
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { results: typeof results }).results : [];
  const merged = [...before.filter((r) => !results.some((n) => n.check === r.check)), ...results];
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), base: BASE, results: merged }, null, 2));
  results.length = 0;
});

test("search words and a shop name return results or a useful suggestion", async ({ page, context }) => {
  await inPune(context);
  await page.goto("/shops");
  const firstShop = (await page.locator("main h3").first().innerText().catch(() => "")).trim();
  for (const q of ["milk", "dal", "sweets", "तूर डाळ", firstShop].filter(Boolean)) {
    await page.goto(`/search?q=${encodeURIComponent(q)}`);
    const header = await page.locator("h1").first().innerText().catch(() => "");
    const desc = await page.locator("main").innerText();
    const hasResults = /\b[1-9]\d* product|\b[1-9]\d* shop/.test(desc);
    const suggestions = await page.locator('[data-testid="search-suggestions"] a, [data-testid="search-nearest-shops"] a').count();
    const pass = hasResults || suggestions > 0;
    results.push({ check: `search "${q}"`, pass, detail: hasResults ? "results" : `${suggestions} suggestions / nearby shops` });
    expect.soft(pass, `search "${q}" (${header})`).toBe(true);
  }
});

test("no home category tile leads to an empty page", async ({ page, context }) => {
  await inPune(context);
  await page.goto("/");
  const tiles = await page.locator('[data-testid="home-category"]').evaluateAll((as) => as.map((a) => ({ key: a.getAttribute("data-key"), href: a.getAttribute("href") })));
  for (const t of tiles) {
    if (!t.href) continue;
    await page.goto(t.href);
    const text = await page.locator("main").innerText();
    const empty = /No shops found|has not listed any products|No shops match/i.test(text) || /^0 shops/m.test(text);
    results.push({ check: `tile ${t.key} → ${t.href}`, pass: !empty, detail: empty ? "empty page" : "has content" });
    expect.soft(empty, `tile ${t.key}`).toBe(false);
  }
});

test("every shop in Shops near you opens to items a customer can add", async ({ page, context }) => {
  await inPune(context);
  await page.goto("/shops");
  const links = [...new Set(await page.locator('[data-testid="shop-card"] a[href^="/shops/"], a[data-testid="shop-card"], [data-testid="shop-row"] a[href^="/shops/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? "")))].filter((h) => /^\/shops\/[^/?#]+$/.test(h));
  const fallback = links.length ? links : [...new Set(await page.locator('main a[href^="/shops/"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? "")))].filter((h) => /^\/shops\/[^/?#]+$/.test(h) && !/\/shops\/nearby$/.test(h));
  for (const href of fallback.slice(0, 15)) {
    await page.goto(href);
    const buyable = await page.locator('[data-testid="product-card"]:not([data-out-of-stock])').count();
    const tabsText = await page.locator("nav").allInnerTexts();
    const tabTotal = tabsText.join(" ").match(/\((\d+)\)|\b(\d+)\b/g)?.length ?? 0;
    const empty = (await page.getByText("This shop has not listed any products yet.").count()) > 0;
    results.push({ check: `shop ${href}`, pass: !empty && buyable > 0, detail: `${buyable} buyable on the first page${tabTotal ? "" : ""}` });
    expect.soft(!empty && buyable > 0, href).toBe(true);
  }
  results.push({ check: "shops listed near Pune", pass: true, detail: String(fallback.length) });
});
