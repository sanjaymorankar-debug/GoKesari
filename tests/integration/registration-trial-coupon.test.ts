/**
 * Free-trial registration coupons (0242; owner, 30-Nov-2026; docs/trial-coupon-2026-11).
 *
 *   - admin creates a TRIAL coupon with any number of free days (30 / 50 / 60 / 90…), audited
 *   - quote: ₹0 now, the trial days, the standard fee after
 *   - v2 registration: the fee step is settled at ₹0, the shop goes live on the usual rules and its registration is
 *     valid until go-live + N days (a TRIAL period, fee 0)
 *   - limits: total uses (a settled draft counts), uses per owner, expiry, and one free trial per owner and per PAN
 *   - after the trial: renewal due at the standard fee as it is then; unpaid after the grace days → suspended;
 *     paid → live again, and the paid period follows the trial
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/email/transport", () => ({
  emailMode: () => "smtp",
  sendEmail: async () => {},
  EmailUnavailableError: class extends Error {},
}));

import { gstinCheckChar } from "@/lib/kyc/doc-formats";
import { DEFAULT_TURNOVER_SLABS } from "@/lib/registration-fee";
import { resetRateLimits } from "@/server/api/rate-limit";
import { db } from "@/server/db";
import { auditLogs, shopMembershipPeriods, shopRegistrationDrafts, shops, shopSuspensions, users } from "@/server/db/schema";
import { setKycAdapterForTests } from "@/server/kyc";
import { createMockAdapter } from "@/server/kyc/adapters/mock";
import { acceptV2Agreement, prepareV2Agreement, saveLicenceEntry, startDraftFeeCheckout, startV2Draft } from "@/server/onboarding-v2/shop-flow";
import { v2FeeQuote } from "@/server/onboarding-v2/shop-view";
import { AUDIT_ACTIONS } from "@/server/services/audit";
import { setFeatureFlag } from "@/server/services/feature-flags";
import { quoteRegistrationFee, saveRegistrationFeeCoupon } from "@/server/services/registration-fee-coupons";
import { firstPaidPeriodAfterTrial, runTrialEnforcement } from "@/server/services/registration-trial";
import { clearRuleCache, getRule, setRule } from "@/server/services/settings";
import { membershipStatus, renewalFeeQuote } from "@/server/services/shop-membership";
import { recordPayment } from "@/server/services/shop-payments";
import { amountDue } from "@/server/services/shop-registration-subscription";
import { submitDraftGstin } from "@/server/services/shop-registration-draft";
import { answerDraftReferral, getWizardDraft, saveDraftAddress, saveDraftLocation, saveDraftOwner, saveDraftShopType } from "@/server/services/shop-registration-wizard";
import { createUser, resetDatabase } from "../helpers/fixtures";

const DAY = 86_400_000;
const gstinFor = (pan: string, state = "27") => {
  const first14 = `${state}${pan}1Z`;
  return first14 + gstinCheckChar(first14);
};

type Owner = { id: string; role: "CUSTOMER"; email: string };
let admin: { id: string; role: "ADMIN" };

async function verifiedCustomer(): Promise<Owner> {
  const u = await createUser({ role: "CUSTOMER" });
  await db.update(users).set({ emailVerified: new Date(), phoneVerifiedAt: new Date() }).where(eq(users.id, u.id));
  return { id: u.id, role: "CUSTOMER", email: u.email };
}

/**
 * A PAN of the company kind (4th letter C), different each call. Its four digits stay in 1000–4999: the mock
 * KYC vendor reads 5555 / 7777 / 8888 / 9999 (and 0000) as test scenarios (unsupported, name mismatch,
 * inactive, timeout), so a random hit on one failed the GSTIN step now and then (staging CI, 18-Dec-2026).
 */
function companyPan(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const pick = () => letters[Math.floor(Math.random() * letters.length)];
  return `${pick()}${pick()}${pick()}C${pick()}${String(1000 + Math.floor(Math.random() * 4000))}${pick()}`;
}

