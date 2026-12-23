import { describe, expect, it } from "vitest";

import {
  amountsToCharge,
  cancellationBeforePacking,
  commissionOn,
  customerCharges,
  fallbackToGokesari,
  gstInsideFee,
  withDeliveryGst,
  fulfilmentChoices,
  lockQuote,
  orderLedger,
  shopShare,
  customerDeliveryFee,
  describeFeeRates,
  platformFeeFor,
  shopOrderMoney,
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
  it("actual > fee: the shop pays the difference", () => expect(shopShare(7_000, 4_000)).toEqual({ sharePaise: 3_000, shopGstPaise: 0, gokesariMarginPaise: 0 }));
  it("actual = fee: nobody pays extra", () => expect(shopShare(4_000, 4_000)).toEqual({ sharePaise: 0, shopGstPaise: 0, gokesariMarginPaise: 0 }));
  it("actual < fee: the difference stays with GoKesari", () => expect(shopShare(3_000, 4_000)).toEqual({ sharePaise: 0, shopGstPaise: 0, gokesariMarginPaise: 1_000 }));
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
  it("a small order: a dearer trip's extra is the shop's; a cheaper trip's saving stays with GoKesari", () => {
    expect(shopShare(6000, 5000, true)).toEqual({ sharePaise: 1000, shopGstPaise: 0, gokesariMarginPaise: 0 });
    expect(shopShare(4000, 5000, true)).toEqual({ sharePaise: 0, shopGstPaise: 0, gokesariMarginPaise: 1000 });
  });
  it("is described in one line", () => {
    expect(describeFeeRates(rates)).toBe("₹40, actual delivery cost on orders up to ₹199, free above ₹1,000");
  });
});

/* ------------------------------------------------------------ GST on delivery (owner 17-Dec-2026) */

describe("GST on the delivery fee, recovered from the shop", () => {
  const order = { itemsPaise: 50_000, commissionBp: 200, platformFeePaise: 500, option: "GOKESARI_DELIVERY" as const };

  it("5% inside ₹40 is ₹1.90, and goes on top of a small order's trip", () => {
    expect(gstInsideFee(4_000, 500)).toBe(190);
    expect(withDeliveryGst(7_000, 500)).toBe(7_350);
    expect(withDeliveryGst(7_000, null)).toBe(7_000);
    expect(gstInsideFee(withDeliveryGst(7_000, 500), 500)).toBe(350);
  });

  it("the owner's example: ₹500 of items, ₹70 trip, ₹40 from the customer → the shop pays ₹31.90", () => {
    const l = orderLedger({ ...order, customerFeePaise: 4_000, actualCostPaise: 7_000, paymentMethod: "ONLINE", deliveryGstPaise: 190 });
    expect(l).toMatchObject({ shopSharePaise: 3_000, shopGstPaise: 190, shopShareFromSettlementPaise: 3_190, riderPayoutPaise: 7_000, gokesariDeliveryMarginPaise: 0 });
    expect(l.shopSettlementPaise).toBe(50_000 - 1_000 - 3_190); // before the GST on commission
    // Every paisa the customer paid is accounted for: shop + rider + commission + platform fee + GST.
    expect(l.shopSettlementPaise + l.riderPayoutPaise + l.commissionPaise + l.platformFeePaise + l.deliveryGstPaise).toBe(50_000 + 4_000 + 500);
  });

  it("COD: the same amount, from the wallet", () =>
    expect(orderLedger({ ...order, customerFeePaise: 4_000, actualCostPaise: 7_000, paymentMethod: "COD", deliveryGstPaise: 190 })).toMatchObject({ shopShareFromWalletPaise: 3_190, shopShareFromSettlementPaise: 0 }));

  it.each([
    ["trip equals the fee: only the GST", 4_000, { sharePaise: 0, shopGstPaise: 190, gokesariMarginPaise: 0 }],
    ["the fee covers the trip and part of the GST: the rest of it", 3_900, { sharePaise: 0, shopGstPaise: 90, gokesariMarginPaise: 0 }],
    ["the fee covers both: the shop pays nothing, the margin is after GST", 3_000, { sharePaise: 0, shopGstPaise: 0, gokesariMarginPaise: 810 }],
  ])("%s", (_name, actual, expected) => expect(shopShare(actual, 4_000, false, 190)).toEqual(expected));

  it("small order: the customer's price had the GST in it, the shop pays nothing", () =>
    expect(shopShare(7_000, 7_350, true, 350)).toEqual({ sharePaise: 0, shopGstPaise: 0, gokesariMarginPaise: 0 }));

  it("own delivery and pickup never carry it", () => {
    for (const option of ["SHOP_DELIVERY", "PICKUP"] as const)
      expect(orderLedger({ ...order, option, customerFeePaise: 4_000, actualCostPaise: null, paymentMethod: "ONLINE", deliveryGstPaise: 190 })).toMatchObject({ deliveryGstPaise: 0, shopGstPaise: 0 });
  });

  it("the shop sees it before choosing, and the wallet must cover it", () => {
    const base = { customerFeePaise: 4_000, actualCostPaise: 7_000, walletBalancePaise: 3_100, minWalletBalancePaise: 0, paymentMethod: "ONLINE" as const, hasDeliveryAddress: true };
    const g = (deliveryGstPaise: number) => fulfilmentChoices({ ...base, deliveryGstPaise }).find((c) => c.option === "GOKESARI_DELIVERY")!;
    expect(g(0)).toMatchObject({ enabled: true, shopPaysPaise: 3_000, label: "GoKesari delivery: actual ₹70 − customer paid ₹40 = you pay ₹30" });
    expect(g(190)).toMatchObject({ enabled: false, shopPaysPaise: 3_190, label: "GoKesari delivery: actual ₹70 − customer paid ₹40 + GST on delivery ₹1.90 = you pay ₹31.90" });
    expect(g(190).disabledReason).toContain("₹31.90");
  });
});

