import { describe, expect, it } from "vitest";

import {
  amountsToCharge,
  cancellationBeforePacking,
  commissionOn,
  customerCharges,
  fallbackToGokesari,
  fulfilmentChoices,
  lockQuote,
  orderLedger,
  shopShare,
  customerDeliveryFee,
  describeFeeRates,
  feeSlab,
} from "@/lib/delivery-fee-calc";

const ITEMS = 50_000; // ₹500
const GROUPS = { daily: 4_000, food: 2_500, speciality: 3_000 };

describe("customer charges", () => {
  it.each(Object.entries(GROUPS))("group %s fee is charged on delivery, plus the ₹5 platform fee", (_n, fee) => {
    const c = customerCharges({ itemsPaise: ITEMS, pickup: false, groupFeePaise: fee, platformFeePaise: 500 });
    expect(c.deliveryFeePaise).toBe(fee);
    expect(c.platformFeePaise).toBe(500);
    expect(c.grandTotalPaise).toBe(ITEMS + fee + 500);
  });
  it("pickup has no delivery fee but still the platform fee", () => {
    const c = customerCharges({ itemsPaise: ITEMS, pickup: true, groupFeePaise: 4_000, platformFeePaise: 500 });
    expect(c.deliveryFeePaise).toBe(0);
    expect(c.grandTotalPaise).toBe(ITEMS + 500);
  });
  it("tax added on top and a discount are separate lines", () => {
    const c = customerCharges({ itemsPaise: ITEMS, pickup: false, groupFeePaise: 2_500, platformFeePaise: 500, addedTaxPaise: 100, discountPaise: 1_000 });
    expect(c.grandTotalPaise).toBe(ITEMS + 2_500 + 500 + 100 - 1_000);
  });
  it("rejects fractional or negative paise", () => {
    expect(() => customerCharges({ itemsPaise: 10.5, pickup: true, groupFeePaise: 0, platformFeePaise: 500 })).toThrow(RangeError);
    expect(() => customerCharges({ itemsPaise: 100, pickup: true, groupFeePaise: 0, platformFeePaise: -1 })).toThrow(RangeError);
  });
});

describe("shop share", () => {
  it("actual > fee: the shop pays the difference", () => expect(shopShare(7_000, 4_000)).toEqual({ sharePaise: 3_000, gokesariMarginPaise: 0 }));
  it("actual = fee: nobody pays extra", () => expect(shopShare(4_000, 4_000)).toEqual({ sharePaise: 0, gokesariMarginPaise: 0 }));
  it("actual < fee: the difference stays with GoKesari", () => expect(shopShare(3_000, 4_000)).toEqual({ sharePaise: 0, gokesariMarginPaise: 1_000 }));
});

describe("fulfilment choices for the shop", () => {
  const base = { customerFeePaise: 4_000, actualCostPaise: 7_000, walletBalancePaise: 100_000, minWalletBalancePaise: 0, paymentMethod: "ONLINE" as const, hasDeliveryAddress: true };
  it("shows exact amounts before the shop selects", () => {
    const c = fulfilmentChoices(base);
    expect(c.find((x) => x.option === "SHOP_DELIVERY")!.label).toBe("Own delivery: you receive ₹40");
    expect(c.find((x) => x.option === "GOKESARI_DELIVERY")!.label).toBe("GoKesari delivery: actual ₹70 − customer paid ₹40 = you pay ₹30");
  });
  it("COD own delivery says the shop collects the fee in cash", () => {
    expect(fulfilmentChoices({ ...base, paymentMethod: "COD" }).find((x) => x.option === "SHOP_DELIVERY")!.label).toContain("in cash");
  });
  it("wallet too low disables GoKesari delivery with a reason; own delivery and pickup stay", () => {
    const c = fulfilmentChoices({ ...base, walletBalancePaise: 1_000 });
    const g = c.find((x) => x.option === "GOKESARI_DELIVERY")!;
    expect(g.enabled).toBe(false);
    expect(g.disabledReason).toMatch(/wallet/i);
    expect(c.find((x) => x.option === "SHOP_DELIVERY")!.enabled).toBe(true);
    expect(c.find((x) => x.option === "PICKUP")!.enabled).toBe(true);
  });
  it("a zero share never needs wallet cover", () => {
    const g = fulfilmentChoices({ ...base, actualCostPaise: 3_000, walletBalancePaise: 0 }).find((x) => x.option === "GOKESARI_DELIVERY")!;
    expect(g.enabled).toBe(true);
    expect(g.shopPaysPaise).toBe(0);
  });
  it("no quote yet disables GoKesari delivery", () => {
    expect(fulfilmentChoices({ ...base, actualCostPaise: null }).find((x) => x.option === "GOKESARI_DELIVERY")!.enabled).toBe(false);
  });
});

