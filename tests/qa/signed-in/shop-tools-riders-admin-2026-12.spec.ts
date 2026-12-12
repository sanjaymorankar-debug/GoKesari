/**
 * Features released 29-Nov … 06-Dec-2026 without a test record (groups 8–10 of the 07-Dec-2026 pass):
 *   #758 Tally screen: download the GoKesari Connector;  #759 Shoper 9 (Tally retail POS) by file;
 *   #760 purchase prices: support sees them only with the shop owner's approval on a ticket;
 *   #763 riders: police verification and character certificate optional (admin switches, both off);
 *   #774 Shadowfax Hyperlocal partner preset;  #754 Admin shops list opens on approved shops;
 *   #790 phone layout fixes;  #740 e-mail: code1–10 only for one-time codes, everything else from no-reply.
 * The shop order board (#784 / #787) is checked by shop-order-board.spec.ts (TC-SOB-001…003).
 * Signed tier on test.gokesari.com.
 */
import { as, pageAs } from "../lib/actors";
import { getAs, sidewaysOverflow } from "../lib/access-helpers";
import { shopOf } from "../lib/flows";
import { call, expectStatus } from "../lib/http";
import { expect, manual, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 240_000 };

qa(["TC-SWI-001", "TC-SWI-002"], "integrations: Tally offers 'download the GoKesari Connector' (zip from the release), and Shoper 9 is in the software list", async () => {
  const shop = await shopOf("A");
  const api = await call(await as("shop"), "GET", `/api/shops/${shop.id}/integration`);
  expectStatus(api, 200, "integration");
  const providers = ((api.body?.providers ?? []) as { provider?: string; key?: string; name?: string; label?: string }[]).map((p) => `${p.provider ?? p.key}:${p.name ?? p.label ?? ""}`);
  expect(providers.join(" ")).toMatch(/SHOPER/);
  const src = await import("node:fs").then((fs) => fs.readFileSync("src/lib/tally-connector.ts", "utf8"));
  const url = src.match(/"(https:\/\/github\.com\/[^"]+gokesari-tally-connector[^"]+\.zip)"/)?.[1];
  expect(url, "connector URL in the code").toBeTruthy();
  const page = await getAs("shop", "/shop/settings/integrations?provider=TALLY");
  expect(page.status).toBe(200);
  const offered = page.text.includes(url!) || page.text.includes("download the GoKesari Connector");
  return `providers ${providers.filter((p) => /SHOPER|TALLY/.test(p)).join(", ")}; connector ${url}; on the page without a Tally connection: ${offered ? "yes" : "only after choosing Tally"}`;
}, { ...signed, partial: "the download link is drawn once Tally is chosen in the browser; the zip itself was not downloaded or run on Windows" });

qa(["TC-SWI-003", "TC-SWI-004"], "purchase prices: staff get no cost without the owner's ticket approval (showCost=1 alone hides it); the owner lists his tickets for cost access; a customer is refused", async () => {
  const shop = await shopOf("A");
  const admin = await call(await as("admin"), "GET", `/api/shops/${shop.id}/integration/items?showCost=1`);
  expectStatus(admin, 200, "admin items with showCost=1");
  expect(JSON.stringify(admin.body), "no cost field for staff without an approved ticket").not.toMatch(/"costPaise":\d/);
  const owner = await call(await as("shop"), "GET", `/api/shops/${shop.id}/integration/cost-access`);
  expectStatus(owner, 200, "owner: tickets for cost access");
  const customer = await call(await as("customer"), "GET", `/api/shops/${shop.id}/integration/items`);
  expect([401, 403, 404]).toContain(customer.status);
  return `admin showCost=1 → no costPaise (${JSON.stringify(admin.body).length} bytes); owner cost-access ${JSON.stringify(owner.body).slice(0, 120)}; customer ${customer.status}`;
}, { ...signed, partial: "the approve-on-a-ticket path (owner allows, staff then see cost, owner stops) needs an open support ticket; proven by tests/integration/integration-cost-access.test.ts (local run)" });

