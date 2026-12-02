/**
 * Shop order board (docs/shop-order-board-2026-12, flag shop_order_board_enabled): Seller Central → Orders
 * as stage tabs (New, Preparing, Ready, Out for delivery, Scheduled, Completed), an order search and one
 * card per order with one next-step button. Signed-in tier, the test shop owner. While the flag is off on
 * the target the checks report "blocked" (the old order list is unchanged).
 */
import { expect } from "@playwright/test";

import { pageAs } from "../lib/actors";
import { getAs } from "../lib/access-helpers";
import { blocked, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 180_000 };
const STAGES = ["new", "preparing", "ready", "out", "scheduled", "completed"];

async function boardPage(path = "/shop/orders") {
  const res = await getAs("shop", path);
  expect(res.status, `${path} for the shop owner`).toBe(200);
  if (!res.text.includes('data-testid="board-search"')) blocked("flag shop_order_board_enabled is off on this site (old order list shown)");
  return res.text;
}

qa("TC-SOB-001", "the shop's Orders page shows the six stage tabs and the order search box", async () => {
  const html = await boardPage();
  for (const key of STAGES) expect(html, `tab ${key}`).toContain(`data-key="${key}"`);
  expect(html).toContain("Enter order no. to find it");
  const seen: string[] = [];
  for (const key of STAGES) {
    const page = await boardPage(`/shop/orders?stage=${key}`);
    expect(page, `?stage=${key} marks its tab current`).toMatch(new RegExp(`aria-current="page"[^>]*data-key="${key}"|data-key="${key}"[^>]*aria-current="page"`));
    const cards = (page.match(/data-testid="board-order"/g) ?? []).length;
    if (cards === 0) expect(page, `${key}: empty state`).toContain('data-testid="board-empty"');
    seen.push(`${key} ${cards}`);
  }
  return `tabs and search present; cards per tab: ${seen.join(", ")}`;
}, signed);

qa("TC-SOB-002", "searching by order number finds that order on any tab, and an unknown number shows the no-match message", async () => {
  const none = await boardPage("/shop/orders?q=ZZ000000");
  expect(none).toContain('data-testid="board-empty"');
  expect(none).not.toContain('data-testid="board-order"');
  let numbered: string | null = null;
  for (const key of STAGES) {
    const m = (await boardPage(`/shop/orders?stage=${key}`)).match(/data-testid="board-order-number"[^>]*>#(?:<!-- -->)?([^<]+)</);
    if (m) {
      numbered = m[1].trim();
      break;
    }
  }
  if (!numbered) return "no orders for the test shop: only the no-match message was checked";
  const found = await boardPage(`/shop/orders?q=${encodeURIComponent(numbered.slice(-6))}`);
  expect(found, `search for ${numbered}`).toContain(numbered);
  return `unknown number → no-match message; ${numbered} found by its last 6 characters`;
}, signed);

qa("TC-SOB-003", "on a phone the board's tabs, search and each card's one big button are visible and tappable", async ({ browser }) => {
  const { context, page } = await pageAs(browser, "shop", { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  try {
    await page.goto("/shop/orders?stage=completed");
    if ((await page.getByTestId("board-search").count()) === 0) blocked("flag shop_order_board_enabled is off on this site");
    await expect(page.getByRole("searchbox", { name: "Enter order no. to find it" })).toBeVisible();
    await page.getByRole("link", { name: /Preparing/ }).click();
    await expect(page).toHaveURL(/stage=preparing/);
    const cards = page.getByTestId("board-order");
    if ((await cards.count()) === 0) {
      await expect(page.getByTestId("board-empty")).toContainText("No orders are currently being prepared");
      return "Preparing is empty: the empty message shows";
    }
    const button = cards.first().getByTestId("board-action");
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box?.height ?? 0, "the big button is at least 44 px tall").toBeGreaterThanOrEqual(44);
    return `Preparing has ${await cards.count()} card(s); first button "${(await button.textContent())?.trim()}"`;
  } finally {
    await context.close();
  }
}, signed);