describe("order ledger", () => {
  const common = { itemsPaise: ITEMS, commissionBp: 200, customerFeePaise: 4_000, platformFeePaise: 500 };
  it("commission is 2% of ITEM value only, never of delivery or platform fee", () => {
    expect(commissionOn(ITEMS, 200)).toBe(1_000);
    const l = orderLedger({ ...common, option: "SHOP_DELIVERY", paymentMethod: "ONLINE", actualCostPaise: null });
    expect(l.commissionPaise).toBe(1_000);
  });
  it("own delivery, online: fee is credited to the shop in settlement", () => {
    const l = orderLedger({ ...common, option: "SHOP_DELIVERY", paymentMethod: "ONLINE", actualCostPaise: null });
    expect(l.shopDeliveryCreditPaise).toBe(4_000);
    expect(l.shopSettlementPaise).toBe(ITEMS - 1_000 + 4_000);
    expect(l.gokesariRevenuePaise).toBe(1_000 + 500);
    expect(l.deliveredBy).toBe("SHOP");
  });
  it("own delivery, COD: the shop's person keeps the fee in cash", () => {
    const l = orderLedger({ ...common, option: "SHOP_DELIVERY", paymentMethod: "COD", actualCostPaise: null });
    expect(l.shopCashCollectedPaise).toBe(4_000);
    expect(l.shopDeliveryCreditPaise).toBe(0);
  });
  it("GoKesari delivery, online, actual > fee: rider gets actual, share leaves settlement", () => {
    const l = orderLedger({ ...common, option: "GOKESARI_DELIVERY", paymentMethod: "ONLINE", actualCostPaise: 7_000 });
    expect(l.riderPayoutPaise).toBe(7_000);
    expect(l.shopSharePaise).toBe(3_000);
    expect(l.shopShareFromSettlementPaise).toBe(3_000);
    expect(l.shopSettlementPaise).toBe(ITEMS - 1_000 - 3_000);
    expect(l.gokesariDeliveryMarginPaise).toBe(0);
    // customer fee 4000 + share 3000 = rider 7000
    expect(l.customerDeliveryFeePaise + l.shopSharePaise).toBe(l.riderPayoutPaise);
  });
  it("GoKesari delivery, COD: share comes from the wallet", () => {
    const l = orderLedger({ ...common, option: "GOKESARI_DELIVERY", paymentMethod: "COD", actualCostPaise: 7_000 });
    expect(l.shopShareFromWalletPaise).toBe(3_000);
    expect(l.shopShareFromSettlementPaise).toBe(0);
  });
  it("GoKesari delivery, actual < fee: margin to GoKesari and in its revenue", () => {
    const l = orderLedger({ ...common, option: "GOKESARI_DELIVERY", paymentMethod: "ONLINE", actualCostPaise: 3_000 });
    expect(l.shopSharePaise).toBe(0);
    expect(l.gokesariDeliveryMarginPaise).toBe(1_000);
    expect(l.gokesariRevenuePaise).toBe(1_000 + 500 + 1_000);
  });
  it("courier delivery is recorded as COURIER", () => {
    expect(orderLedger({ ...common, option: "GOKESARI_DELIVERY", paymentMethod: "ONLINE", actualCostPaise: 5_000, courier: true }).deliveredBy).toBe("COURIER");
  });
  it("pickup: no delivery money, platform fee kept", () => {
    const l = orderLedger({ ...common, option: "PICKUP", paymentMethod: "ONLINE", actualCostPaise: null });
    expect(l.customerDeliveryFeePaise).toBe(0);
    expect(l.riderPayoutPaise).toBe(0);
    expect(l.gokesariRevenuePaise).toBe(1_000 + 500);
  });
  it("GoKesari delivery without a cost is refused", () => {
    expect(() => orderLedger({ ...common, option: "GOKESARI_DELIVERY", paymentMethod: "ONLINE", actualCostPaise: null })).toThrow(RangeError);
  });
});

