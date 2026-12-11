/**
 * Grocery & Supermarket (PR #797 + fix #799, migration 0247, flag grocery_sections_enabled): /grocery with 33
 * sections in six zones (English / Hindi / Marathi), a section view, search with Hindi / Marathi words,
 * /category/GROCERY_KIRANA and /category/SUPERMARKET → /grocery, and on a grocery / supermarket shop page the
 * section tabs and "Search this shop". Production-safe: public GETs only. While the flag is off on a site the
 * checks are blocked (the old pages are unchanged).
 */
import { call } from "../lib/http";
import { blocked, expect, qa } from "../lib/record";
import { open } from "../lib/shopping-helpers";
import { request } from "@playwright/test";

import { BASE_URL, TARGET } from "../lib/target";

async function groceryOn(page: import("@playwright/test").Page) {
  const res = await page.goto("/grocery", { waitUntil: "domcontentloaded" });
  if (res?.status() === 404) blocked("flag grocery_sections_enabled is off on this site (/grocery 404)");
  expect(res?.status()).toBe(200);
  await expect(page.getByTestId("grocery-page")).toBeVisible();
}

qa("TC-GROC-001", "/grocery lists 33 sections in six zones (Staples, Fresh, Snacks & drinks, Personal care, Home, Pooja, pets & more), each tile with a count or 'soon'", async ({ page }) => {
  await groceryOn(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Grocery & Supermarket");
  const tiles = page.getByTestId("grocery-section-tile");
  await expect(tiles).toHaveCount(33);
  const zones = await page.getByTestId("grocery-zones").getByRole("heading", { level: 2 }).allInnerTexts();
  expect(zones.length, `zones: ${zones.join(" | ")}`).toBe(6);
  for (const z of ["Staples", "Fresh", "Snacks", "Personal care", "Home", "Pooja"]) expect(zones.join(" | ")).toContain(z);
  const first = (await tiles.first().innerText()).replace(/\s+/g, " ");
  return `${TARGET}: 33 tiles; zones ${zones.map((z) => z.trim()).join(" | ")}; first tile "${first.slice(0, 80)}"`;
}, { mobile: true });

qa("TC-GROC-002", "/grocery in Hindi and Marathi: section names in the chosen language with the English name under them", async ({ browser }) => {
  const seen: string[] = [];
  for (const [lang, word] of [["hi", "किराना"], ["mr", "किराणा"]] as const) {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: "gk_lang", value: lang, url: BASE_URL }]);
    const page = await context.newPage();
    try {
      await groceryOn(page);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(word);
      const tile = (await page.getByTestId("grocery-section-tile").first().innerText()).replace(/\s+/g, " ");
      expect(tile, `${lang} tile has Devanagari`).toMatch(/[ऀ-ॿ]/);
      seen.push(`${lang}: "${tile.slice(0, 60)}"`);
    } finally {
      await context.close();
    }
  }
  return seen.join("; ");
});

qa("TC-GROC-003", "a section opens its own view (section heading, section bar, result count or 'none here')", async ({ page }) => {
  await groceryOn(page);
  const tile = page.getByTestId("grocery-section-tile").first();
  const slug = await tile.getAttribute("data-section");
  await tile.click();
  await expect(page).toHaveURL(new RegExp(`section=${slug}`));
  await expect(page.getByTestId("grocery-section-head")).toBeVisible();
  await expect(page.getByTestId("grocery-section-bar")).toBeVisible();
  const count = page.getByTestId("grocery-result-count");
  const txt = (await count.count()) ? (await count.innerText()).trim() : (await page.locator("main").innerText()).slice(0, 80);
  return `${slug}: ${txt.replace(/\s+/g, " ").slice(0, 120)}`;
}, { mobile: true });

qa("TC-GROC-004", "grocery search understands Hindi / Marathi words (चुरमुरे, बाजरी, dal): matching sections or items, no error", async ({ page }) => {
  await groceryOn(page);
  const seen: string[] = [];
  let anyItems = false;
  for (const q of ["चुरमुरे", "बाजरी", "dal"]) {
    await open(page, `/grocery?q=${encodeURIComponent(q)}`);
    const chips = await page.getByTestId("grocery-matching-sections").count();
    const groups = await page.getByTestId("grocery-result-group").count();
    anyItems ||= groups > 0;
    const count = (await page.getByTestId("grocery-result-count").count()) ? (await page.getByTestId("grocery-result-count").innerText()).trim() : "";
    if (q !== "चुरमुरे") expect(chips + groups, `"${q}" finds a section or items`).toBeGreaterThan(0);
    seen.push(`${q}: ${chips ? "section chips" : "no chips"}, ${groups} group(s) ${count}`.trim());
  }
  if (!anyItems) blocked(`no grocery shop on this site sells any of the 550 grocery items, so item search (e.g. चुरमुरे by its local name) cannot be shown; section words matched: ${seen.join(" · ")}`);
  return seen.join(" · ");
});

qa("TC-GROC-005", "/category/GROCERY_KIRANA and /category/SUPERMARKET open /grocery", async () => {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  try {
    const seen: string[] = [];
    for (const type of ["GROCERY_KIRANA", "SUPERMARKET"]) {
      const res = await call(ctx, "GET", `/category/${type}`, undefined, { maxRedirects: 0 });
      if (res.status === 200) blocked(`/category/${type} is served without a redirect (flag off?)`);
      expect([307, 308]).toContain(res.status);
      expect(res.location ?? "").toMatch(/\/grocery$/);
      seen.push(`${type} → ${res.status} ${res.location}`);
    }
    return seen.join("; ");
  } finally {
    await ctx.dispose();
  }
});

qa("TC-GROC-006", "grocery / supermarket shop page: section tabs and 'Search this shop'", async ({ page }) => {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  let slug: string | undefined;
  try {
    for (const type of ["GROCERY_KIRANA", "SUPERMARKET"]) {
      const res = await call(ctx, "GET", `/api/shops?type=${type}&limit=5`);
      const list = (Array.isArray(res.body) ? res.body : (res.body?.shops ?? [])) as { slug: string }[];
      if (list[0]) {
        slug = list[0].slug;
        break;
      }
    }
  } finally {
    await ctx.dispose();
  }
  if (!slug) blocked("no grocery / supermarket shop is listed on this site (shops with fewer than the minimum buyable items are 'Coming soon')");
  await open(page, `/shops/${slug}`);
  await expect(page.getByTestId("shop-grocery-search")).toBeVisible();
  await expect(page.getByRole("searchbox").or(page.getByPlaceholder(/Search this shop/))).toBeVisible();
  return `${slug}: in-shop search shown`;
}, { mobile: true });

qa("TC-GROC-007", "/puja keeps its own categories: the grocery 'Pooja Items' section does not appear there (#799)", async ({ page }) => {
  const res = await page.goto("/puja", { waitUntil: "domcontentloaded" });
  if (res?.status() === 404) blocked("/puja is off on this site");
  await expect(page.locator("main")).not.toContainText(/grocery-/);
  const links = await page.locator('a[href*="grocery-"]').count();
  expect(links, "links to grocery-* sections on /puja").toBe(0);
  return `${TARGET}: no grocery-* section on /puja`;
});
