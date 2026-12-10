/**
 * Guest checks for features released between 27-Nov and 08-Dec-2026
 * (docs/testing/manual/cases-added-2026-12-08.json). Production-safe: GETs of public pages only.
 */
import { expect, qa } from "../lib/record";
import { open } from "../lib/shopping-helpers";
import { TARGET } from "../lib/target";

qa("TC-PLAT-002", "Smoke after the Next.js 16.4.5 upgrade: home, search, shop list and legal pages load without 500 or error page", async ({ page }) => {
  const seen: string[] = [];
  for (const path of ["/", "/search?q=milk", "/shops", "/legal/seller-terms", "/signin", "/sell"]) {
    const res = await open(page, path);
    seen.push(`${path} ${res?.status()}`);
  }
  const sw = await page.request.get("/sw.js");
  expect(sw.status(), "/sw.js").toBe(200);
  const version = (await sw.text()).match(/VERSION\s*=\s*["'`]([0-9a-f]{7,40})/)?.[1] ?? "unknown";
  return `${TARGET}: ${seen.join(", ")}; /sw.js VERSION ${version.slice(0, 8)}`;
}, { partial: "console hydration errors and signed-in pages are not checked here" });
