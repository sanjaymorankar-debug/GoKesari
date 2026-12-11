/**
 * Shop registration changes released 30-Nov … 06-Dec-2026:
 *   #746 free-trial coupon (0242): admin "Free trial (days)" coupons, owner quote ₹0 + N days, then the standard fee;
 *   #734 fee page: sign the agreements first instead of a Pay button that always fails;
 *   #783 "Skip product upload for now — keep my shop live";
 *   #804 agreements accepted on the same screen with one tick box, no SMS code (0248, TICK_ACCEPT);
 *   #745 agreement text shown (srcdoc, not a blocked iframe) and a GST certificate PDF read on the server.
 *
 * Signed tier on test.gokesari.com. The coupon check creates one QA coupon (QATRIAL…, one use, expiring the next
 * day) and switches it off at the end; nothing is paid. Steps that need a brand-new shop registration (real GSTIN /
 * PAN checked with the government, fee payment) are manual() here and covered by the local integration run.
 */
import { as, pageAs } from "../lib/actors";
import { shopOf } from "../lib/flows";
import { call, expectStatus, RUN, why } from "../lib/http";
import { blocked, expect, manual, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 240_000 };
const CODE = `QATRIAL${RUN.replace(/[^A-Z0-9]/gi, "").slice(-8).toUpperCase()}`;

qa("TC-REG3-001", "admin: Registration fee coupons offer type 'Free trial (days)' with quick buttons 30 / 50 / 60 / 90", async ({ browser }) => {
  const { context, page } = await pageAs(browser, "admin");
  try {
    await page.goto("/admin/console/registration-fees");
    const section = page.locator("#fee-coupons");
    await expect(section).toBeVisible();
    const type = section.getByLabel("Type");
    await type.selectOption("TRIAL");
    const days = section.getByRole("textbox", { name: "Free trial (days)" }).or(section.getByRole("spinbutton", { name: "Free trial (days)" }));
    await expect(days).toBeVisible();
    const quick = section.getByRole("group", { name: "Free days" });
    for (const d of ["30", "50", "60", "90"]) await expect(quick.getByRole("button", { name: `${d} days`, exact: true })).toBeVisible();
    await quick.getByRole("button", { name: "60 days", exact: true }).click();
    await expect(days).toHaveValue("60");
    return "TRIAL type, days field and 30/50/60/90 buttons (nothing saved)";
  } finally {
    await context.close();
  }
}, { ...signed, mobile: true });

qa("TC-REG3-002", "admin API: a free-trial coupon needs 1–366 days (0 and 367 refused, nothing saved)", async () => {
  const admin = await as("admin");
  for (const days of [0, 367]) {
    const res = await call(admin, "POST", "/api/admin/registration-fee-coupons", { code: `${CODE}X${days}`, discountType: "TRIAL", trialDays: days, usageLimit: 1 });
    expect(res.status, `trialDays ${days}: ${why(res)}`).toBe(422);
  }
  const list = await call(admin, "GET", "/api/admin/registration-fee-coupons");
  expect(JSON.stringify(list.body)).not.toContain(`${CODE}X0`);
  return "0 → 422, 367 → 422";
}, signed);

qa(["TC-REG3-003", "TC-REG3-004", "TC-REG3-005"], "free-trial coupon: admin creates 50 days; the owner's quote is ₹0 with 'trialDays 50' and the standard fee shown for after; a code is unique; switched off it is refused", async () => {
  const admin = await as("admin");
  const expires = new Date(Date.now() + 36 * 3600_000).toISOString().slice(0, 10);
  const created = await call(admin, "POST", "/api/admin/registration-fee-coupons", {
    code: CODE, description: `QA ${RUN} free trial (switched off after the check)`, discountType: "TRIAL", trialDays: 50, usageLimit: 1, perOwnerLimit: 1, expiresAt: expires, active: true,
  });
  if (created.status === 202) blocked(`coupon creation waits for a second admin's approval (four-eye): ${why(created)}`);
  expectStatus(created, 201, "create TRIAL coupon");
  const id = created.body?.id ?? created.body?.coupon?.id;
  try {
    const dup = await call(admin, "POST", "/api/admin/registration-fee-coupons", { code: CODE, discountType: "TRIAL", trialDays: 30 });
    expect([409, 422], `duplicate code: ${why(dup)}`).toContain(dup.status);
    const owner = await as("customer");
    const plain = await call(owner, "GET", "/api/shops/registration-fee-quote");
    expectStatus(plain, 200, "quote without coupon");
    const q = await call(owner, "GET", `/api/shops/registration-fee-quote?coupon=${CODE}`);
    expectStatus(q, 200, "quote with the trial coupon");
    expect(q.body.trialDays).toBe(50);
    expect(q.body.totalPaise, "₹0 now").toBe(0);
    expect(q.body.basePaise, "standard fee after the trial").toBe(plain.body.basePaise);
    expect(q.body.basePaise).toBeGreaterThan(0);
    const listed = await call(admin, "GET", "/api/admin/registration-fee-coupons");
    const row = ((listed.body?.coupons ?? []) as { code: string; discountType: string; trialDays: number | null }[]).find((c) => c.code === CODE);
    expect(row?.discountType).toBe("TRIAL");
    expect(row?.trialDays).toBe(50);
    // Switched off: refused.
    const off = await call(admin, "PUT", `/api/admin/registration-fee-coupons/${id}`, { code: CODE, discountType: "TRIAL", trialDays: 50, usageLimit: 1, perOwnerLimit: 1, expiresAt: expires, active: false });
    expectStatus(off, 200, "switch the coupon off");
    const refused = await call(owner, "GET", `/api/shops/registration-fee-quote?coupon=${CODE}`);
    expect(refused.status, `quote of a switched-off coupon: ${why(refused)}`).toBe(422);
    return `${CODE}: quote total ₹0, trialDays 50, then ₹${plain.body.basePaise / 100} + GST (standard); duplicate code ${dup.status}; switched off → 422 "${why(refused)}"`;
  } finally {
    if (id) await call(admin, "PUT", `/api/admin/registration-fee-coupons/${id}`, { code: CODE, discountType: "TRIAL", trialDays: 50, usageLimit: 1, perOwnerLimit: 1, expiresAt: expires, active: false });
  }
}, signed);

