/**
 * "Made in India" search filter (docs/made-in-india-filter-2026-11). Production-safe: GETs of
 * public pages only.
 *
 * The chip on /search turns ?india=1 on and off; with it on the page shows goods only (no shops
 * tab) and says it is filtering by the pack's country of origin; with no words it lists every
 * Made in India product. The filtered list can never be longer than the unfiltered one.
 */
import { expect, qa } from "../lib/record";
import { open } from "../lib/shopping-helpers";
import { TARGET } from "../lib/target";

qa("TC-MII-001", "Made in India: the /search chip switches the filter on and off and keeps the words", async ({ page }) => {
  await open(page, "/search?q=milk");
  const chip = page.getByTestId("search-made-in-india-chip");
  await expect(chip).toHaveAttribute("href", "/search?q=milk&india=1");
  await expect(chip).toHaveAttribute("aria-pressed", "false");

  await open(page, "/search?q=milk&india=1");
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(chip).toHaveAttribute("href", "/search?q=milk");
  await expect(page.getByText("Country of origin: India")).toBeVisible();
  // Goods only: no Shops tab while the filter is on.
  await expect(page.getByRole("link", { name: /^Shops\d/ })).toHaveCount(0);
  return `${TARGET}: chip on/off round trip on /search?q=milk`;
}, { mobile: true });

qa("TC-MII-002", "Made in India: the filtered list is never longer than the unfiltered one", async ({ page }) => {
  const count = async (path: string) => {
    await open(page, path);
    const text = (await page.locator("main").innerText()).match(/(\d+) products?/);
    return text ? Number(text[1]) : 0;
  };
  const all = await count("/search?q=milk");
  const india = await count("/search?q=milk&india=1");
  expect(india, "Made in India results").toBeLessThanOrEqual(all);
  return `${TARGET}: milk ${all} products, Made in India ${india}`;
});

qa("TC-MII-003", "Made in India: the search start page offers it, and with no words it lists Made in India products (or says none yet)", async ({ page }) => {
  await open(page, "/search");
  await expect(page.getByRole("link", { name: "Browse Made in India products" })).toHaveAttribute("href", "/search?q=&india=1");
  await open(page, "/search?q=&india=1");
  await expect(page.getByRole("heading", { name: "Made in India products" }).first()).toBeVisible();
  await expect(page.getByTestId("search-start")).toHaveCount(0);
  return `${TARGET}: /search?q=&india=1 lists Made in India goods`;
}, { mobile: true });
