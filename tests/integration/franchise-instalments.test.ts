/**
 * Franchise fee in instalments (owner, 30-Nov-2026; docs/franchise/INSTALMENTS.md), against real PostgreSQL:
 * pay in full (unchanged) or 25% advance + 3 / 6 monthly instalments, all admin settings; the advance activates the
 * zone; later instalments; payouts held until the last one; missed instalment → suspended → paid → active again;
 * not paid by the release day → zone released, the rest cancelled.
 */
import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { AGENT_AGREEMENT_VERSION } from "@/lib/dealer-tiers";
import { FRANCHISE_AGREEMENT_VERSION } from "@/lib/franchise";
import { instalmentPlans, instalmentSplit } from "@/lib/franchise-instalments";
import { db } from "@/server/db";
import {
  dealerCommissionLedger,
  dealerCommissionMonths,
  dealers,
  franchiseAllocations,
  franchiseBookingInstalments,
  franchiseBookings,
  franchiseCampaigns,
  franchiseConfigVersions,
  franchiseZones,
  paymentIntents,
} from "@/server/db/schema";
import { setCommissionSettings } from "@/server/dealers/commission";
import { closeCommissionMonth } from "@/server/dealers/monthly-payout";
import { setDealerCommissionModel } from "@/server/dealers/tiered";
import { acceptFranchiseAgreement, onFranchiseFeeCaptured, previewCart, refundBooking, reserveZones, startBookingPayment } from "@/server/franchise/booking";
import { franchiseConfig, saveFranchiseConfig } from "@/server/franchise/config";
import { owesInstalments, startInstalmentPayment, sweepInstalments } from "@/server/franchise/instalments";
import type { PaymentIntentRef } from "@/server/payments/intents";
import { setFeatureFlag } from "@/server/services/feature-flags";
import { clearRuleCache, setRule } from "@/server/services/settings";
import { RULES } from "@/server/config/rules";
import { createUser, resetDatabase } from "../helpers/fixtures";

let admin: { id: string; role: "ADMIN" };
const Z7 = "GKZ-PUN-07";
const DAY = 86_400_000;

beforeEach(async () => {
  await resetDatabase();
  await db.delete(dealerCommissionLedger);
  await db.delete(dealerCommissionMonths);
  await db.update(franchiseZones).set({ status: "AVAILABLE", statusReason: null, reservedForDealerId: null, reservedUntil: null, maxOwners: 2 });
  await db.delete(franchiseConfigVersions);
  await db.update(franchiseCampaigns).set({ closedAt: null, closedReason: null, ownersAtClose: null, areasAtClose: null });
  const a = await createUser({ role: "ADMIN" });
  admin = { id: a.id, role: "ADMIN" };
  await setCommissionSettings({ catalogueMinProducts: 1, branchEligible: false, commissionModel: "BASE_PERCENT", basePercentBp: 4000, ratingStepBp: 100, autoApproveAtMonthEnd: true, payoutDayOfMonth: 5 }, "test defaults", admin);
  await setFeatureFlag("dealer_programme_enabled", { enabled: true, districtCodes: null }, "on (test)", admin);
  for (const key of ["dealerTieredCommission", "dealerPayouts", "dealerPayoutTds"]) await db.execute(sql`delete from platform_settings where key = ${key}`);
  await setRule("dealerTieredCommission", { ...RULES.dealerTieredCommission.defaults, enabled: true }, admin);
  clearRuleCache();
  // Launch-offer fee ₹1,50,000 for every zone (the owner's 21-Nov setting), GST 18% → ₹1,77,000.
  await saveFranchiseConfig({ bookingOpen: true, allowProvisionalSale: true, promoFeePaise: 15_000_000 }, { reason: "open for the tests" }, admin);
});