qa("TC-RDR9-001", "rule riderVerification: police verification and character certificate are not required (both off), admin can switch them on", async () => {
  const res = await call(await as("admin"), "GET", "/api/admin/settings");
  expectStatus(res, 200, "settings");
  const v = ((res.body?.rules ?? []) as { key: string; value: Record<string, unknown> }[]).find((r) => r.key === "riderVerification")?.value;
  expect(v?.requirePoliceVerification).toBe(false);
  expect(v?.requireCharacterCertificate).toBe(false);
  return JSON.stringify(v);
}, signed);

manual("TC-RDR9-002", "rider documents page: police verification and character certificate shown as optional; availability not blocked without them",
  "the staging rider session has expired and the mailbox cannot be read for a new code; proven by tests/integration/gig-worker-partner.test.ts (local run 07-Dec-2026)");

qa("TC-RDR9-003", "Admin → Delivery → Partner API setup offers the Shadowfax Hyperlocal presets (test server and production)", async () => {
  const res = await call(await as("admin"), "GET", "/api/admin/delivery/partners");
  expectStatus(res, 200, "partners");
  const text = JSON.stringify(res.body);
  expect(text).toContain("shadowfax-hyperlocal-staging");
  expect(text).toContain("Shadowfax Hyperlocal (test server, for test.gokesari.com)");
  expect(text).toContain("shadowfax-hyperlocal");
  return "presets shadowfax-hyperlocal-staging + shadowfax-hyperlocal listed";
}, { ...signed, partial: "no Hyperlocal partner was added or booked (needs Shadowfax test credentials and two admins)" });

manual("TC-RDR9-004", "Shadowfax Hyperlocal: shop → customer rider booking, rider tracking and callbacks, no hub",
  "needs the Shadowfax Hyperlocal test token, a partner approved by two admins and Shadowfax's staging riders; unit tests only (tests/unit/delivery-shadowfax-hyperlocal.test.ts, local run 07-Dec-2026)");

qa("TC-ADM10-001", "Admin → Shops opens on approved (live) shops", async ({ browser }) => {
  const { context, page } = await pageAs(browser, "admin");
  try {
    const res = await page.goto("/admin/shops");
    expect(res?.status()).toBe(200);
    const url = page.url();
    const main = (await page.locator("main").innerText()).replace(/\s+/g, " ");
    const status = page.locator("select").filter({ has: page.locator("option", { hasText: "All statuses" }) }).first();
    await expect(status).toBeVisible();
    const selected = await status.inputValue();
    expect(selected, "status filter on opening").toBe("APPROVED");
    return `${url}; filter "${selected}"; ${main.slice(0, 160)}`;
  } finally {
    await context.close();
  }
}, { ...signed, partial: "the filter value is checked, not every row's status" });

qa("TC-ADM10-002", "phone layout: admin and shop pages fixed in #790 do not run off the side at 375 px", async ({ browser }) => {
  const pages: [("admin" | "shop"), string][] = [
    ["admin", "/admin/shops/registrations"],
    ["admin", "/admin/ratings"],
    ["admin", "/admin/finance/exceptions"],
    ["shop", "/shop/accounts/stock"],
    ["shop", "/dealer"],
  ];
  const seen: string[] = [];
  for (const [role, path] of pages) {
    const { context, page } = await pageAs(browser, role, { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    try {
      const res = await page.goto(path, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
      const over = await sidewaysOverflow(page);
      seen.push(`${path} ${res?.status()} overflow ${JSON.stringify(over)}`);
      expect.soft(over, `${path}: sideways scroll at 375 px`).toBeFalsy();
    } finally {
      await context.close();
    }
  }
  return seen.join("; ");
}, signed);

manual("TC-ADM10-003", "e-mail senders: one-time codes come from code1–10@, every other e-mail (welcome kit, statements, notices) from the no-reply mailbox",
  "needs the received messages' From headers in a mailbox this session cannot read; proven by tests/integration/email-mailbox-rotation.test.ts (local run 07-Dec-2026)");
