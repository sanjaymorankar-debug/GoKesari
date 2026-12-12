/**
 * Franchise fee: pay in full or a 25% advance + 3 / 6 monthly instalments (PR #728, migration 0239; EMI ON on
 * both sites by the owner's decision of 30-Nov-2026). Signed tier on test.gokesari.com: the cart is priced (no
 * zone is reserved, nothing is paid). Reserving, paying the advance (Cashfree sandbox), the schedule on
 * /franchise/my, reminders, suspension and release are proven by the local integration run.
 */
import { as, pageAs } from "../lib/actors";
import { call, expectStatus } from "../lib/http";
import { blocked, expect, manual, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 240_000 };

async function freeZone(): Promise<string> {
  const res = await call(await as("customer"), "GET", "/api/franchise/zones");
  expectStatus(res, 200, "zones");
  const zone = ((res.body?.zones ?? []) as { zoneId: string; status: string; slotsFree: number }[]).find((z) => z.status === "AVAILABLE" && z.slotsFree > 0);
  if (!zone) blocked("no franchise zone is available on this site");
  return zone.zoneId;
}

qa("TC-FEMI-001", "admin franchise settings carry EMI on, advance 25%, instalment choices 3 and 6, 30 days apart, grace 7, release 30", async () => {
  const res = await call(await as("admin"), "GET", "/api/admin/franchise");
  expectStatus(res, 200, "admin franchise");
  const c = res.body?.config?.config ?? {};
  expect(c.instalmentsEnabled).toBe(true);
  expect(c.instalmentAdvanceBp).toBe(2500);
  expect(c.instalmentCounts).toEqual([3, 6]);
  expect(c.instalmentIntervalDays).toBe(30);
  expect(c.instalmentGraceDays).toBe(7);
  expect(c.instalmentReleaseDays).toBe(30);
  return `config v${res.body?.config?.version}: EMI on, 25% advance, 3/6, every 30 days, grace 7, release 30`;
}, signed);

qa(["TC-FEMI-002", "TC-FEMI-003"], "franchise cart: pay in full, or 25% advance + 3 or 6 instalments with the same total and no extra charge", async () => {
  const zone = await freeZone();
  const res = await call(await as("customer"), "POST", "/api/franchise/cart", { zoneIds: [zone] });
  expectStatus(res, 200, `price ${zone}`);
  const b = res.body;
  expect(b.problems ?? []).toEqual([]);
  const total = Number(b.totalPaise);
  expect(total).toBe(Number(b.basePaise) + Number(b.gstPaise));
  const plans = (b.instalmentPlans ?? []) as { count: number; advancePaise: number; emiPaise: number; lastPaise: number; totalPaise: number }[];
  expect(plans.map((p) => p.count)).toEqual([3, 6]);
  for (const p of plans) {
    expect(p.totalPaise, `${p.count}: same total`).toBe(total);
    expect(p.advancePaise, `${p.count}: 25% advance`).toBe(Math.round(total * 0.25));
    expect(p.advancePaise + p.emiPaise * (p.count - 1) + p.lastPaise, `${p.count}: advance + instalments = total`).toBe(total);
  }
  return `${zone}: total ₹${total / 100}; ` + plans.map((p) => `${p.count}× → ₹${p.advancePaise / 100} now + ${p.count} × ₹${p.emiPaise / 100}`).join("; ");
}, signed);

qa("TC-FEMI-004", "booking screen: 'Pay in full now' and 'advance now + 3 / 6 monthly instalments', with the EMI terms (suspended after 7 days, released after 30)", async ({ browser }) => {
  const zone = await freeZone();
  const { context, page } = await pageAs(browser, "shop");
  try {
    await page.goto(`/franchise/start?model=paid&zones=${zone}`);
    // Onboarding v2: a plan is chosen first, then the cart is priced.
    const plan = page.getByTestId("franchise-plans").getByRole("radio").first();
    if (await plan.isVisible({ timeout: 20_000 }).catch(() => false)) await plan.check();
    const payPlan = page.getByTestId("franchise-pay-plan");
    if (!(await payPlan.isVisible({ timeout: 30_000 }).catch(() => false))) {
      blocked("on /franchise/start the pay-plan choice comes after 'Choose zones and plan', which POSTs /api/franchise/start {model: paid} and rewrites the test dealer's record from the shop — not pressed on the shared test account");
    }
    await expect(payPlan.getByTestId("franchise-pay-full")).toBeVisible();
    await expect(payPlan).toContainText("Pay in full now");
    await expect(payPlan.getByTestId("franchise-pay-emi-3")).toBeVisible();
    await expect(payPlan.getByTestId("franchise-pay-emi-6")).toBeVisible();
    await payPlan.getByTestId("franchise-pay-emi-3").check();
    await expect(page.getByTestId("franchise-emi-terms")).toContainText("suspended after 7 days");
    await expect(page.getByTestId("franchise-emi-terms")).toContainText("after 30 days the zone is released");
    return `${zone}: ${(await payPlan.innerText()).replace(/\s+/g, " ").slice(0, 240)}`;
  } finally {
    await context.close();
  }
}, { ...signed, mobile: true, partial: "the booking is not reserved and the advance not paid (zone hold, Cashfree sandbox)" });

manual("TC-FEMI-005", "paying the 25% advance activates the zones; /franchise/my shows the schedule and 'Pay instalment n'",
  "needs a zone reserved and the advance paid through Cashfree sandbox (Sandbox payment workflow); proven by tests/integration/franchise-instalments.test.ts (local run 07-Dec-2026)");
manual("TC-FEMI-006", "commission earned during the instalments is held until the last instalment, then paid",
  "time-based; proven by tests/integration/franchise-instalments.test.ts (local run 07-Dec-2026)");
manual("TC-FEMI-007", "missed instalment: reminders, suspended after 7 days, active again once paid; after 30 days zone released, remaining instalments cancelled, paid amount kept",
  "time-based (cron); proven by tests/integration/franchise-instalments.test.ts (local run 07-Dec-2026)");
manual("TC-FEMI-008", "admin refund cancels the instalments still due; a zone lost after a late advance shrinks the remaining instalments",
  "needs a paid booking and an admin refund; proven by tests/integration/franchise-instalments.test.ts (local run 07-Dec-2026)");