describe("delivery by distance with a shop share (owner 23-Dec-2026)", () => {
  const grocery = { flatFeePaise: 4000, smallOrderMaxPaise: 19_999, freeAbovePaise: null, shopCapBp: 500, platformFeeBp: 200 };
  it("below ₹200 the customer pays the trip; from ₹200 the shop pays up to 5%", () => {
    expect(customerDeliveryFee(19_999, grocery, 6000)).toEqual({ slab: "ACTUAL", feePaise: 6000 });
    expect(customerDeliveryFee(20_000, grocery, 6000)).toEqual({ slab: "SHARED", feePaise: 5000 });
    expect(customerDeliveryFee(200_000, grocery, 6000)).toEqual({ slab: "SHARED", feePaise: 0 });
    expect(customerDeliveryFee(20_000, grocery, null)).toEqual({ slab: "SHARED", feePaise: null });
  });
  it("platform fee: ₹5 or 2%, whichever is higher", () => {
    expect(platformFeeFor(24_999, 500, 200)).toBe(500);
    expect(platformFeeFor(25_000, 500, 200)).toBe(500);
    expect(platformFeeFor(100_000, 500, 200)).toBe(2000);
  });
  it("owner 23-Dec-2026: the shop pays the whole gap, even above its checkout limit", () => {
    expect(shopShare(9000, 5000, false, 0, 1000)).toEqual({ sharePaise: 4000, shopGstPaise: 0, gokesariMarginPaise: 0 });
    expect(shopShare(5500, 5000, false, 0, 1000)).toEqual({ sharePaise: 500, shopGstPaise: 0, gokesariMarginPaise: 0 });
    expect(shopShare(5500, 5000, false, 300, 1000)).toEqual({ sharePaise: 500, shopGstPaise: 300, gokesariMarginPaise: 0 });
  });
  it("is described in one line", () => {
    expect(describeFeeRates(grocery)).toBe("by distance: the actual cost below ₹200; from ₹200 the shop pays up to 5% of the order, you pay the rest");
  });
});

describe("shopOrderMoney (owner 23-Dec-2026: what the shop receives per order)", () => {
  it("own delivery keeps the customer's delivery charges; GoKesari delivery pays the share; the 2% is on products only", () => {
    expect(shopOrderMoney({ goodsPaise: 50_000, commissionPaise: 1000, deliveredBy: "SHOP", customerDeliveryFeePaise: 3500, shopSharePaise: 0 })).toEqual({ deliveryGetPaise: 3500, deliveryPayPaise: 0, netPaise: 52_500 });
    expect(shopOrderMoney({ goodsPaise: 50_000, commissionPaise: 1000, deliveredBy: "COURIER", customerDeliveryFeePaise: 3500, shopSharePaise: 2500, shopDeliveryGstPaise: 125 })).toEqual({ deliveryGetPaise: 0, deliveryPayPaise: 2625, netPaise: 46_375 });
    expect(shopOrderMoney({ goodsPaise: 50_000, commissionPaise: 1000 })).toEqual({ deliveryGetPaise: 0, deliveryPayPaise: 0, netPaise: 49_000 });
  });
});