async function walkToFee(who: Owner, pan = companyPan(), state = "27") {
  await startV2Draft(who);
  await answerDraftReferral({ actor: who, referralCode: null });
  await submitDraftGstin({ gstin: gstinFor(pan, state), consentGiven: true, actor: who });
  return saveDraftOwner({ actor: who, ownerName: "Trial Seller" });
}

/** From the fee step (already settled) to a live shop. */
async function goLive(who: Owner) {
  await saveDraftShopType({ actor: who, shopType: "GENERAL_TRADING" });
  await saveLicenceEntry(who, { licenceKey: "SHOP_ACT", option: "LATER", promise: true });
  await saveDraftAddress({
    actor: who,
    address: { addressLine1: "Shop No 4, Main Market", addressLine2: null, area: "Shivajinagar", city: "Pune", state: "Maharashtra", pincode: "411001", landmark: null },
  });
  await saveDraftLocation({ actor: who, latitude: 18.5308, longitude: 73.8475 });
  await prepareV2Agreement(who);
  const v = await acceptV2Agreement(who, { acceptSellerTerms: true, acceptUndertaking: true });
  expect(v.shop?.status).toBe("APPROVED");
  const [shop] = await db.select().from(shops).where(eq(shops.id, v.shop!.id));
  return shop;
}

async function trialCoupon(days: number, extra: Partial<Parameters<typeof saveRegistrationFeeCoupon>[0]> = {}) {
  return saveRegistrationFeeCoupon({ code: `TRIAL${days}${randomUUID().slice(0, 4).toUpperCase()}`, description: `${days} days free`, discountType: "TRIAL", trialDays: days, ...extra }, admin);
}

beforeEach(async () => {
  resetRateLimits();
  clearRuleCache();
  await resetDatabase();
  setKycAdapterForTests(createMockAdapter());
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in tests"); }));
  const a = await createUser({ role: "ADMIN" });
  admin = { id: a.id, role: "ADMIN" };
  await setFeatureFlag("onboarding_v2", { enabled: true, districtCodes: null }, "trial coupon test", admin);
  await setRule("onboardingV2", { shopRegistrationOrder: "v2" }, admin);
});
afterEach(() => {
  setKycAdapterForTests(null);
  vi.unstubAllGlobals();
});

describe("admin: a free-trial coupon", () => {
  it("takes any number of free days (30, 50, 60, 90…) and is audited; no days, or more than 366, is refused", async () => {
    for (const d of [30, 50, 60, 90]) expect((await trialCoupon(d)).trialDays).toBe(d);
    await expect(saveRegistrationFeeCoupon({ code: "NODAYS", discountType: "TRIAL" }, admin)).rejects.toThrow(/days/);
    await expect(saveRegistrationFeeCoupon({ code: "TOOLONG", discountType: "TRIAL", trialDays: 400 }, admin)).rejects.toThrow(/days/);
    const c = await trialCoupon(45);
    expect(c).toMatchObject({ discountType: "TRIAL", flatPaise: null, percent: null });
    const [audit] = await db.select().from(auditLogs).where(and(eq(auditLogs.action, AUDIT_ACTIONS.REGISTRATION_FEE_COUPON_SAVED), eq(auditLogs.entityId, c.id)));
    expect(audit).toBeTruthy();
    // A code is unique: the same code again is refused.
    await expect(saveRegistrationFeeCoupon({ code: c.code, discountType: "TRIAL", trialDays: 10 }, admin)).rejects.toThrow(/already exists/);
  });
});