async function owner() {
  const user = await createUser({ role: "DEALER" });
  const [d] = await db
    .insert(dealers)
    .values({ userId: user.id, legalName: "EMI Owner", contactName: "EMI Owner", dealerType: "PROPRIETORSHIP", status: "APPROVED", panHash: `pan-${user.id}`, bankStatus: "VERIFIED", tierAgreementVersion: AGENT_AGREEMENT_VERSION, tierAgreementAcceptedAt: new Date() })
    .returning();
  await setDealerCommissionModel(d.id, "TIERED", "model A team (test)", admin);
  const actor = { id: user.id, role: "DEALER" as const };
  await acceptFranchiseAgreement(actor, FRANCHISE_AGREEMENT_VERSION, { ipAddress: "127.0.0.1", userAgent: "vitest" });
  return { dealer: d, actor };
}

const intentRow = async (id: string) => (await db.select().from(paymentIntents).where(eq(paymentIntents.id, id)))[0];

async function captureIntent(intentId: string) {
  const row = await intentRow(intentId);
  const intent = { id: row.id, purpose: "FRANCHISE_FEE", referenceId: row.referenceId, userId: row.userId, amountPaise: Number(row.amountPaise), refundedPaise: 0, status: "CAPTURED", gateway: row.gateway, gatewayOrderId: null, gatewayPaymentId: null } as unknown as PaymentIntentRef;
  const after: (() => Promise<void>)[] = [];
  await db.transaction((tx) => onFranchiseFeeCaptured(intent, tx, (task) => after.push(task)));
  for (const task of after) await task();
}

const schedule = (bookingId: string) => db.select().from(franchiseBookingInstalments).where(eq(franchiseBookingInstalments.bookingId, bookingId)).orderBy(franchiseBookingInstalments.seq);
const bookingRow = async (id: string) => (await db.select().from(franchiseBookings).where(eq(franchiseBookings.id, id)))[0];
const allocStatus = async (bookingId: string) => (await db.select({ s: franchiseAllocations.status }).from(franchiseAllocations).where(eq(franchiseAllocations.bookingId, bookingId))).map((r) => r.s);

async function emiBooking(count: number) {
  await saveFranchiseConfig({ instalmentsEnabled: true }, { reason: "EMI on (test)" }, admin);
  const o = await owner();
  const r = await reserveZones(o.actor, { zoneIds: [Z7] });
  const started = await startBookingPayment(r.booking.id, o.actor, { instalments: count });
  await captureIntent(started.intent.id);
  return { o, booking: r.booking, advanceIntentId: started.intent.id };
}

describe("the split (pure)", () => {
  it("25% advance and equal instalments; the last takes the rounding; always the same total", () => {
    expect(instalmentSplit(17_700_000, 2500, 3)).toEqual([4_425_000, 4_425_000, 4_425_000, 4_425_000]);
    const six = instalmentSplit(17_700_000, 2500, 6);
    expect(six[0]).toBe(4_425_000);
    expect(six.slice(1, 6).every((p) => p === 2_212_500)).toBe(true);
    expect(six.reduce((a, b) => a + b, 0)).toBe(17_700_000);
    const odd = instalmentSplit(100_001, 2500, 6);
    expect(odd.reduce((a, b) => a + b, 0)).toBe(100_001);
    expect(instalmentPlans(17_700_000, { enabled: false, advanceBp: 2500, counts: [3, 6] })).toEqual([]);
    expect(instalmentPlans(17_700_000, { enabled: true, advanceBp: 2500, counts: [6, 3] }).map((p) => p.count)).toEqual([3, 6]);
  });
});

