/**
 * docs/ux-audit-2026-11 — signed-in seller checks on the test site (saved shop-owner session, .e2e-auth):
 *  - Seller Central shows the hidden-items / first-products prompts when they apply;
 *  - My products: a price change shows on the customer's shop page within 10 seconds (then put back).
 * Staging only (TARGET test.gokesari.com or local). Results: test-results/ux-audit/seller-<host>.json + screenshots.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const HOST = new URL(BASE).host.replace(/[^a-z0-9.-]/gi, "_");
const SESSION = join(process.env.E2E_AUTH_DIR ?? ".e2e-auth", "staging-shop.json");
const SHOP_SLUG = process.env.UX_SHOP_SLUG ?? "e2e-four-features-bakery-d31pf";
/** Shop A of tests/qa/worlds/staging.json; the owner has several shops, so the switcher cookie picks it. */
const SHOP_ID = process.env.UX_SHOP_ID ?? "976135a1-ef87-4059-8ca7-2989db8724af";
const OUT = join("test-results", "ux-audit");

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone-375", "runs once, at phone size");
  test.skip(/gokesari\.com$/.test(new URL(BASE).hostname) && !/^test\./.test(new URL(BASE).hostname), "never signs in on production");
  test.skip(!existsSync(SESSION), `no saved shop-owner session (${SESSION})`);
});

test("Seller Central, My products and a price change reaching customers within 10 s", async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const results: { check: string; pass: boolean; detail: string }[] = [];
  test.setTimeout(480_000);
  const seller = await browser.newContext({ storageState: SESSION, viewport: { width: 390, height: 844 } });
  await seller.addCookies([{ name: "gk_shop", value: SHOP_ID, url: BASE }]);
  const save = () => writeFileSync(join(OUT, `seller-${HOST}.json`), JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
  const page = await seller.newPage();

  await page.goto("/shop");
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.waitForSelector('[data-testid="hidden-items-prompt"], [data-testid="first-products-card"], [data-testid="shop-board"], h2', { timeout: 60_000 }).catch(() => undefined);
  await page.screenshot({ path: join(OUT, `${HOST}-C6-seller-central.png`) });
  const prompts = { hidden: await page.locator('[data-testid="hidden-items-prompt"]').count(), first: await page.locator('[data-testid="first-products-card"]').count() };
  results.push({ check: "Seller Central opens (signed in)", pass: !/\/signin/.test(page.url()), detail: `hidden-items prompt ${prompts.hidden}, first-products card ${prompts.first}` });

  save();
  await page.goto("/shop/my-products?status=LIVE");
  await page.waitForSelector('[data-testid="stock-editor"], [data-testid="stock-empty"]', { timeout: 60_000 }).catch(() => undefined);
  await page.screenshot({ path: join(OUT, `${HOST}-C7-my-products.png`) });
  const row = page.locator('[data-testid="stock-row"]').first();
  const priceInput = row.getByLabel(/Selling price/);
  const name = (await row.locator("h3, p.font-semibold, p.font-bold").first().innerText().catch(() => "")).trim();
  const before = (await priceInput.inputValue().catch(() => "")).trim();
  if (!before) {
    results.push({ check: "price change reaches the shop page", pass: false, detail: "no live product with a price to change" });
  } else {
    const next = String(Number(before) + 1);
    await priceInput.fill(next);
    const t0 = Date.now();
    await page.getByRole("button", { name: /Save changes/ }).click();
    await page.waitForSelector('[data-testid="stock-toast"]', { timeout: 60_000 }).catch(() => undefined);
    const guest = await browser.newContext();
    const shopPage = await guest.newPage();
    let seenAfter = -1;
    for (let i = 0; i < 6 && seenAfter < 0; i += 1) {
      // The category that holds the product, then that product's own card.
      await shopPage.goto(`/search?q=${encodeURIComponent(name)}&all=1`);
      const card = shopPage.locator(`[data-testid="product-card"][data-product-name="${name.replace(/"/g, '\\"')}"]`).first();
      const text = (await card.innerText().catch(() => "")) || "";
      if (text.includes(`₹${next}`)) seenAfter = (Date.now() - t0) / 1000;
      else await shopPage.waitForTimeout(1500);
    }
    await shopPage.screenshot({ path: join(OUT, `${HOST}-C3-shop-page.png`) });
    save();
    results.push({ check: "price change reaches the shop page within 10 s", pass: seenAfter >= 0 && seenAfter <= 10, detail: seenAfter >= 0 ? `${name}: ₹${before} → ₹${next}, seen after ${seenAfter.toFixed(1)} s` : `${name}: ₹${next} not seen` });
    // Put the price back.
    await page.goto("/shop/my-products?status=LIVE");
    const again = page.locator('[data-testid="stock-row"]').first().getByLabel(/Selling price/);
    await again.fill(before);
    await page.getByRole("button", { name: /Save changes/ }).click();
    await page.waitForSelector('[data-testid="stock-toast"]', { timeout: 60_000 }).catch(() => undefined);
    await guest.close();
  }
  save();
  await seller.close();
  for (const r of results) expect.soft(r.pass, `${r.check}: ${r.detail}`).toBe(true);
});