describe("owner: a free trial instead of the fee", () => {
  it("quotes ₹0 now with the trial days; the shop goes live and is valid until go-live + N days", async () => {
    const coupon = await trialCoupon(30);
    const owner = await verifiedCustomer();
    await walkToFee(owner);
    const quote = await v2FeeQuote({ ownerId: owner.id, slab: 1, couponCode: coupon.code.toLowerCase() });
    expect(quote).toMatchObject({ basePaise: 99_900, discountPaise: 99_900, gstPaise: 0, totalPaise: 0, trialDays: 30, couponCode: coupon.code });

    const started = await startDraftFeeCheckout(owner, { slab: 1, couponCode: coupon.code, shopName: "Trial Mart" });
    expect(started).toMatchObject({ intentId: null, amountPaise: 0, redirectUrl: null });
    const v = (await getWizardDraft(owner))!;
    expect(v.v2?.fee).toMatchObject({ paid: true, trial: { days: 30, thenBasePaise: 99_900 } });
    expect(v.nextStep).toBe("TYPE");
    const [applied] = await db.select().from(auditLogs).where(eq(auditLogs.action, AUDIT_ACTIONS.REGISTRATION_TRIAL_COUPON_APPLIED));
    expect(applied.newValue).toMatchObject({ trialDays: 30, couponCode: coupon.code });

    const shop = await goLive(owner);
    expect(shop).toMatchObject({ registrationFeePaise: 0, feePaymentStatus: "PAID", registrationTrialDays: 30, registrationFeeCouponId: coupon.id });
    expect(shop.membershipValidUntil!.getTime() - shop.approvedAt!.getTime()).toBe(30 * DAY);
    const periods = await db.select().from(shopMembershipPeriods).where(eq(shopMembershipPeriods.shopId, shop.id));
    expect(periods).toHaveLength(1);
    expect(periods[0]).toMatchObject({ kind: "TRIAL", feePaise: 0 });
    expect(["ACTIVE", "EXPIRING_SOON"]).toContain(shop.registrationStatus);
    const [started2] = await db.select().from(auditLogs).where(and(eq(auditLogs.action, AUDIT_ACTIONS.SHOP_REGISTRATION_TRIAL_STARTED), eq(auditLogs.entityId, shop.id)));
    expect(started2.newValue).toMatchObject({ trialDays: 30 });
  });
});

