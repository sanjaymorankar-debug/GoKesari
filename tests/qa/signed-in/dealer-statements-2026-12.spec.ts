/**
 * Dealer money and reports released 29-Nov … 06-Dec-2026:
 *   #704 commission earnings report (Admin → Dealers → Earnings report, CSV) — dealer / super dealer / GoKesari split;
 *   #755 / #756 commission statement e-mail, every Monday for every dealer + financial year to date;
 *   #802 copy of each statement to ceo@gokesari.com + weekly / monthly CEO summary (rule dealerReports);
 *   #793 payouts use the bank account the dealer verified on his shop / profile ("Where your commission is paid");
 *   #753 shops moved to another dealer's code earn their unearned commission for the new dealer.
 *
 * Signed tier on test.gokesari.com: the staging shop owner is an approved Free dealer. E-mails cannot be read
 * from this session (staging mail goes to the owner's mailboxes), so their content is proven by the local unit /
 * integration run; a referral move needs a second admin's approval (four-eye), so it is local too.
 */
import { as, pageAs } from "../lib/actors";
import { call, expectStatus } from "../lib/http";
import { expect, manual, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 240_000 };

qa("TC-DSTM-001", "rule dealerReports: statements copied to ceo@gokesari.com and the CEO summary on", async () => {
  const res = await call(await as("admin"), "GET", "/api/admin/settings");
  expectStatus(res, 200, "settings");
  const v = ((res.body?.rules ?? []) as { key: string; value: Record<string, unknown> }[]).find((r) => r.key === "dealerReports")?.value;
  expect(v?.ceoEmails).toEqual(["ceo@gokesari.com"]);
  expect(v?.copyEachStatement).toBe(true);
  expect(v?.ceoSummary).toBe(true);
  return JSON.stringify(v);
}, signed);

manual("TC-DSTM-002", "statement e-mail: branded header, period, dealer code, three summary figures, 'Your shops' table with Total, balance and next payout, button to /dealer",
  "staging e-mail is not readable from this session; proven by tests/unit/dealer-report-email.test.ts (local run 07-Dec-2026)");
manual("TC-DSTM-003", "every Monday 05.00 IST every approved dealer gets last week's statement, even at ₹0; each statement shows 'Financial year YYYY-YY to date'",
  "scheduled job + e-mail; proven by tests/unit/dealer-report-email.test.ts + cron-schedule integration (local run 07-Dec-2026)");
manual("TC-DSTM-004", "CEO copy of each statement ('CEO copy' line) and the weekly / monthly CEO summary of all dealers; one send per period and address",
  "scheduled job + e-mail; proven by tests/unit/dealer-ceo-report-email.test.ts + cron-schedule integration (local run 07-Dec-2026)");

qa("TC-DSTM-005", "/dealer: 'Where your commission is paid' shows the bank status, the masked PAN and a link to the bank page (no second bank form)", async ({ browser }) => {
  const { context, page } = await pageAs(browser, "shop");
  try {
    await page.goto("/dealer");
    const card = page.getByTestId("dealer-payout-details");
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Where your commission is paid" })).toBeVisible();
    await expect(card).toContainText(/Bank account\s*(verified|missing|not verified)/);
    await expect(card).toContainText(/PAN\s*X{6}\d{3}[A-Z]|Add PAN/);
    const link = card.getByRole("link", { name: /(Add|Change|Verify) bank account/ });
    await expect(link).toBeVisible();
    const href = (await link.getAttribute("href")) ?? "";
    expect(href, "link goes to the existing bank page, not the locked dealer form").not.toMatch(/\/dealer\/apply|application/);
    return `${(await card.innerText()).replace(/\s+/g, " ").slice(0, 160)} → ${href}`;
  } finally {
    await context.close();
  }
}, { ...signed, mobile: true, partial: "the test dealer's shop account is UPI (not a bank account), so 'payouts move to the verified bank account' itself is proven by tests/integration/dealer-payout-details.test.ts" });

