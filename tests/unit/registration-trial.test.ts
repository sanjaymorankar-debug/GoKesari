/**
 * Free-trial registration coupons (0242; owner, 30-Nov-2026): the pure parts.
 */
import { describe, expect, it } from "vitest";

import { registrationCouponDiscount, registrationFeeBreakdown } from "@/lib/registration-fee";
import { feeColumnsFromPeriod, trialEnd, trialLapsed } from "@/server/services/registration-trial";
import { periodsToRollBack } from "@/server/services/shop-membership";

const DAY = 86_400_000;

describe("trial coupon quote", () => {
  it("takes the whole fee off now, so the owner pays ₹0 and no GST", () => {
    const off = registrationCouponDiscount({ discountType: "TRIAL", flatPaise: null, percent: null, maxDiscountPaise: null }, 99_900);
    expect(off).toBe(99_900);
    expect(registrationFeeBreakdown(99_900, off, 1_800)).toMatchObject({ basePaise: 99_900, discountPaise: 99_900, gstPaise: 0, totalPaise: 0 });
  });
});

describe("trial period", () => {
  it("ends N days after go-live", () => {
    const goLive = new Date("2026-12-01T05:30:00Z");
    expect(trialEnd(goLive, 30).getTime() - goLive.getTime()).toBe(30 * DAY);
    expect(trialEnd(goLive, 60).toISOString()).toBe("2027-01-30T05:30:00.000Z");
  });

  it("lapses only after the trial and the grace days (the shop's own grace, or a later grace date)", () => {
    const until = new Date("2027-01-01T00:00:00Z");
    const shop = { membershipValidUntil: until, registrationGraceDays: null, registrationGraceUntil: null, membershipExempt: false };
    expect(trialLapsed(shop, 7, new Date(until.getTime() + 6 * DAY))).toBe(false);
    expect(trialLapsed(shop, 7, new Date(until.getTime() + 7 * DAY))).toBe(true);
    expect(trialLapsed({ ...shop, registrationGraceDays: 15 }, 7, new Date(until.getTime() + 10 * DAY))).toBe(false);
    expect(trialLapsed({ ...shop, registrationGraceUntil: new Date(until.getTime() + 20 * DAY) }, 7, new Date(until.getTime() + 10 * DAY))).toBe(false);
    expect(trialLapsed({ ...shop, membershipExempt: true }, 7, new Date(until.getTime() + 100 * DAY))).toBe(false);
  });

  it("is never taken back by a refund (fee 0), like a LEGACY period", () => {
    const periods = [
      { id: "renewal", kind: "RENEWAL", feePaise: 1_17_882 },
      { id: "trial", kind: "TRIAL", feePaise: 0 },
    ];
    expect(periodsToRollBack(periods, -1_17_882).map((p) => p.id)).toEqual(["renewal"]);
    expect(periodsToRollBack(periods, -2_00_000).map((p) => p.id)).toEqual(["renewal"]);
  });
});

describe("commission after a trial", () => {
  it("reads the first paid fee as the registration fee (before GST)", () => {
    expect(feeColumnsFromPeriod({ feePaise: 1_17_882, basePaise: 99_900, gstPaise: 17_982, gstRateBp: 1_800 })).toEqual({
      registrationFeePaise: 1_17_882,
      registrationFeeBasePaise: 99_900,
      registrationFeeDiscountPaise: 0,
      registrationFeeGstPaise: 17_982,
      registrationFeeGstRateBp: 1_800,
    });
    // No breakdown kept: the fee less its GST.
    expect(feeColumnsFromPeriod({ feePaise: 1_000, basePaise: null, gstPaise: null, gstRateBp: null }).registrationFeeBasePaise).toBe(1_000);
  });
});
