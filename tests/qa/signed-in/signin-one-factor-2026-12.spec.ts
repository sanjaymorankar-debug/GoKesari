/**
 * Sign-in, PR #736 (owner, 30-Nov-2026): one factor at sign-in, the second code only periodically
 * (customers 180 days, shop owners / dealers / riders 30, staff 7) or for a big order (rule
 * checkoutOtp.minOrderPaise, default ₹10,000). Signed tier on test.gokesari.com.
 *
 * On the test site the flag dual_auth is OFF and rule testSiteAuthRelax is ON (#803): the periodic second
 * code cannot be seen there, and the staging mailbox cannot be read from this session, so those cases are
 * manual() here and proven by the local integration suite (docs/testing/qa-runs/…-local-integration-…).
 */
import { as } from "../lib/actors";
import { emptyCart, shopOf } from "../lib/flows";
import { call, expectStatus, RUN, why } from "../lib/http";
import { blocked, expect, manual, qa } from "../lib/record";

const signed = { tier: "signed" as const, timeout: 240_000 };

async function rule(key: string) {
  const res = await call(await as("admin"), "GET", "/api/admin/settings");
  expectStatus(res, 200, "settings");
  return ((res.body?.rules ?? []) as { key: string; value: Record<string, unknown> }[]).find((r) => r.key === key)?.value ?? null;
}

qa("TC-LGN-003", "rule dualAuth carries the periods: staff every 7 days, shop owners / dealers / riders 30, customers 180", async () => {
  const v = await rule("dualAuth");
  expect(v, "rule dualAuth").toBeTruthy();
  expect(v!.staffEveryDays).toBe(7);
  expect(v!.trustDays).toBe(30);
  expect(v!.customerTrustDays).toBe(180);
  return `staffEveryDays ${v!.staffEveryDays}, trustDays ${v!.trustDays}, customerTrustDays ${v!.customerTrustDays}`;
}, signed);

qa("TC-LGN-004", "big-order code: a cart of ₹10,000 or more asks for the checkout code; smaller carts do not", async () => {
  const v = await rule("checkoutOtp");
  if (!v?.enabled) blocked("rule checkoutOtp is off on this site");
  const min = Number(v.minOrderPaise ?? 1_000_000);
  expect(min, "minOrderPaise").toBe(1_000_000);
  // checkout-step-up.ts: the step-up is in force only when SMS codes are available (rule otp.smsEnabled);
  // otherwise nothing is asked by design, so no order is placed to prove it.
  if ((await rule("otp"))?.smsEnabled !== true) blocked("rule checkoutOtp is on (₹10,000) but otp.smsEnabled is off on this site: the step-up is not in force by design");
  const shop = await shopOf("A");
  const owner = await as("shop");
  const res = await call(owner, "GET", `/api/shops/${shop.id}/products?onlineOnly=true`);
  expectStatus(res, 200, "listings");
  type Row = { id: string; onlinePricePaise: number | null; onlineSaleEnabled: boolean; isActive?: boolean; trackInventory: boolean; onlineStock: number; maximumOrderQuantity: number | null };
  const rows = (res.body as Row[]).filter((r) => r.onlineSaleEnabled && r.isActive !== false && (r.onlinePricePaise ?? 0) > 0 && r.maximumOrderQuantity == null);
  const wallet = Number((await call(await as("customer"), "GET", "/api/wallet")).body?.wallet?.balancePaise ?? 0);
  // Lines (at most 99 of one listing) adding up to the threshold while staying within the wallet.
  const lines: { id: string; qty: number }[] = [];
  let total = 0;
  for (const r of rows.sort((x, y) => Number(y.onlinePricePaise) - Number(x.onlinePricePaise))) {
    if (total >= min) break;
    const price = Number(r.onlinePricePaise);
    const room = r.trackInventory ? r.onlineStock - 2 : 99;
    const qty = Math.min(99, room, Math.ceil((min - total) / price));
    if (qty <= 0 || total + qty * price > wallet) continue;
    lines.push({ id: r.id, qty });
    total += qty * price;
  }
  if (total < min) blocked(`shop A's listings cannot make a ₹${min / 100}+ cart within the wallet (₹${wallet / 100})`);
  const customer = await as("customer");
  let orderId = "";
  try {
    await emptyCart("customer");
    for (const l of lines) expectStatus(await call(customer, "POST", "/api/cart", { shopProductId: l.id, quantity: l.qty }), [200, 201], "big cart line");
    const big = await call(customer, "POST", "/api/checkout", { requestId: `qa-${RUN}-bigotp`, paymentMethod: "WALLET", acknowledgeClosedShopIds: [shop.id] }, { rawCheckout: true });
    if (big.status === 201) orderId = big.body.orders?.[0]?.id ?? "";
    const stepUp = big.body?.error?.details?.stepUp;
    expect(big.status, `₹${total / 100} wallet checkout: ${why(big)}`).toBe(403);
    expect(stepUp).toBe("CHECKOUT_OTP");
    return `₹${total / 100} cart (${lines.length} line(s)) → 403 stepUp CHECKOUT_OTP (no order); small carts placed without a code in TC-PICK-008`;
  } finally {
    if (orderId) await call(customer, "PATCH", `/api/orders/${orderId}/status`, { status: "CANCELLED", note: `QA ${RUN} big-order clean-up` });
    await emptyCart("customer");
  }
}, signed);

manual("TC-LGN-005", "periodic second code: customer asked again only after 180 days without both codes on any device; shop owner 30; staff 7",
  "flag dual_auth is OFF on test.gokesari.com and the staging mailbox cannot be read from this session; proven by tests/integration/dual-auth.test.ts + login-auth-2026-11.test.ts (local run 07-Dec-2026)");
manual("TC-LGN-006", "after an e-mailed code, 'No email after a minute? Use your mobile number instead' appears and moves to the mobile box",
  "needs a code request to a readable mailbox (sign-in code limits: 5 per account per hour); not requested in this run");
manual("TC-LGN-007", "registration agreements, first signature of a shop pending approval: accepted with name and ticks, no SMS code (REGISTRATION_ACCEPT)",
  "needs a new shop registration on staging (real GSTIN/PAN check); proven by tests/integration/seller-agreements.test.ts (local run 07-Dec-2026)");