qa(["TC-DSTM-006", "TC-DSTM-007"], "earnings report: this FY for all dealers; GoKesari earned = fees before GST + order commission − dealer − franchise owners − super dealer, for every row", async () => {
  const res = await call(await as("admin"), "GET", "/api/admin/dealer-earnings-report?preset=year");
  expectStatus(res, 200, "earnings report");
  const r = res.body;
  expect(r.period.label).toMatch(/^FY 20\d\d-\d\d/);
  type Row = { dealerName: string; feesReceivedPaise: number; gstOnFeesPaise: number; feesBasePaise: number; orderCommissionPaise: number; dealerEarnedPaise: number; otherEarnedPaise: number; superEarnedPaise: number; gokesariEarnedPaise: number };
  const rows = r.rows as Row[];
  expect(rows.length).toBeGreaterThan(0);
  for (const x of rows) {
    expect(x.feesBasePaise + x.gstOnFeesPaise, `${x.dealerName}: fees = base + GST`).toBe(x.feesReceivedPaise);
    expect(x.gokesariEarnedPaise, `${x.dealerName}: GoKesari share`).toBe(x.feesBasePaise + x.orderCommissionPaise - x.dealerEarnedPaise - x.otherEarnedPaise - x.superEarnedPaise);
  }
  const quarter = await call(await as("admin"), "GET", "/api/admin/dealer-earnings-report?preset=quarter");
  expectStatus(quarter, 200, "quarter");
  const custom = await call(await as("admin"), "GET", "/api/admin/dealer-earnings-report?preset=custom&from=2026-11-01&to=2026-11-30");
  expectStatus(custom, 200, "custom");
  expect(custom.body.period.from).toBe("2026-11-01");
  return `${r.period.label}: ${rows.length} rows, split adds up on every row; quarter "${quarter.body.period.label}", custom "${custom.body.period.label}"`;
}, signed);

qa(["TC-DSTM-008", "TC-DSTM-009"], "earnings report CSV download (admin) with the 13 columns; refused to a shop owner / customer", async () => {
  const csv = await call(await as("admin"), "GET", "/api/admin/dealer-earnings-report?preset=month&format=csv");
  expectStatus(csv, 200, "CSV");
  expect(csv.headers["content-type"]).toContain("text/csv");
  expect(csv.headers["content-disposition"]).toMatch(/attachment; filename="gokesari-commission-/);
  expect(csv.text).toContain("Dealer,Code,Super dealer,Shops,Fees received incl. GST (Rs),GST on fees (Rs),Order commission (Rs),Dealer earned (Rs),Zone franchise owners (Rs),Super dealer earned (Rs),GoKesari earned (Rs),TDS deducted - dealer (Rs),TDS deducted - super dealer (Rs)");
  const seen: string[] = [];
  for (const role of ["shop", "customer"] as const) {
    const res = await call(await as(role), "GET", "/api/admin/dealer-earnings-report?preset=month");
    expect([401, 403], `${role}: ${res.status}`).toContain(res.status);
    seen.push(`${role} ${res.status}`);
  }
  return `CSV ok (${csv.text.split("\n").length} lines); ${seen.join(", ")}`;
}, signed);

qa("TC-DSTM-010", "Admin → Dealers → Earnings report page opens with the period choices", async ({ browser }) => {
  const { context, page } = await pageAs(browser, "admin");
  try {
    const res = await page.goto("/admin/dealers/earnings");
    expect(res?.status()).toBe(200);
    await expect(page.locator("main")).toContainText(/Earnings report|Commission earnings/i);
    await expect(page.locator("main")).toContainText(/This month|month/i);
    await expect(page.locator("main")).toContainText(/financial year|FY/i);
    return (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 200);
  } finally {
    await context.close();
  }
}, { ...signed, mobile: true });

manual("TC-DSTM-011", "referral move approved: the moved shops' not-yet-earned commission goes to the new dealer at once; already-earned stays; never paid twice",
  "a referral move needs a second admin's approval (four-eye) and real dealer data; proven by the integration suites named in PR #753 (dealer-promotion-admin, franchise-pmr, dealer-scheme-calculator) — dealer-promotion-admin run locally 07-Dec-2026");
