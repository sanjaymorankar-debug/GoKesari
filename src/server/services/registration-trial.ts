/**
 * Free-trial registration coupons (0242; owner, 30-Nov-2026; docs/trial-coupon-2026-11).
 *
 * A registration-fee coupon of type TRIAL takes the whole fee off at registration (₹0 now; the fee step counts as
 * done, the shop goes live on the usual rules). Its days are snapshotted on the shop (shops.registration_trial_days).
 * At the shop's first go-live (approveShopTransaction) the registration runs from that moment for those days: a
 * TRIAL membership period, fee 0, and shops.membership_valid_until = go-live + days.
 *
 * After the trial the existing subscription machinery takes over unchanged: the shop is due for renewal, gets the
 * renewal reminders, pays the standard yearly fee online (a RENEWAL: the TRIAL period counts as the first period),
 * and goes through the grace days and auto-offline when it does not pay.
 *
 * Commission: nothing is earned on a ₹0 trial. Renewal commission is off by default (rule
 * shopRegistrationSubscription.payCommissionOnRenewals), so the first fee actually paid after a trial is treated as
 * the shop's registration fee for every registration-fee commission (dealer milestones / TIERED activation / scheme,
 * super franchisee) — and never also as a renewal commission.
 */
import { and, asc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";

import { db, type DbClient } from "@/server/db";
import { shopMembershipPeriods, shopSuspensions, shops, type Shop, type ShopMembershipPeriod, type UserRole } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";

const DAY_MS = 86_400_000;

/** Pure: the end of a trial of `days` that starts at go-live. */
export function trialEnd(goLiveAt: Date, days: number): Date {
  return new Date(goLiveAt.getTime() + Math.max(0, Math.floor(days)) * DAY_MS);
}

/**
 * Inside approveShopTransaction (shop row locked), on a shop's first approval: a shop registered with a free-trial
 * coupon starts its trial. No-op for a shop approved before, one without trial days, or one that already has a
 * membership period (a fee paid meanwhile keeps the period it bought).
 */
export async function startRegistrationTrialAtGoLive(
  tx: DbClient,
  shop: Pick<Shop, "id" | "approvedAt" | "registrationTrialDays">,
  goLiveAt: Date,
): Promise<{ periodId: string; validUntil: Date } | null> {
  if (shop.approvedAt !== null) return null;
  const days = shop.registrationTrialDays ?? 0;
  if (days <= 0) return null;
  const periods = await tx
    .select({ id: shopMembershipPeriods.id })
    .from(shopMembershipPeriods)
    .where(and(eq(shopMembershipPeriods.shopId, shop.id), isNull(shopMembershipPeriods.voidedAt)));
  if (periods.length > 0) return null;
  const [row] = await tx.select({ until: shops.membershipValidUntil }).from(shops).where(eq(shops.id, shop.id));
  const previous = row?.until ?? null;
  const validUntil = trialEnd(goLiveAt, days);
  const [period] = await tx
    .insert(shopMembershipPeriods)
    .values({ shopId: shop.id, kind: "TRIAL", periodStart: goLiveAt, periodEnd: validUntil, previousValidUntil: previous, feePaise: 0 })
    .returning({ id: shopMembershipPeriods.id });
  await tx.update(shops).set({ membershipValidUntil: validUntil, registrationStartDate: goLiveAt }).where(eq(shops.id, shop.id));
  await recordAudit(
    {
      action: AUDIT_ACTIONS.SHOP_REGISTRATION_TRIAL_STARTED,
      entityType: "shop",
      entityId: shop.id,
      previousValue: { validUntil: previous?.toISOString() ?? null },
      newValue: { periodId: period.id, trialDays: days, periodStart: goLiveAt.toISOString(), validUntil: validUntil.toISOString() },
    },
    tx,
  );
  const { refreshRegistrationStatus } = await import("./shop-membership");
  await refreshRegistrationStatus(shop.id, new Date(), tx);
  return { periodId: period.id, validUntil };
}

/** The first fee actually paid after a shop's free trial (a RENEWAL period with a fee), or null while none is. */
export async function firstPaidPeriodAfterTrial(shopId: string, client: DbClient = db): Promise<ShopMembershipPeriod | null> {
  const rows = await client
    .select()
    .from(shopMembershipPeriods)
    .where(and(eq(shopMembershipPeriods.shopId, shopId), isNull(shopMembershipPeriods.voidedAt)))
    .orderBy(asc(shopMembershipPeriods.periodStart), asc(shopMembershipPeriods.createdAt));
  return rows.find((p) => p.kind === "RENEWAL" && p.feePaise > 0) ?? null;
}

type FeeColumns = Pick<
  Shop,
  "registrationFeePaise" | "registrationFeeBasePaise" | "registrationFeeDiscountPaise" | "registrationFeeGstPaise" | "registrationFeeGstRateBp"
>;

/** Pure: the shop's fee columns as the first paid period after the trial makes them, for the commission calculators. */
export function feeColumnsFromPeriod(period: Pick<ShopMembershipPeriod, "feePaise" | "basePaise" | "gstPaise" | "gstRateBp">): FeeColumns {
  const gst = period.gstPaise ?? 0;
  return {
    registrationFeePaise: period.feePaise,
    registrationFeeBasePaise: period.basePaise ?? Math.max(0, period.feePaise - gst),
    registrationFeeDiscountPaise: 0,
    registrationFeeGstPaise: gst,
    registrationFeeGstRateBp: period.gstRateBp ?? null,
  };
}

/**
 * The shop as the registration-fee commission sees it. A shop registered on a free trial earns nothing until its
 * first fee is paid (`unpaidTrial`); then that fee stands in for the registration fee. Any other shop: unchanged.
 */
export async function shopForFeeCommission<S extends FeeColumns & Pick<Shop, "id" | "registrationTrialDays">>(
  shop: S,
  client: DbClient = db,
): Promise<{ shop: S; unpaidTrial: boolean }> {
  if (!shop.registrationTrialDays) return { shop, unpaidTrial: false };
  const paid = await firstPaidPeriodAfterTrial(shop.id, client);
  if (!paid) return { shop, unpaidTrial: true };
  return { shop: { ...shop, ...feeColumnsFromPeriod(paid) }, unpaidTrial: false };
}

/**
 * True when this RENEWAL payment opened the first paid period after a free trial: it earns the registration-fee
 * commission (shopForFeeCommission), so it never also earns a renewal commission.
 */
export async function isFirstPaidFeeAfterTrial(shopId: string, shopPaymentId: string, client: DbClient = db): Promise<boolean> {
  const [shop] = await client.select({ days: shops.registrationTrialDays }).from(shops).where(eq(shops.id, shopId));
  if (!shop?.days) return false;
  const first = await firstPaidPeriodAfterTrial(shopId, client);
  return first?.shopPaymentId === shopPaymentId;
}

/**
 * After a RENEWAL payment is committed (recordPayment, or the online renewal's capture): a shop suspended because its
 * trial ended unpaid is reinstated, and the first fee paid after a free trial earns the registration-fee commission; any other renewal earns the renewal commission while rule
 * shopRegistrationSubscription.payCommissionOnRenewals is on (as before). Never throws.
 */
export async function afterRenewalPaid(shopId: string, shopPaymentId: string, actor: { id: string; role: UserRole } | null): Promise<void> {
  // A shop suspended because its trial ended unpaid is live again once the fee is paid.
  await reinstateTrialShopIfPaid(shopId).catch((error) => console.error("[registration-trial] reinstatement failed", shopId, error));
  try {
    if (await isFirstPaidFeeAfterTrial(shopId, shopPaymentId)) {
      const { checkCommissionMilestonesSafely } = await import("@/server/dealers/commission");
      await checkCommissionMilestonesSafely(shopId, actor);
      return;
    }
    const { getRule } = await import("./settings");
    if ((await getRule("shopRegistrationSubscription")).payCommissionOnRenewals) {
      const { accrueRenewalCommissionSafely } = await import("@/server/dealers/tiered");
      await accrueRenewalCommissionSafely(shopPaymentId, actor);
    }
  } catch (error) {
    console.error("[registration-trial] commission after renewal failed", shopId, shopPaymentId, error instanceof Error ? error.message : error);
  }
}

/* ============================================ unpaid trial → suspended (owner, 30-Nov-2026) */

/**
 * Pure: a shop on an unpaid free trial is suspended once its trial and grace days are over. The owner's rule: paying
 * after the trial is mandatory — this applies even while rule shopMembership (the general lapse) is off.
 */
export function trialLapsed(
  shop: Pick<Shop, "membershipValidUntil" | "registrationGraceDays" | "registrationGraceUntil" | "membershipExempt">,
  graceDays: number,
  now: Date,
): boolean {
  if (shop.membershipExempt || !shop.membershipValidUntil) return false;
  const byDays = shop.membershipValidUntil.getTime() + Math.max(0, shop.registrationGraceDays ?? graceDays) * DAY_MS;
  const extra = shop.registrationGraceUntil?.getTime() ?? 0;
  return now.getTime() >= Math.max(byDays, extra);
}

/**
 * The registration job (every 15 minutes): live shops whose free trial ended and whose standard fee is still unpaid
 * after the grace days are suspended (source TRIAL_UNPAID). Paying the fee online — still open to a suspended shop —
 * puts the shop live again at once (afterRenewalPaid); the job also re-checks suspended ones as a safety net.
 */
export async function runTrialEnforcement(now: Date = new Date()): Promise<{ suspended: number; reinstated: number; failed: number }> {
  const { getRule } = await import("./settings");
  const { graceDays } = await getRule("shopMembership");
  const out = { suspended: 0, reinstated: 0, failed: 0 };
  const live = await db
    .select()
    .from(shops)
    .where(and(isNull(shops.deletedAt), eq(shops.status, "APPROVED"), isNotNull(shops.registrationTrialDays), lte(shops.membershipValidUntil, now)));
  for (const shop of live) {
    try {
      if (!trialLapsed(shop, graceDays, now)) continue;
      if (await firstPaidPeriodAfterTrial(shop.id)) continue; // paid once: the general renewal rules apply from then on
      const { suspendShopWithPolicy } = await import("./shop-suspension");
      const until = shop.membershipValidUntil!.toISOString().slice(0, 10);
      const result = await suspendShopWithPolicy(
        shop.id,
        {
          reason: `Free trial ended on ${until} and the yearly registration fee was not paid.`,
          expectedAction: "Pay the yearly registration fee online (My shop → Registration). Your shop is live again as soon as it is paid.",
          mandatoryNotice: true,
          source: "TRIAL_UNPAID",
        },
        null,
      );
      if (result) out.suspended += 1;
    } catch (error) {
      out.failed += 1;
      console.error("[registration-trial] suspension failed", shop.id, error);
    }
  }
  const held = await db
    .select({ id: shops.id })
    .from(shops)
    .innerJoin(shopSuspensions, and(eq(shopSuspensions.shopId, shops.id), eq(shopSuspensions.status, "ACTIVE"), eq(shopSuspensions.source, "TRIAL_UNPAID")))
    .where(and(eq(shops.status, "SUSPENDED"), isNull(shops.deletedAt), gt(shops.membershipValidUntil, now)));
  for (const { id } of held) {
    if (await reinstateTrialShopIfPaid(id, now).catch(() => false)) out.reinstated += 1;
  }
  return out;
}

/** Reinstates a shop suspended for an unpaid trial once its registration is valid again. True when reinstated. */
export async function reinstateTrialShopIfPaid(shopId: string, now: Date = new Date()): Promise<boolean> {
  const [shop] = await db.select({ status: shops.status, until: shops.membershipValidUntil }).from(shops).where(eq(shops.id, shopId));
  if (!shop || shop.status !== "SUSPENDED" || !shop.until || shop.until <= now) return false;
  const { reactivateShopAfterTrialFee } = await import("./shop-suspension");
  return (await reactivateShopAfterTrialFee(shopId, "Registration fee paid after the free trial.")) !== null;
}