describe("settings", () => {
  it("defaults: off, 25%, 3 and 6, 30 days apart, 7 days' grace, released after 30; an admin changes them with a reason", async () => {
    const { config } = await franchiseConfig();
    expect(config).toMatchObject({ instalmentsEnabled: false, instalmentAdvanceBp: 2500, instalmentCounts: [3, 6], instalmentIntervalDays: 30, instalmentGraceDays: 7, instalmentReleaseDays: 30 });
    await saveFranchiseConfig({ instalmentsEnabled: true, instalmentAdvanceBp: 3000, instalmentCounts: [3, 6, 12] }, { reason: "owner: 30% and 12 too" }, admin);
    expect((await franchiseConfig()).config).toMatchObject({ instalmentsEnabled: true, instalmentAdvanceBp: 3000, instalmentCounts: [3, 6, 12] });
    await expect(saveFranchiseConfig({ instalmentCounts: [3, 3] }, { reason: "duplicate count" }, admin)).rejects.toThrow(/once only/);
    await expect(saveFranchiseConfig({ instalmentGraceDays: 30, instalmentReleaseDays: 10 }, { reason: "release before grace" }, admin)).rejects.toThrow(/after the grace/);
    await expect(saveFranchiseConfig({ instalmentsEnabled: false }, { reason: "operator tries" }, { id: admin.id, role: "OPERATOR" })).rejects.toThrow(/Only an admin/);
    // The launch-offer zone fee is an admin setting too.
    await saveFranchiseConfig({ promoFeePaise: 12_500_000 }, { reason: "owner: launch fee ₹1,25,000" }, admin);
    const o = await owner();
    const cart = await previewCart(o.actor, { zoneIds: [Z7] });
    expect(cart.listPaise).toBe(12_500_000);
    expect(cart.instalmentPlans.map((p) => p.count)).toEqual([3, 6, 12]);
    expect(cart.instalmentPlans[0].advancePaise).toBe(Math.round(cart.totalPaise * 0.3));
  });
});

describe("paying", () => {
  it("switched off: pay in full only (amount = total, as before); an instalment choice is refused", async () => {
    const o = await owner();
    const r = await reserveZones(o.actor, { zoneIds: [Z7] });
    expect((await previewCart(o.actor, { zoneIds: [Z7] })).instalmentPlans).toEqual([]);
    await expect(startBookingPayment(r.booking.id, o.actor, { instalments: 3 })).rejects.toThrow(/not available/);
    const started = await startBookingPayment(r.booking.id, o.actor);
    expect(Number((await intentRow(started.intent.id)).amountPaise)).toBe(17_700_000);
    await captureIntent(started.intent.id);
    expect(await allocStatus(r.booking.id)).toEqual(["ACTIVE"]);
    expect((await bookingRow(r.booking.id)).instalmentCount).toBeNull();
    expect(await schedule(r.booking.id)).toHaveLength(0);
  });

  it("a count not on offer is refused", async () => {
    await saveFranchiseConfig({ instalmentsEnabled: true }, { reason: "EMI on (test)" }, admin);
    const o = await owner();
    const r = await reserveZones(o.actor, { zoneIds: [Z7] });
    await expect(startBookingPayment(r.booking.id, o.actor, { instalments: 4 })).rejects.toThrow(/Choose 3 or 6/);
  });

  it("6 EMIs: the 25% advance activates the zone; each instalment is paid from the owner's page; fully paid after the last", async () => {
    const { o, booking, advanceIntentId } = await emiBooking(6);
    expect(Number((await intentRow(advanceIntentId)).amountPaise)).toBe(4_425_000);
    const b = await bookingRow(booking.id);
    expect(b).toMatchObject({ status: "PAID", instalmentCount: 6, fullyPaidAt: null });
    expect(await allocStatus(booking.id)).toEqual(["ACTIVE"]);
    let rows = await schedule(booking.id);
    expect(rows.map((r) => r.status)).toEqual(["PAID", "DUE", "DUE", "DUE", "DUE", "DUE", "DUE"]);
    expect(rows.reduce((t, r) => t + Number(r.amountPaise), 0)).toBe(17_700_000);
    expect(Math.round((rows[1].dueAt.getTime() - rows[0].dueAt.getTime()) / DAY)).toBe(30);
    expect(await owesInstalments(db, o.dealer.id)).toBe(true);

    for (let seq = 1; seq <= 6; seq++) {
      const started = await startInstalmentPayment(booking.id, o.actor);
      expect(Number((await intentRow(started.intent.id)).amountPaise)).toBe(Number(rows[seq].amountPaise));
      await captureIntent(started.intent.id);
      await captureIntent(started.intent.id); // a duplicate webhook changes nothing
    }
    rows = await schedule(booking.id);
    expect(rows.every((r) => r.status === "PAID")).toBe(true);
    expect((await bookingRow(booking.id)).fullyPaidAt).not.toBeNull();
    expect(await owesInstalments(db, o.dealer.id)).toBe(false);
    await expect(startInstalmentPayment(booking.id, o.actor)).rejects.toThrow(/Every instalment/);
  });

  it("someone else cannot pay (or see) another owner's instalments", async () => {
    const { booking } = await emiBooking(3);
    const other = await owner();
    await expect(startInstalmentPayment(booking.id, other.actor)).rejects.toThrow(/not found/i);
  });
});