describe("cancellation before packing", () => {
  it("refunds the whole grand total including delivery and platform fee, no shop share", () => {
    const c = customerCharges({ itemsPaise: ITEMS, pickup: false, groupFeePaise: 4_000, platformFeePaise: 500 });
    expect(cancellationBeforePacking(c)).toEqual({ refundPaise: ITEMS + 4_500, shopSharePaise: 0 });
  });
});

describe("fallback own delivery -> GoKesari delivery", () => {
  it("recalculates the share and checks the wallet", () => {
    expect(fallbackToGokesari({ customerFeePaise: 4_000, actualCostPaise: 7_000, walletBalancePaise: 5_000, minWalletBalancePaise: 0 })).toEqual({ sharePaise: 3_000, gokesariMarginPaise: 0, walletOk: true });
    expect(fallbackToGokesari({ customerFeePaise: 4_000, actualCostPaise: 7_000, walletBalancePaise: 2_000, minWalletBalancePaise: 0 }).walletOk).toBe(false);
  });
});

describe("15-minute quote lock", () => {
  const now = new Date("2026-12-15T11:30:00Z");
  const locked = lockQuote(customerCharges({ itemsPaise: ITEMS, pickup: false, groupFeePaise: 4_000, platformFeePaise: 500 }), "g1", now);
  const raised = customerCharges({ itemsPaise: ITEMS, pickup: false, groupFeePaise: 6_000, platformFeePaise: 700 });
  it("keeps the locked amounts when the admin raises fees inside 15 minutes", () => {
    const c = amountsToCharge(locked, raised, new Date(now.getTime() + 14 * 60_000));
    expect(c.grandTotalPaise).toBe(ITEMS + 4_500);
  });
  it("uses the fresh amounts after the lock expires", () => {
    expect(amountsToCharge(locked, raised, new Date(now.getTime() + 15 * 60_000)).grandTotalPaise).toBe(ITEMS + 6_700);
  });
  it("uses the fresh amounts when there is no lock", () => {
    expect(amountsToCharge(null, raised, now).grandTotalPaise).toBe(ITEMS + 6_700);
  });
});

describe("fee by order value", () => {
  const rates = { flatFeePaise: 4000, smallOrderMaxPaise: 19_900, freeAbovePaise: 100_000 };
  it.each([
    [19_900, "ACTUAL"], [19_901, "FLAT"], [100_000, "FLAT"], [100_001, "FREE"],
  ])("%i paise → %s", (items, slab) => expect(feeSlab(items, rates)).toBe(slab));
  it("a missing limit switches its slab off", () => {
    expect(feeSlab(100, { ...rates, smallOrderMaxPaise: null })).toBe("FLAT");
    expect(feeSlab(9_999_999, { ...rates, freeAbovePaise: null })).toBe("FLAT");
  });
  it("a small order has no fee until its trip is priced", () => {
    expect(customerDeliveryFee(10_000, rates, null)).toEqual({ slab: "ACTUAL", feePaise: null });
    expect(customerDeliveryFee(10_000, rates, 5230)).toEqual({ slab: "ACTUAL", feePaise: 5230 });
    expect(customerDeliveryFee(200_000, rates, 5230)).toEqual({ slab: "FREE", feePaise: 0 });
  });
  it("the shop never pays for a small order; GoKesari bears a dearer trip", () => {
    expect(shopShare(6000, 5000, true)).toEqual({ sharePaise: 0, gokesariMarginPaise: -1000 });
  });
  it("is described in one line", () => {
    expect(describeFeeRates(rates)).toBe("₹40, actual delivery cost on orders up to ₹199, free above ₹1,000");
  });
});