describe("limits", () => {
  it("total uses count a settled registration before its shop exists", async () => {
    const coupon = await trialCoupon(30, { usageLimit: 1 });
    const first = await verifiedCustomer();
    await walkToFee(first);
    await startDraftFeeCheckout(first, { slab: 1, couponCode: coupon.code, shopName: "First Mart" });
    const second = await verifiedCustomer();
    await walkToFee(second);
    await expect(startDraftFeeCheckout(second, { slab: 1, couponCode: coupon.code, shopName: "Second Mart" })).rejects.toThrow(/fully used/);
    await expect(quoteRegistrationFee({ ownerId: second.id, couponCode: coupon.code })).rejects.toThrow(/fully used/);
  });

  it("an expired or switched-off coupon is refused", async () => {
    const expired = await trialCoupon(30, { startsAt: new Date(Date.now() - 10 * DAY), expiresAt: new Date(Date.now() - DAY) });
    const off = await trialCoupon(30, { active: false });
    const owner = await verifiedCustomer();
    await walkToFee(owner);
    await expect(v2FeeQuote({ ownerId: owner.id, slab: 1, couponCode: expired.code })).rejects.toThrow(/expired/);
    await expect(v2FeeQuote({ ownerId: owner.id, slab: 1, couponCode: off.code })).rejects.toThrow(/isn't valid/);
  });

  it("one free trial per owner and per business (PAN), whatever the code", async () => {
    const a = await trialCoupon(30);
    const b = await trialCoupon(60);
    const pan = companyPan();
    const owner = await verifiedCustomer();
    await walkToFee(owner, pan);
    await startDraftFeeCheckout(owner, { slab: 1, couponCode: a.code, shopName: "Trial Mart" });
    await goLive(owner);

    // The same owner, a second shop, another trial code: refused.
    await walkToFee(owner, companyPan());
    await expect(v2FeeQuote({ ownerId: owner.id, slab: 1, couponCode: b.code })).rejects.toThrow(/already been used/);

    // Another account for the same business: the same GSTIN is refused outright; the same PAN in another state
    // (another GSTIN) may register, but gets no second free trial.
    const other = await verifiedCustomer();
    await expect(walkToFee(other, pan)).rejects.toThrow(/already registered/);
    await walkToFee(other, pan, "29");
    const [draft] = await db.select({ panHash: shopRegistrationDrafts.panHash }).from(shopRegistrationDrafts).where(eq(shopRegistrationDrafts.ownerId, other.id)).orderBy(desc(shopRegistrationDrafts.createdAt)).limit(1);
    expect(draft?.panHash).toBeTruthy();
    await expect(v2FeeQuote({ ownerId: other.id, slab: 1, couponCode: b.code })).rejects.toThrow(/already been used/);
    // A business that never had a trial still can.
    const fresh = await verifiedCustomer();
    await walkToFee(fresh);
    expect((await v2FeeQuote({ ownerId: fresh.id, slab: 1, couponCode: b.code })).trialDays).toBe(60);
  });
});

describe("after the trial", () => {
  async function trialShop(days = 30) {
    const coupon = await trialCoupon(days);
    const owner = await verifiedCustomer();
    await walkToFee(owner);
    await startDraftFeeCheckout(owner, { slab: 1, couponCode: coupon.code, shopName: "Trial Mart" });
    return { owner, shop: await goLive(owner) };
  }

  it("is due for renewal at the standard fee as it is then (not the ₹0 it registered with)", async () => {
    const { shop } = await trialShop(30);
    const rule = await getRule("shopMembership");
    const afterTrial = new Date(shop.membershipValidUntil!.getTime() + DAY);
    expect(membershipStatus(shop, { ...rule, enabled: true }, afterTrial).state).toBe(rule.graceDays > 1 ? "GRACE" : "LAPSED");
    // Admin raises the first band's fee meanwhile: the renewal follows it.
    await setRule("registrationFeeByTurnover", { enabled: true, slabs: [{ ...DEFAULT_TURNOVER_SLABS[0], feePaise: 1_49_900 }, ...DEFAULT_TURNOVER_SLABS.slice(1)] }, admin);
    clearRuleCache();
    const quote = await renewalFeeQuote(shop, afterTrial);
    expect(quote).toMatchObject({ basePaise: 1_49_900, source: "STANDARD_FEE" });
    expect(quote.totalPaise).toBeGreaterThan(1_49_900);
    const due = await amountDue(shop, afterTrial);
    expect(due).toMatchObject({ kind: "RENEWAL", amountPaise: quote.totalPaise });
  });

  it("unpaid after the grace days → suspended; paying the fee puts it live again for a year after the trial", async () => {
    const { shop } = await trialShop(30);
    const { graceDays } = await getRule("shopMembership");
    const trialEnd = shop.membershipValidUntil!;
    // Still in the trial / grace: nothing happens.
    expect((await runTrialEnforcement(new Date(trialEnd.getTime() - DAY))).suspended).toBe(0);
    expect((await runTrialEnforcement(new Date(trialEnd.getTime() + graceDays * DAY + 60_000))).suspended).toBe(1);
    let [row] = await db.select().from(shops).where(eq(shops.id, shop.id));
    expect(row.status).toBe("SUSPENDED");
    const [suspension] = await db.select().from(shopSuspensions).where(eq(shopSuspensions.shopId, shop.id));
    expect(suspension).toMatchObject({ source: "TRIAL_UNPAID", status: "ACTIVE" });

    const quote = await renewalFeeQuote(row);
    const paid = await recordPayment({ shopId: shop.id, paymentType: "RENEWAL", amountPaise: quote.totalPaise, method: "CASH", transactionId: `TRIAL-${randomUUID().slice(0, 8)}`, membership: { quote, paymentIntentId: null } }, admin);
    expect(paid.membership?.periodEnd).toBeTruthy();
    [row] = await db.select().from(shops).where(eq(shops.id, shop.id));
    expect(row.status).toBe("APPROVED");
    // The paid year starts where the trial ends (the trial is still running in real time here).
    const first = await firstPaidPeriodAfterTrial(shop.id);
    expect(first).toMatchObject({ kind: "RENEWAL", feePaise: quote.totalPaise, shopPaymentId: paid.payment.id });
    expect(first!.periodStart.getTime()).toBe(trialEnd.getTime());
    const [lifted] = await db.select().from(shopSuspensions).where(eq(shopSuspensions.id, suspension.id));
    expect(lifted.status).toBe("LIFTED");
    // Paid once: the trial rule no longer suspends it.
    expect((await runTrialEnforcement(new Date(trialEnd.getTime() + graceDays * DAY + 60_000))).suspended).toBe(0);
  });
});