describe("missed instalments", () => {
  it("reminder before the due date; suspended after 7 days late; paying lifts it; released after 30 days, the rest cancelled", async () => {
    const { o, booking } = await emiBooking(3);
    const [, first] = await schedule(booking.id);
    // 3 days before: a reminder, nothing else.
    expect(await sweepInstalments(new Date(first.dueAt.getTime() - 2 * DAY))).toMatchObject({ reminded: 1, suspended: 0, released: 0 });
    // 8 days late: suspended.
    expect((await sweepInstalments(new Date(first.dueAt.getTime() + 8 * DAY))).suspended).toBe(1);
    expect(await allocStatus(booking.id)).toEqual(["SUSPENDED"]);
    // Paying the overdue instalment makes the franchise active again.
    const started = await startInstalmentPayment(booking.id, o.actor);
    await captureIntent(started.intent.id);
    expect(await allocStatus(booking.id)).toEqual(["ACTIVE"]);
    // The next one is never paid: 31 days late → released, open instalments cancelled, money kept (no refund).
    const [, , second] = await schedule(booking.id);
    expect((await sweepInstalments(new Date(second.dueAt.getTime() + 31 * DAY))).released).toBe(1);
    expect(await allocStatus(booking.id)).toEqual(["TERMINATED"]);
    expect((await schedule(booking.id)).map((r) => r.status)).toEqual(["PAID", "PAID", "CANCELLED", "CANCELLED"]);
    expect((await bookingRow(booking.id)).status).toBe("PAID");
    expect(await owesInstalments(db, o.dealer.id)).toBe(false);
  });

  it("a refunded booking cancels the instalments still due", async () => {
    const { o, booking } = await emiBooking(3);
    await refundBooking(booking.id, "test refund of an EMI booking", admin);
    expect((await schedule(booking.id)).filter((r) => r.status === "DUE")).toHaveLength(0);
    expect(await owesInstalments(db, o.dealer.id)).toBe(false);
  });
});

describe("payout hold", () => {
  it("commission earned while instalments are due is carried to a later payout, not lost", async () => {
    const { o } = await emiBooking(3);
    const now = new Date();
    const lastMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 10 * DAY);
    const month = `${lastMonthEnd.getUTCFullYear()}-${String(lastMonthEnd.getUTCMonth() + 1).padStart(2, "0")}`;
    await db.insert(dealerCommissionLedger).values({ dealerId: o.dealer.id, payeeMemberId: null, milestone: "MONTHLY", entryType: "BONUS", accrualKey: `T:${randomUUID()}`, amountPaise: 300_000, basePaise: 300_000, status: "APPROVED", createdAt: lastMonthEnd });
    const result = await closeCommissionMonth(month, null, now);
    const mine = result.carried.filter((c) => c.dealerId === o.dealer.id);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((c) => /instalments still due/.test(c.reason ?? ""))).toBe(true);
    const [row] = await db.select().from(dealerCommissionLedger).where(and(eq(dealerCommissionLedger.dealerId, o.dealer.id)));
    expect(row.payoutBatchId).toBeNull();
  });
});