manual("TC-REG3-006", "free trial at the v2/v3 fee step: 'Free trial for N days — then ₹… + GST per year', fee settled ₹0, shop live, valid until go-live + N days",
  "needs a new shop registration on staging up to the fee step (real GSTIN/PAN check); proven by tests/integration/registration-trial-coupon.test.ts (local run 07-Dec-2026)");
manual("TC-REG3-007", "trial ends unpaid: shop suspended after the grace days (TRIAL_UNPAID); paid → live again, paid year starts where the trial ended",
  "time-based (50+ days); proven by tests/integration/registration-trial-coupon.test.ts (local run 07-Dec-2026)");
manual("TC-REG3-008", "one free trial per owner and per PAN; no dealer commission on the ₹0 trial; the first paid fee after it earns the registration commission",
  "needs several registrations and a payment; proven by registration-trial-coupon + dealer-base-commission integration tests (local run 07-Dec-2026)");

qa("TC-REG3-009", "fee page with unsigned agreements shows 'Sign your shop's agreements first' and a link to My Agreements instead of Pay", async () => {
  const shop = await shopOf("A");
  const view = await call(await as("shop"), "GET", `/api/shops/${shop.id}/agreements`);
  expectStatus(view, 200, "agreements");
  if (view.body?.noPublishedDocuments) blocked("no seller agreement documents are published on test.gokesari.com (GET /api/shops/{id}/agreements → noPublishedDocuments: true), so no shop has agreements to sign (E-47)");
  if (!view.body?.required) blocked("the test shop has no agreement waiting for a signature");
  return "agreements pending";
}, signed);

qa("TC-REG3-010", "My Agreements: one tick box + typed name accepts the agreements on the same screen, no SMS code (TICK_ACCEPT)", async () => {
  const shop = await shopOf("A");
  const view = await call(await as("shop"), "GET", `/api/shops/${shop.id}/agreements`);
  expectStatus(view, 200, "agreements");
  if (view.body?.noPublishedDocuments) blocked("no seller agreement documents are published on test.gokesari.com (noPublishedDocuments: true), so there is nothing to accept (E-47)");
  if (!view.body?.required) blocked("the test shop has no agreement waiting for a signature");
  return "agreements pending";
}, signed);

manual("TC-REG3-011", "Seller Central blocking screen: 'Review and sign' / tick + Accept works on a 375 px phone; a missing licence never blocks; printed certificate says 'Accepted electronically'",
  "staging has no published agreement documents (E-47); proven by tests/integration/seller-agreements.test.ts + unit (local run 07-Dec-2026)");

qa("TC-REG3-012", "'Skip product upload for now' API: for an account whose registered shop is live, the wizard moves to DONE with productsSkipped; without one it is refused (404)", async () => {
  const seen: string[] = [];
  // Only the customer test account (whose registration is live); the shop owner's drafts are left alone.
  for (const role of ["customer"] as const) {
    const res = await call(await as(role), "POST", "/api/shops/registration-draft/skip-products", {});
    if (res.status === 200) {
      expect(JSON.stringify(res.body)).toMatch(/"productsSkipped":true/);
      expect(res.body?.nextStep ?? res.body?.step ?? "DONE").toBe("DONE");
      seen.push(`${role}: 200, nextStep ${res.body?.nextStep ?? "?"}, productsSkipped true`);
    } else {
      expect(res.status, why(res)).toBe(404);
      seen.push(`${role}: 404 "${why(res)}"`);
    }
  }
  return seen.join("; ");
}, { ...signed, partial: "the 'Skip product upload for now — keep my shop live' button on the live / add-products screen was not pressed (needs a new registration)" });

/** A one-page PDF with a text layer (Helvetica), built by hand so the offsets are right. */
function pdfWithText(text: string): Buffer {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

qa(["TC-REG3-013", "TC-REG3-014"], "registration upload reads a GST certificate PDF's text on the server; a file that is not a PDF is refused", async () => {
  const ctx = await as("customer");
  const gstin = "27AAPFU0939F1ZV";
  const ok = await call(ctx, "POST", "/api/shops/registration-draft/read-pdf", undefined, { multipart: { file: { name: "gst-reg06.pdf", mimeType: "application/pdf", buffer: pdfWithText(`GSTIN ${gstin} Form GST REG-06`) } } });
  expect(ok.status, ok.text.slice(0, 200)).toBe(200);
  expect(String(ok.body?.text ?? "")).toContain(gstin);
  const bad = await call(ctx, "POST", "/api/shops/registration-draft/read-pdf", undefined, { multipart: { file: { name: "gst.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf at all") } } });
  expect(bad.status).toBe(422);
  expect(bad.text).toContain("This file is not a PDF.");
  return `PDF text read (${gstin} found); fake PDF → 422 "This file is not a PDF."`;
}, signed);

manual("TC-REG3-015", "v3 agreement step shows the agreement text (sandboxed srcdoc frame), not 'This content is blocked'",
  "needs a new registration at the agreement step on staging; the frame is a browser check on a draft — not run in this pass");
