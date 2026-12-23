/**
 * Delivery groups + platform fee + locked quote + delivery settlement (docs/delivery-groups-2026-12).
 */
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { resetMock, setMockBehaviour } from "@/server/delivery/providers/mock";
import { ownRiderCostPaise } from "@/server/delivery/options";
import { deliveryBookings, deliveryProviders, deliveryZones } from "@/server/db/hdms-schema";
import { addresses, auditLogs, cartFeeQuotes, deliveryEarningsConfig, deliveryGroups, deliveryOrders, deliveryPartnerEarnings, deliveryPartners, featureFlags, financialAdjustments, orderDeliveryFees, orderFinancials, orderMoneyFlows, orders, shopProducts, shops } from "@/server/db/schema";
import { addToCart, getCart } from "@/server/services/cart";
import {
  listUnmappedShops,
  mapShopType,
  resolveGroupForShop,
  setShopOverride,
  updateGroup,
} from "@/server/services/delivery-groups";
import { describeGroupChange } from "@/lib/delivery-group-log";
import { estimateDeliveryCost } from "@/server/services/delivery-cost-estimate";
import { applyShopWalletEntry, getShopWalletBalance } from "@/server/services/shop-wallet";
import { getShopDeliveryChoices } from "@/server/services/delivery-fee-choices";
import { renderShopDayEmail, sendShopDailyStatements, shopDayStatement } from "@/server/services/shop-daily-statement";
import { getFinanceSummary, getShopPendingPayable, listOrderFinancialsForShop, recordOrderFinancials } from "@/server/services/finance";
import { invoiceTextLines, issueInvoiceForOrder, type InvoiceSnapshot } from "@/server/services/invoices";
import { markDelivered } from "@/server/services/delivery-assignment";
import { planFulfilment } from "@/server/services/fulfilment-options";
import { checkout, updateOrderStatus } from "@/server/services/orders";
import { clearFeatureFlagCache } from "@/server/services/feature-flags";
import { clearRuleCache, setRule } from "@/server/services/settings";
import {
  createCategory,
  createDeliveryPartner,
  createProduct,
  createShop,
  createShopProduct,
  createUser,
  createUserWithWallet,
  deliveryAddressId,
  resetDatabase,
} from "../helpers/fixtures";
import type { ShopTypeKey } from "@/lib/shop-types";

beforeEach(async () => {
  await resetDatabase();
  await db.execute(sql`DELETE FROM delivery_group_shop_types WHERE shop_type = 'SOMETHING_NEW'`);
  // The groups' fees may have been edited by an earlier test: back to one flat fee each, no slabs (the slabs have their own tests below).
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 4000, smallOrderMaxPaise: null, freeAbovePaise: null, shopCapBp: null }).where(eq(deliveryGroups.id, "DAILY_NEEDS"));
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 2500, smallOrderMaxPaise: null, freeAbovePaise: null, shopCapBp: null }).where(eq(deliveryGroups.id, "FOOD_CLOUD"));
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 3000, smallOrderMaxPaise: null, freeAbovePaise: null, shopCapBp: null }).where(eq(deliveryGroups.id, "SPECIALITY"));
});

async function admin() {
  const a = await createUser({ role: "ADMIN" });
  return { id: a.id, role: "ADMIN" as const };
}
const turnOn = async (a: { id: string; role: "ADMIN" }, extra: Record<string, unknown> = {}) => {
  await setRule("deliveryFees", { enabled: true, platformFeePaise: 500, platformFeeBp: 0, quoteLockMinutes: 15, ...extra }, a);
  clearRuleCache();
};

const deliveryAdjustment = async (orderId: string) =>
  (await db.select().from(financialAdjustments).where(eq(financialAdjustments.idempotencyKey, `delivery-fees:${orderId}`)))[0];

/** One shop of the given type selling a ₹100 item, and a customer with a full wallet. */
async function setup(shopType: ShopTypeKey, shopFee = 2000) {
  const { user: customer } = await createUserWithWallet({ balancePaise: 1_000_000 });
  const owner = await createUser({ role: "SHOP_OWNER" });
  const cat = await createCategory({ department: "DAIRY", name: "Milk" });
  const product = await createProduct(cat.id, { name: "Item", unit: "piece" });
  const shop = await createShop(owner.id, { name: `Shop ${shopType}`, shopType, deliveryFeePaise: shopFee });
  const sp = await createShopProduct(shop.id, product.id, { onlinePricePaise: 10_000, onlineStock: 50 });
  return { customer, shop, sp };
}

describe("rule off: nothing changes", () => {
  it("keeps the shop's own delivery fee and adds no platform fee", async () => {
    const { customer, sp } = await setup("GROCERY_KIRANA", 2000);
    await addToCart(customer.id, sp.id, 1);
    const cart = await getCart(customer.id);
    expect(cart.groups[0].deliveryFeePaise).toBe(2000);
    expect(cart.platformFeePaise).toBe(0);
    expect(cart.grandTotalPaise).toBe(10_000 + 2000);
    expect(await db.select().from(cartFeeQuotes)).toHaveLength(0);
  });
});

describe("rule on", () => {
  it.each([
    ["GROCERY_KIRANA", 4000],
    ["BAKERY", 2500],
    ["GIFT_SHOP", 3000],
  ] as [ShopTypeKey, number][])("%s pays its group's fee plus the platform fee, server-side", async (type, fee) => {
    const a = await admin();
    await turnOn(a);
    const { customer, sp } = await setup(type);
    await addToCart(customer.id, sp.id, 1);
    const cart = await getCart(customer.id);
    expect(cart.groups[0].deliveryFeePaise).toBe(fee); // the shop's own ₹20 is ignored
    expect(cart.groups[0].platformFeePaise).toBe(500);
    expect(cart.grandTotalPaise).toBe(10_000 + fee + 500);
  });

  it("checkout charges what the cart showed, stores the fee row, and the order total includes the platform fee", async () => {
    const a = await admin();
    await turnOn(a);
    const { customer, shop, sp } = await setup("GROCERY_KIRANA");
    await addToCart(customer.id, sp.id, 1);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: "dg-checkout-1" });
    expect(placed[0].deliveryFeePaise).toBe(4000);
    expect(placed[0].totalPaise).toBe(10_000 + 4000 + 500);
    const [fee] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, placed[0].id));
    expect(fee).toMatchObject({ shopId: shop.id, groupId: "DAILY_NEEDS", customerDeliveryFeePaise: 4000, platformFeePaise: 500, itemValuePaise: 10_000 });
  });

  it("pickup at the shop pays no delivery fee but still the platform fee", async () => {
    const a = await admin();
    await turnOn(a);
    const { customer, sp } = await setup("GROCERY_KIRANA");
    await addToCart(customer.id, sp.id, 1);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: null, pickupAtShop: true, requestId: "dg-pickup-1" });
    expect(placed[0].deliveryFeePaise).toBe(0);
    expect(placed[0].totalPaise).toBe(10_000 + 500);
  });

  it("an admin changing fees does not change a cart already open (15-minute lock), and an expired lock uses the new fee", async () => {
    const a = await admin();
    await turnOn(a);
    const { customer, sp } = await setup("GROCERY_KIRANA");
    await addToCart(customer.id, sp.id, 1);
    expect((await getCart(customer.id)).groups[0].deliveryFeePaise).toBe(4000); // locked now
    await updateGroup("DAILY_NEEDS", { customerFlatFeePaise: 6000 }, a);
    await setRule("deliveryFees", { enabled: true, platformFeePaise: 700, quoteLockMinutes: 15 }, a);
    clearRuleCache();
    const still = await getCart(customer.id);
    expect(still.groups[0].deliveryFeePaise).toBe(4000);
    expect(still.groups[0].platformFeePaise).toBe(500);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: "dg-lock-1" });
    expect(placed[0].totalPaise).toBe(10_000 + 4000 + 500);

    // After the lock has run out, the new fees apply.
    await addToCart(customer.id, sp.id, 1);
    await db.update(cartFeeQuotes).set({ expiresAt: new Date(Date.now() - 1000) });
    const fresh = await getCart(customer.id);
    expect(fresh.groups[0].deliveryFeePaise).toBe(6000);
    expect(fresh.groups[0].platformFeePaise).toBe(700);
  });

  it("the platform fee is per order: two shops pay it twice", async () => {
    const a = await admin();
    await turnOn(a);
    const one = await setup("GROCERY_KIRANA");
    const owner2 = await createUser({ role: "SHOP_OWNER" });
    const cat = await createCategory({ department: "BAKERY", name: "Bread" });
    const p2 = await createProduct(cat.id, { name: "Bread", unit: "piece" });
    const shop2 = await createShop(owner2.id, { name: "Bakery", shopType: "BAKERY" });
    const sp2 = await createShopProduct(shop2.id, p2.id, { onlinePricePaise: 5000, onlineStock: 10 });
    await addToCart(one.customer.id, one.sp.id, 1);
    await addToCart(one.customer.id, sp2.id, 1);
    const cart = await getCart(one.customer.id);
    expect(cart.platformFeePaise).toBe(1000);
    expect(cart.deliveryFeePaise).toBe(4000 + 2500);
  });
});

describe("admin: mapping, override, unmapped shops, audit", () => {
  it("resolves override > shop type > fallback, lists unmapped shops, and audits each change", async () => {
    const a = await admin();
    const owner = await createUser({ role: "SHOP_OWNER" });
    const odd = await createShop(owner.id, { name: "Odd", shopType: "SOMETHING_NEW" as ShopTypeKey });
    expect(await resolveGroupForShop(odd.id)).toMatchObject({ source: "FALLBACK" });
    expect((await listUnmappedShops()).map((s) => s.id)).toContain(odd.id);

    await mapShopType("SOMETHING_NEW", "FOOD_CLOUD", a);
    expect(await resolveGroupForShop(odd.id)).toMatchObject({ source: "SHOP_TYPE", group: { id: "FOOD_CLOUD" } });
    expect((await listUnmappedShops()).map((s) => s.id)).not.toContain(odd.id);

    await setShopOverride(odd.id, "SPECIALITY", a);
    expect(await resolveGroupForShop(odd.id)).toMatchObject({ source: "OVERRIDE", group: { id: "SPECIALITY" } });
    await setShopOverride(odd.id, null, a);
    expect(await resolveGroupForShop(odd.id)).toMatchObject({ source: "SHOP_TYPE" });

    await updateGroup("SPECIALITY", { name: "Speciality Retail+", customerFlatFeePaise: 3500 }, a);
    const log = await db.select().from(auditLogs);
    const actions = log.map((l) => l.action);
    expect(actions).toEqual(expect.arrayContaining(["delivery_group.shop_type_mapped", "delivery_group.shop_overridden", "delivery_group.updated"]));
    const upd = log.find((l) => l.action === "delivery_group.updated")!;
    expect(upd.actorId).toBe(a.id);
    expect(upd.previousValue).toMatchObject({ customerFlatFeePaise: 3000 });
    expect(upd.newValue).toMatchObject({ customerFlatFeePaise: 3500 });
  });

  it("refuses a negative fee and switching the fallback group off", async () => {
    const a = await admin();
    await expect(updateGroup("DAILY_NEEDS", { customerFlatFeePaise: -1 }, a)).rejects.toThrow();
    await expect(updateGroup("DAILY_NEEDS", { isActive: false }, a)).rejects.toThrow();
  });
});

describe("delivery money booked at delivery", () => {
  it("own delivery, online/wallet: the customer's fee goes to the shop's settlement; commission is on items only", async () => {
    const a = await admin();
    // The automatic own-delivery refund (refundOwnDelivery) has its own tests in delivery-fee-return.test.ts.
    await turnOn(a, { refundOwnDelivery: false });
    const { customer, shop, sp } = await setup("GROCERY_KIRANA");
    await addToCart(customer.id, sp.id, 1);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: "dg-settle-1" });
    await db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, placed[0].id));
    await recordOrderFinancials(placed[0].id);

    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, placed[0].id));
    const [fee] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, placed[0].id));
    expect(fee.settledAt).not.toBeNull();
    expect(fee.fulfilmentOption).toBe("SHOP_DELIVERY");
    expect(fee.deliveredBy).toBe("SHOP");
    expect(fee.shopSharePaise).toBe(0);
    expect(snap.goodsPaise).toBe(10_000);
    // commission on the ₹100 only; the ₹40 fee is a pending credit to the shop
    expect(snap.shopPayablePaise).toBe(10_000 - snap.commissionPaise);
    expect(await deliveryAdjustment(placed[0].id)).toMatchObject({ amountPaise: 4000, status: "PENDING", shopId: shop.id });
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(10_000 - snap.commissionPaise + 4000);
    expect(shop.id).toBe(snap.shopId);

    // A second DELIVERED books nothing more.
    await recordOrderFinancials(placed[0].id);
    const [again] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, placed[0].id));
    expect(again.shopPayablePaise).toBe(snap.shopPayablePaise);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(10_000 - snap.commissionPaise + 4000);
  });

  it("orders placed before the rule (no fee row) are untouched by settlement", async () => {
    const { customer, sp } = await setup("GROCERY_KIRANA", 2000);
    await addToCart(customer.id, sp.id, 1);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: "dg-old-1" });
    expect(await db.select().from(orderDeliveryFees)).toHaveLength(0);
    await db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, placed[0].id));
    await recordOrderFinancials(placed[0].id);
    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, placed[0].id));
    expect(snap.shopPayablePaise).toBe(10_000 - snap.commissionPaise);
  });
});

describe("GoKesari rider delivery: the shop pays max(0, actual cost − customer fee)", () => {
  async function delivered(actualCostPaise: number, paymentMethod: "WALLET" | "COD" = "WALLET") {
    const a = await admin();
    await turnOn(a);
    const { customer, sp } = await setup("GROCERY_KIRANA");
    await addToCart(customer.id, sp.id, 1);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: `dg-rider-${actualCostPaise}-${paymentMethod}`, ...(paymentMethod === "COD" ? { paymentMethod: "COD" as const } : {}) });
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id);
    const [job] = await db.insert(deliveryOrders).values({ orderId: placed[0].id, deliveryPartnerId: rider.id, status: "DELIVERED" }).returning();
    await db.insert(deliveryPartnerEarnings).values({ deliveryPartnerId: rider.id, deliveryOrderId: job.id, basePaise: actualCostPaise, distancePaise: 0, totalPaise: actualCostPaise });
    await db.update(orders).set({ status: "DELIVERED", paidAt: new Date() }).where(eq(orders.id, placed[0].id));
    await recordOrderFinancials(placed[0].id);
    const [fee] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, placed[0].id));
    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, placed[0].id));
    return { fee, snap, orderId: placed[0].id };
  }

  it("actual ₹70 > fee ₹40: share ₹30 comes out of the shop's settlement", async () => {
    const { fee, snap, orderId } = await delivered(7000);
    expect(fee).toMatchObject({ fulfilmentOption: "GOKESARI_DELIVERY", deliveredBy: "GOKESARI_RIDER", actualDeliveryCostPaise: 7000, shopSharePaise: 3000, gokesariDeliveryMarginPaise: 0 });
    expect((await deliveryAdjustment(orderId))!.amountPaise).toBe(-3000);
    expect(snap.shopDeliveryChargePaise).toBe(0);
  });

  it("actual ₹30 < fee ₹40: no share, ₹10 stays with GoKesari", async () => {
    const { fee, snap, orderId } = await delivered(3000);
    expect(fee).toMatchObject({ shopSharePaise: 0, gokesariDeliveryMarginPaise: 1000 });
    expect(await deliveryAdjustment(orderId)).toBeUndefined();
    expect(snap.shopPayablePaise).toBe(10_000 - snap.commissionPaise);
  });
});

describe("shop's choice screen data", () => {
  async function placed(balancePaise: number) {
    const a = await admin();
    await turnOn(a);
    await setRule("shopWallet", { enabled: true, deliveryChargePaise: 0, deliveryChargePerKmPaise: 0, deliveryChargeUnknownDistancePaise: 0, minBalancePaise: 0, lowBalanceThresholdPaise: 0, topupMinPaise: 100, topupMaxPaise: 10_000_000 }, a);
    clearRuleCache();
    // Rider pay for the trip: ₹60 base + ₹10 a km (the earnings engine's active row).
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 6000, perKmFeePaise: 1000, isActive: true });
    const { customer, shop, sp } = await setup("GROCERY_KIRANA");
    await db.update(shops).set({ latitude: "18.5500", longitude: "73.9400" }).where(eq(shops.id, shop.id));
    if (balancePaise > 0) await applyShopWalletEntry({ shopId: shop.id, type: "TOP_UP", amountPaise: balancePaise, reason: "test top-up", idempotencyKey: `dg-topup-${shop.id}` });
    await addToCart(customer.id, sp.id, 1);
    const { orders: placedOrders } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: `dg-choice-${balancePaise}` });
    const [o] = await db.select().from(orders).where(eq(orders.id, placedOrders[0].id));
    await db.update(orders).set({ deliveryAddressSnapshot: { ...o.deliveryAddressSnapshot!, latitude: "18.6500", longitude: "73.9900" } }).where(eq(orders.id, o.id));
    return { orderId: o.id, shopId: shop.id, a };
  }

  it("shows the exact amounts; own delivery says ₹40, GoKesari delivery shows actual − fee", async () => {
    const { orderId } = await placed(1_000_000);
    const c = await getShopDeliveryChoices(orderId);
    expect(c).not.toBeNull();
    expect(c!.customerFeePaise).toBe(4000);
    expect(c!.choices.find((x) => x.option === "SHOP_DELIVERY")!.label).toBe("Own delivery: you receive ₹40");
    expect(c!.actualCostPaise).toBeGreaterThan(4000);
    expect(c!.choices.find((x) => x.option === "GOKESARI_DELIVERY")!.label).toContain("customer paid ₹40");
  });

  it("an order placed before the rule has no choices", async () => {
    const { customer, sp } = await setup("GROCERY_KIRANA");
    await addToCart(customer.id, sp.id, 1);
    const { orders: old } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: "dg-choice-old" });
    expect(await getShopDeliveryChoices(old[0].id)).toBeNull();
  });

  it("with the wallet empty and a share to pay, GoKesari delivery is refused with the reason", async () => {
    const { orderId } = await placed(0);
    const c = await getShopDeliveryChoices(orderId);
    expect(c!.actualCostPaise).toBeGreaterThan(c!.customerFeePaise);
    {
      expect(c!.walletShort).toBe(true);
      expect(c!.choices.find((x) => x.option === "GOKESARI_DELIVERY")!.enabled).toBe(false);
      await expect(planFulfilment(orderId, { option: "GOKESARI_PARTNER", slotKey: "x", staffId: null }, { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" })).rejects.toThrow(/wallet/i);
    }
  });
});

describe("the real delivery path (nothing prepared by hand)", () => {
  const today = new Date();
  const day = (offset: number) => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

  async function place(paymentMethod: "WALLET" | "COD", wallet = false, refundOwnDelivery = false) {
    const a = await admin();
    await turnOn(a, { refundOwnDelivery });
    if (wallet) {
      await setRule("shopWallet", { enabled: true, deliveryChargePaise: 900, deliveryChargePerKmPaise: 0, deliveryChargeUnknownDistancePaise: 900, minBalancePaise: 0, lowBalanceThresholdPaise: 0, topupMinPaise: 100, topupMaxPaise: 10_000_000 }, a);
      clearRuleCache();
    }
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 7000, perKmFeePaise: 0, isActive: true });
    const { customer, shop, sp } = await setup("GROCERY_KIRANA");
    await db.update(shops).set({ codEnabled: true }).where(eq(shops.id, shop.id));
    if (wallet) await applyShopWalletEntry({ shopId: shop.id, type: "TOP_UP", amountPaise: 100_000, reason: "test top-up", idempotencyKey: `dg-top-${shop.id}` });
    await addToCart(customer.id, sp.id, 1);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: await deliveryAddressId(customer.id), requestId: `dg-real-${shop.id}`, ...(paymentMethod === "COD" ? { paymentMethod: "COD" as const } : {}) });
    await db.update(orders).set({ status: "OUT_FOR_DELIVERY" }).where(eq(orders.id, placed[0].id));
    return { a, shop, orderId: placed[0].id };
  }
  async function riderDelivers(orderId: string, cod: boolean) {
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id);
    const [job] = await db.insert(deliveryOrders).values({ orderId, deliveryPartnerId: rider.id, status: "PICKED_UP", pickedUpAt: new Date() }).returning();
    await markDelivered(job.id, { id: riderUser.id, role: "DELIVERY_PARTNER" }, undefined, cod);
    return rider;
  }
  const feeRow = async (orderId: string) => (await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, orderId)))[0];
  const snapOf = async (orderId: string) => (await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, orderId)))[0];

  it("a rider marking the order delivered books the shop's share, and pays the rider once", async () => {
    const { shop, orderId } = await place("WALLET");
    await riderDelivers(orderId, false);
    const earnings = await db.select().from(deliveryPartnerEarnings);
    expect(earnings).toHaveLength(1);
    const actual = earnings[0].totalPaise;
    expect(actual).toBeGreaterThan(4000);
    expect(await feeRow(orderId)).toMatchObject({ deliveredBy: "GOKESARI_RIDER", actualDeliveryCostPaise: actual, shopSharePaise: actual - 4000 });
    const snap = await snapOf(orderId);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(10_000 - snap.commissionPaise - (actual - 4000));
  });

  it("COD by a rider, shop wallet off: the share still comes off the settlement", async () => {
    const { shop, orderId } = await place("COD");
    await riderDelivers(orderId, true);
    const fee = await feeRow(orderId);
    expect(fee.shopSharePaise).toBeGreaterThan(0);
    const snap = await snapOf(orderId);
    expect(snap.shopDeliveryChargePaise).toBe(0);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(10_000 - snap.commissionPaise - fee.shopSharePaise!);
  });

  it("COD by a rider, shop wallet on: the share comes from the wallet, once, instead of the old charge", async () => {
    const { shop, orderId } = await place("COD", true);
    await riderDelivers(orderId, true);
    const fee = await feeRow(orderId);
    const snap = await snapOf(orderId);
    expect(snap.shopDeliveryChargePaise).toBe(fee.shopSharePaise);
    expect(await getShopWalletBalance(shop.id)).toBe(100_000 - snap.commissionPaise - fee.shopSharePaise!);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(10_000);
  });

  it("COD delivered by the shop: after handing over the cash it keeps its goods money and the delivery fee", async () => {
    const { a, shop, orderId } = await place("COD");
    await updateOrderStatus(orderId, "DELIVERED", a);
    expect(await feeRow(orderId)).toMatchObject({ deliveredBy: "SHOP", shopSharePaise: 0 });
    const snap = await snapOf(orderId);
    // Holds ₹145 in cash and owes GoKesari the commission and the ₹5 platform fee only.
    expect(14_500 + (await getShopPendingPayable(shop.id)).netPaise).toBe(10_000 - snap.commissionPaise + 4000);
  });

  it("a courier trip with no fee on record gives the shop neither the fee nor a share", async () => {
    const { a, orderId } = await place("WALLET");
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    await db.insert(deliveryBookings).values({ orderId, shopId: o.shopId, channel: "EXTERNAL", status: "DELIVERED", idempotencyKey: `dg-courier-${orderId}` });
    await updateOrderStatus(orderId, "DELIVERED", a);
    expect(await feeRow(orderId)).toMatchObject({ deliveredBy: "COURIER", actualDeliveryCostPaise: null, shopSharePaise: 0, gokesariDeliveryMarginPaise: 0 });
    expect(await deliveryAdjustment(orderId)).toBeUndefined();
  });

  it("statement and admin report show a rider delivery; the platform keeps commission + platform fee", async () => {
    const { shop, orderId } = await place("WALLET");
    await riderDelivers(orderId, false);
    const fee = await feeRow(orderId);
    const [line] = await listOrderFinancialsForShop(shop.id, 5);
    expect(line.delivery).toMatchObject({ customerDeliveryFeePaise: 4000, platformFeePaise: 500, shopSharePaise: fee.shopSharePaise, deliveredBy: "GOKESARI_RIDER" });
    const summary = await getFinanceSummary(day(-1), day(2));
    expect(summary).toMatchObject({ platformFeePaise: 500, shopDeliverySharePaise: fee.shopSharePaise, deliveryFeesToShopsPaise: 0, deliveryMarginPaise: 0, courierCostPaise: 0 });
    expect(summary.platformNetPaise).toBe((await snapOf(orderId)).commissionPaise + 500);
  });

  it("admin report, COD by the shop: its delivery fee is not platform revenue", async () => {
    const { a, orderId } = await place("COD");
    await updateOrderStatus(orderId, "DELIVERED", a);
    const summary = await getFinanceSummary(day(-1), day(2));
    expect(summary).toMatchObject({ platformFeePaise: 500, deliveryFeesToShopsPaise: 4000 });
    expect(summary.platformNetPaise).toBe((await snapOf(orderId)).commissionPaise + 500);
  });

  it("the invoice names the platform fee as GoKesari's, outside the shop's total", async () => {
    const { a, orderId } = await place("WALLET");
    await updateOrderStatus(orderId, "DELIVERED", a);
    const invoice = await issueInvoiceForOrder(orderId, undefined, { force: true });
    const snapshot = invoice!.snapshot as unknown as InvoiceSnapshot;
    expect(snapshot.payment.platformFeePaise).toBe(500);
    expect(snapshot.totals.totalPaise).toBe(10_000);
    expect(JSON.stringify(invoiceTextLines(snapshot))).toContain("Platform fee (charged by GoKesari");
  });
});

/* ------------------------------------------------------------ fee by order value (owner 16-Dec-2026) */

describe("fee by order value", () => {
  const SLABS = { customerFlatFeePaise: 4000, smallOrderMaxPaise: 19_900, shopCapBp: null };
  beforeEach(async () => {
    await db.update(deliveryGroups).set({ ...SLABS, freeAbovePaise: 100_000 });
    await db.update(deliveryGroups).set({ freeAbovePaise: 50_000 }).where(eq(deliveryGroups.id, "FOOD_CLOUD"));
  });

  /** A cart worth exactly `paise`, and an address the trip can be priced to. */
  async function cartOf(type: ShopTypeKey, paise: number) {
    const a = await admin();
    await turnOn(a);
    const s = await setup(type);
    await db.update(shopProducts).set({ onlinePricePaise: paise }).where(eq(shopProducts.id, s.sp.id));
    await addToCart(s.customer.id, s.sp.id, 1);
    const addressId = await deliveryAddressId(s.customer.id);
    // Rider pay ₹30 + ₹10 a km, and both places on the map.
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 3000, perKmFeePaise: 1000, isActive: true });
    await db.update(shops).set({ latitude: "18.5500", longitude: "73.9400" }).where(eq(shops.id, s.shop.id));
    await db.update(addresses).set({ latitude: "18.5600", longitude: "73.9500" }).where(eq(addresses.id, addressId));
    const address = (await db.select().from(addresses).where(eq(addresses.id, addressId)))[0];
    const drop = { latitude: Number(address.latitude), longitude: Number(address.longitude), pincode: address.pincode };
    return { ...s, a, addressId, drop };
  }

  it.each([
    ["GROCERY_KIRANA", 19_901, 4000],
    ["GROCERY_KIRANA", 100_000, 4000],
    ["GROCERY_KIRANA", 100_001, 0],
    ["GIFT_SHOP", 100_001, 0],
    ["BAKERY", 19_901, 4000],
    ["BAKERY", 50_000, 4000],
    ["BAKERY", 50_001, 0],
  ] as [ShopTypeKey, number, number][])("%s with items of %i paise: the customer pays %i for delivery, plus the platform fee", async (type, items, fee) => {
    const { customer, addressId, drop } = await cartOf(type, items);
    const cart = await getCart(customer.id, { drop });
    expect(cart.groups[0]).toMatchObject({ deliveryFeePaise: fee, platformFeePaise: 500, totalPaise: items + fee + 500 });
    const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: `slab-${type}-${items}`, expectedCartTotalPaise: cart.grandTotalPaise });
    expect(placed[0]).toMatchObject({ deliveryFeePaise: fee, totalPaise: items + fee + 500 });
    const [row] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, placed[0].id));
    expect(row).toMatchObject({ feeSlab: fee === 0 ? "FREE" : "FLAT", quotedCostPaise: null });
  });

  it("up to ₹199 the customer pays the actual cost: shown once the place is known, then charged exactly", async () => {
    const { customer, shop, addressId, drop } = await cartOf("GROCERY_KIRANA", 19_900);
    const before = await getCart(customer.id);
    expect(before.groups[0]).toMatchObject({ deliveryFeePaise: 0, deliveryFeePending: true });
    const cost = await estimateDeliveryCost(shop.id, drop, 19_900);
    expect(cost).toBeGreaterThan(0);
    const cart = await getCart(customer.id, { drop });
    expect(cart.groups[0].deliveryFeePending).toBeUndefined();
    expect(cart.groups[0].deliveryFeePaise).toBe(cost);
    // Every other look at the cart keeps that price without asking again.
    expect((await getCart(customer.id)).grandTotalPaise).toBe(cart.grandTotalPaise);
    const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: "slab-actual-1", expectedCartTotalPaise: cart.grandTotalPaise });
    expect(placed[0].totalPaise).toBe(19_900 + cost! + 500);
    const [row] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, placed[0].id));
    expect(row).toMatchObject({ feeSlab: "ACTUAL", quotedCostPaise: cost, customerDeliveryFeePaise: cost });
  });

  it("with partners first, the price is the live quote of the partner that would be booked, asked once per place", async () => {
    const { customer, shop, a, addressId, drop } = await cartOf("GROCERY_KIRANA", 10_000);
    await db.insert(featureFlags).values({ key: "hdms_enabled", enabled: true }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled: true } });
    clearFeatureFlagCache();
    await setRule("deliveryAllocation", { channelOrder: ["SHOP_RIDER", "EXTERNAL"], quoteTimeoutMs: 800 }, a);
    clearRuleCache();
    await db.execute(sql`DELETE FROM delivery_providers`);
    await db.execute(sql`DELETE FROM delivery_zones`);
    await db.insert(deliveryZones).values({ code: "PUN-FEES", name: "Fees zone", city: "Pune", centerLat: "18.55", centerLng: "73.94", radiusM: 3000 });
    await db.insert(deliveryProviders).values({ code: "MOCK", name: "Sandbox simulator", enabled: true, priority: 10, timeoutMs: 800, capabilities: { integrated: true, maxDistanceKm: 20, maxWeightKg: 25, refrigerated: true, sandboxOnly: true } });
    resetMock();
    try {
      const own = await ownRiderCostPaise(shop, 1.5, 10_000, null);
      const fee = (await getCart(customer.id, { drop })).groups[0].deliveryFeePaise;
      expect(fee).toBeGreaterThan(3000);
      expect(fee).not.toBe(own);
      setMockBehaviour({ unavailableOn: "quote" }); // the partner is down now: the locked price still stands
      expect((await getCart(customer.id, { drop })).groups[0].deliveryFeePaise).toBe(fee);
      const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: "slab-partner-1" });
      expect(placed[0].deliveryFeePaise).toBe(fee);
    } finally {
      resetMock();
      await db.execute(sql`DELETE FROM delivery_providers`);
      await db.execute(sql`DELETE FROM delivery_zones`);
      await db.update(featureFlags).set({ enabled: false }).where(eq(featureFlags.key, "hdms_enabled"));
      clearFeatureFlagCache();
    }
  });

  it("another address gets its own price; no map point is never guessed: the order asks for the location, pickup needs none", async () => {
    const { customer, drop, addressId } = await cartOf("GROCERY_KIRANA", 10_000);
    const near = (await getCart(customer.id, { drop })).groups[0].deliveryFeePaise;
    const far = (await getCart(customer.id, { drop: { ...drop, latitude: drop.latitude + 0.09 } })).groups[0].deliveryFeePaise;
    expect(far).toBeGreaterThan(near);
    // Owner, 23-Dec-2026: no flat ₹40 for an address without a map point — the fee stays pending.
    const noPoint = (await getCart(customer.id, { drop: { latitude: null, longitude: null, pincode: "411014" } })).groups[0];
    expect(noPoint.deliveryFeePending).toBe(true);
    expect(noPoint.deliveryFeePaise).toBe(0);
    // Checkout to an address without a map point is refused, nothing is ordered…
    await db.update(addresses).set({ latitude: null, longitude: null }).where(eq(addresses.id, addressId));
    await db.delete(cartFeeQuotes).where(eq(cartFeeQuotes.userId, customer.id));
    await expect(checkout({ userId: customer.id, addressId, requestId: "slab-nopoint-1" })).rejects.toThrow(/no map location/);
    expect(await db.select().from(orders)).toHaveLength(0);
    // …and pickup at the shop needs no point.
    const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: "slab-nopoint-2", pickupAtShop: true });
    expect(placed).toHaveLength(1);
  });

  it("the fee follows the cart's value while the quote is locked, by the slabs that were locked", async () => {
    const { customer, sp, a, drop } = await cartOf("GROCERY_KIRANA", 15_000);
    await getCart(customer.id, { drop });
    await updateGroup("DAILY_NEEDS", { customerFlatFeePaise: 9000, freeAbovePaise: 25_000 }, a);
    await addToCart(customer.id, sp.id, 1); // ₹300
    expect((await getCart(customer.id, { drop })).groups[0].deliveryFeePaise).toBe(4000);
  });

  it("a total that is not the one on the customer's screen is refused, and nothing is ordered", async () => {
    const { customer, addressId } = await cartOf("GROCERY_KIRANA", 10_000);
    const seen = await getCart(customer.id); // no place yet: delivery not in the total
    await expect(checkout({ userId: customer.id, addressId, requestId: "slab-seen-1", expectedCartTotalPaise: seen.grandTotalPaise })).rejects.toThrow(/total is now/);
    expect(await db.select().from(orders)).toHaveLength(0);
  });

  it("pickup pays no delivery whatever the value, and is never asked for a trip price", async () => {
    const { customer } = await cartOf("GROCERY_KIRANA", 10_000);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: null, pickupAtShop: true, requestId: "slab-pickup-1" });
    expect(placed[0]).toMatchObject({ deliveryFeePaise: 0, totalPaise: 10_500 });
  });

  it("who pays the trip at delivery: small order → only a dearer trip's extra, middle → the rest, large → all of it", async () => {
    for (const [items, cost, share, margin] of [
      [10_000, 9000, 0, null],
      [30_000, 5500, 1500, 0],
      [120_000, 5500, 5500, 0],
    ] as [number, number, number, number | null][]) {
      const { customer, shop, addressId } = await cartOf("GROCERY_KIRANA", items);
      const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: `slab-settle-${items}`, paymentMethod: "WALLET" });
      const id = placed[0].id;
      await db.insert(deliveryBookings).values({ orderId: id, shopId: shop.id, channel: "EXTERNAL", status: "DELIVERED", quotedFeePaise: cost, finalFeePaise: cost, idempotencyKey: `slab-${id}` });
      await db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, id));
      await recordOrderFinancials(id);
      const [row] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, id));
      // Small order (margin null): the customer paid the quoted trip; owner 23-Dec-2026, a dearer trip's extra is the shop's.
      const expectShare = margin == null ? Math.max(0, cost - row.customerDeliveryFeePaise) : share;
      expect(row).toMatchObject({ actualDeliveryCostPaise: cost, shopSharePaise: expectShare, gokesariDeliveryMarginPaise: margin ?? Math.max(0, row.customerDeliveryFeePaise - cost) });
      expect((await deliveryAdjustment(id))?.amountPaise ?? 0).toBe(expectShare === 0 ? 0 : -expectShare);
    }
  });

  it("admin: free delivery cannot start at or below the actual-cost limit; a step can be switched off", async () => {
    const a = await admin();
    await expect(updateGroup("DAILY_NEEDS", { freeAbovePaise: 19_900 }, a)).rejects.toThrow(/above the actual-cost limit/);
    expect(await updateGroup("DAILY_NEEDS", { smallOrderMaxPaise: null, freeAbovePaise: null }, a)).toMatchObject({ smallOrderMaxPaise: null, freeAbovePaise: null });
  });
});

/* ------------------------------------------------------------ GST on the delivery fee, from the shop (owner 17-Dec-2026) */

describe("delivery GST recovered from the shop", () => {
  const flag = async (key: "billing_v2" | "delivery_9_5", enabled: boolean) => {
    await db.insert(featureFlags).values({ key, enabled }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled } });
    clearFeatureFlagCache();
  };
  beforeEach(async () => {
    await db.update(deliveryGroups).set({ customerFlatFeePaise: 4000, smallOrderMaxPaise: 19_900, freeAbovePaise: 100_000 });
    await flag("billing_v2", true);
    await flag("delivery_9_5", true);
  });
  afterEach(async () => {
    await flag("billing_v2", false);
    await flag("delivery_9_5", false);
  });

  /** An order of `items` paise placed under the rule, with both places on the map. */
  async function place(items: number, opts: { recover?: boolean; cod?: boolean; wallet?: number; far?: boolean } = {}) {
    const a = await admin();
    await turnOn(a, { recoverDeliveryGst: opts.recover ?? true });
    if (opts.wallet != null) {
      await setRule("shopWallet", { enabled: true, minBalancePaise: 0, lowBalanceThresholdPaise: 0 }, a);
      clearRuleCache();
    }
    const s = await setup("GROCERY_KIRANA");
    await db.update(shopProducts).set({ onlinePricePaise: items }).where(eq(shopProducts.id, s.sp.id));
    // What a rider earns for the trip (₹70). Quotes before delivery use the default pay plan: ₹20 + ₹8 a km.
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 7000, perKmFeePaise: 0, isActive: true });
    await db.update(shops).set({ latitude: "18.5500", longitude: "73.9400", codEnabled: true }).where(eq(shops.id, s.shop.id));
    if (opts.wallet) await applyShopWalletEntry({ shopId: s.shop.id, type: "TOP_UP", amountPaise: opts.wallet, reason: "test", idempotencyKey: `gst-top-${s.shop.id}` });
    await addToCart(s.customer.id, s.sp.id, 1);
    const addressId = await deliveryAddressId(s.customer.id);
    await db.update(addresses).set({ latitude: opts.far ? "18.5900" : "18.5600", longitude: "73.9500" }).where(eq(addresses.id, addressId));
    const { orders: placed } = await checkout({ userId: s.customer.id, addressId, requestId: `gst-${s.shop.id}`, ...(opts.cod ? { paymentMethod: "COD" as const } : {}) });
    return { ...s, a, order: placed[0] };
  }
  /** Delivered by a courier whose trip cost `cost`. */
  async function courierDelivers(order: { id: string; shopId: string }, cost: number) {
    await db.insert(deliveryBookings).values({ orderId: order.id, shopId: order.shopId, channel: "EXTERNAL", status: "DELIVERED", quotedFeePaise: cost, finalFeePaise: cost, idempotencyKey: `gst-${order.id}` });
    await db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, order.id));
    await recordOrderFinancials(order.id);
  }
  const feeRow = async (id: string) => (await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, id)))[0];
  const gstOwed = async (id: string) => (await db.select().from(orderMoneyFlows).where(eq(orderMoneyFlows.orderId, id)))[0]?.deliveryGstPaise;

  it("₹500 order, ₹70 trip: the shop pays ₹30 + ₹1.90 GST, the customer still ₹40", async () => {
    const { shop, order } = await place(50_000);
    expect(order.deliveryFeePaise).toBe(4000);
    await courierDelivers(order, 7000);
    expect(await gstOwed(order.id)).toBe(190); // 5% inside ₹40
    expect(await feeRow(order.id)).toMatchObject({ shopSharePaise: 3000, deliveryGstPaise: 190, shopDeliveryGstPaise: 190, gokesariDeliveryMarginPaise: 0 });
    const adj = await deliveryAdjustment(order.id);
    expect(adj).toMatchObject({ amountPaise: -3190 });
    expect(adj.reason).toContain("GST");
    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, order.id));
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(50_000 - snap.commissionPaise - 3190);
    // The GST is the government's: GoKesari's own net is the commission and the platform fee.
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    expect(await getFinanceSummary(day(-1), day(2))).toMatchObject({ shopDeliveryGstPaise: 190, platformNetPaise: snap.commissionPaise + 500 });
  });

  it("setting off: exactly as before", async () => {
    const { order } = await place(50_000, { recover: false });
    await courierDelivers(order, 7000);
    expect(await feeRow(order.id)).toMatchObject({ shopSharePaise: 3000, deliveryGstPaise: null, shopDeliveryGstPaise: null });
    expect((await deliveryAdjustment(order.id)).amountPaise).toBe(-3000);
  });

  it.each(["billing_v2", "delivery_9_5"] as const)("%s off: GoKesari owes no GST, so none is taken", async (key) => {
    await flag(key, false);
    const { order } = await place(50_000);
    await courierDelivers(order, 7000);
    expect(await feeRow(order.id)).toMatchObject({ deliveryGstPaise: 0, shopDeliveryGstPaise: 0 });
    expect((await deliveryAdjustment(order.id)).amountPaise).toBe(-3000);
  });

  it("a GST-registered rider pays his own GST: none is taken from the shop", async () => {
    const { order } = await place(50_000);
    await db.update(orders).set({ status: "OUT_FOR_DELIVERY" }).where(eq(orders.id, order.id));
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id);
    await db.update(deliveryPartners).set({ gstRegistered: true }).where(eq(deliveryPartners.id, rider.id));
    const [job] = await db.insert(deliveryOrders).values({ orderId: order.id, deliveryPartnerId: rider.id, status: "PICKED_UP", pickedUpAt: new Date() }).returning();
    await markDelivered(job.id, { id: riderUser.id, role: "DELIVERY_PARTNER" });
    const fee = await feeRow(order.id);
    expect(fee).toMatchObject({ deliveredBy: "GOKESARI_RIDER", deliveryGstPaise: 0, shopDeliveryGstPaise: 0 });
    expect((await deliveryAdjustment(order.id)).amountPaise).toBe(-fee.shopSharePaise!);
  });

  it("free delivery: no fee, so no GST on it; the shop delivering itself pays none", async () => {
    const free = await place(120_000);
    await courierDelivers(free.order, 7000);
    expect(await feeRow(free.order.id)).toMatchObject({ shopSharePaise: 7000, deliveryGstPaise: 0, shopDeliveryGstPaise: 0 });
    const own = await place(50_000);
    await db.update(orders).set({ status: "OUT_FOR_DELIVERY" }).where(eq(orders.id, own.order.id));
    await updateOrderStatus(own.order.id, "DELIVERED", own.a);
    expect(await feeRow(own.order.id)).toMatchObject({ deliveredBy: "SHOP", deliveryGstPaise: 0, shopDeliveryGstPaise: 0 });
    expect((await deliveryAdjustment(own.order.id)).amountPaise).toBe(4000);
  });

  it("small order: the customer's price has the GST in it, and the shop pays nothing", async () => {
    const { order } = await place(10_000);
    expect(order.deliveryFeePaise).toBe(3780); // the default rider plan's ₹36 for this trip + 5%
    await courierDelivers(order, 3600);
    expect(await gstOwed(order.id)).toBe(180);
    expect(await feeRow(order.id)).toMatchObject({ shopSharePaise: 0, deliveryGstPaise: 180, shopDeliveryGstPaise: 0, gokesariDeliveryMarginPaise: 0 });
    expect(await deliveryAdjustment(order.id)).toBeUndefined();
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, order.id));
    expect((await getFinanceSummary(day(-1), day(2))).platformNetPaise).toBe(snap.commissionPaise + 500);
  });

  it("COD with the shop wallet: share and GST leave the wallet once; the net is the same", async () => {
    const { shop, order } = await place(50_000, { cod: true, wallet: 100_000 });
    await db.update(orders).set({ status: "OUT_FOR_DELIVERY" }).where(eq(orders.id, order.id));
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id);
    const [job] = await db.insert(deliveryOrders).values({ orderId: order.id, deliveryPartnerId: rider.id, status: "PICKED_UP", pickedUpAt: new Date() }).returning();
    await markDelivered(job.id, { id: riderUser.id, role: "DELIVERY_PARTNER" }, undefined, true);
    const fee = await feeRow(order.id);
    expect(fee.shopDeliveryGstPaise).toBe(190);
    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, order.id));
    expect(snap.shopDeliveryChargePaise).toBe(fee.shopSharePaise! + 190);
    expect(await getShopWalletBalance(shop.id)).toBe(100_000 - snap.commissionPaise - fee.shopSharePaise! - 190);
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    expect((await getFinanceSummary(day(-1), day(2))).platformNetPaise).toBe(snap.commissionPaise + 500);
  });

  it("the shop sees the GST before it chooses", async () => {
    const { order } = await place(50_000, { far: true });
    const view = (await getShopDeliveryChoices(order.id))!;
    expect(view.actualCostPaise).toBeGreaterThan(4000);
    const g = view.choices.find((c) => c.option === "GOKESARI_DELIVERY")!;
    expect(g.shopPaysPaise).toBe(view.actualCostPaise! - 4000 + 190);
    expect(g.label).toContain("+ GST on delivery ₹1.90 = you pay");
  });
});

/* ------------------------------------------------------------ delivery by distance with a shop share (owner 23-Dec-2026) */

describe("delivery by distance, shop pays up to its share, platform fee ₹5 flat", () => {
  beforeEach(async () => {
    await db.update(deliveryGroups).set({ customerFlatFeePaise: 4000, smallOrderMaxPaise: 19_999, freeAbovePaise: null, shopCapBp: 500 });
    await db.update(deliveryGroups).set({ shopCapBp: 1500 }).where(eq(deliveryGroups.id, "FOOD_CLOUD"));
  });

  // Owner 23-Dec-2026 (second brief): ₹5 flat to every customer; the rule may still set a %, then the higher applies.
  async function cartOf(type: ShopTypeKey, paise: number, platformFeeBp = 0) {
    const a = await admin();
    await turnOn(a, { platformFeeBp });
    const s = await setup(type);
    await db.update(shopProducts).set({ onlinePricePaise: paise }).where(eq(shopProducts.id, s.sp.id));
    await addToCart(s.customer.id, s.sp.id, 1);
    const addressId = await deliveryAddressId(s.customer.id);
    // Rider pay ₹30 + ₹10 a km, both places on the map: the trip costs the same for every test.
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 3000, perKmFeePaise: 1000, isActive: true });
    await db.update(shops).set({ latitude: "18.5500", longitude: "73.9400" }).where(eq(shops.id, s.shop.id));
    await db.update(addresses).set({ latitude: "18.5750", longitude: "73.9600" }).where(eq(addresses.id, addressId));
    const drop = { latitude: 18.575, longitude: 73.96, pincode: "411014" };
    const trip = (await estimateDeliveryCost(s.shop.id, drop, paise))!;
    return { ...s, a, addressId, drop, trip };
  }

  it.each([
    // [shop type, items, shop's % in basis points (null = small order), platform fee]
    ["GROCERY_KIRANA", 19_999, null, 500],
    ["GROCERY_KIRANA", 20_000, 500, 500],
    ["GROCERY_KIRANA", 100_000, 500, 500],
    ["SUPERMARKET", 300_000, 500, 500],
    ["RESTAURANT", 19_999, null, 500],
    ["RESTAURANT", 20_000, 1500, 500],
    ["BAKERY", 40_000, 1500, 500],
    ["GIFT_SHOP", 50_000, 500, 500],
  ] as [ShopTypeKey, number, number | null, number][])("%s, items %i paise: customer pays the trip less the shop's %s bp, platform fee %i", async (type, items, capBp, platform) => {
    const { customer, addressId, drop, trip } = await cartOf(type, items);
    expect(trip).toBeGreaterThan(0);
    const cap = capBp == null ? 0 : Math.round((items * capBp) / 10_000);
    const fee = Math.max(0, trip - cap);
    const cart = await getCart(customer.id, { drop });
    expect(cart.groups[0]).toMatchObject({ deliveryFeePaise: fee, platformFeePaise: platform, totalPaise: items + fee + platform });
    const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: `share-${type}-${items}`, expectedCartTotalPaise: cart.grandTotalPaise });
    expect(placed[0]).toMatchObject({ deliveryFeePaise: fee, totalPaise: items + fee + platform });
    const [row] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, placed[0].id));
    expect(row).toMatchObject({ feeSlab: capBp == null ? "ACTUAL" : "SHARED", quotedCostPaise: trip, shopCapPaise: capBp == null ? null : cap, platformFeePaise: platform });
  });

  it("pickup pays no delivery but the ₹5 platform fee", async () => {
    const { customer } = await cartOf("GROCERY_KIRANA", 60_000);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: null, pickupAtShop: true, requestId: "share-pickup" });
    expect(placed[0]).toMatchObject({ deliveryFeePaise: 0, totalPaise: 60_000 + 500 });
  });

  it("if the rule sets a % too, the customer pays the higher of ₹5 and that %", async () => {
    const { customer } = await cartOf("GROCERY_KIRANA", 100_000, 200);
    const { orders: placed } = await checkout({ userId: customer.id, addressId: null, pickupAtShop: true, requestId: "share-pickup-bp" });
    expect(placed[0]).toMatchObject({ deliveryFeePaise: 0, totalPaise: 100_000 + 2000 });
  });

  it("the shop's daily e-mail: each order's value, delivery collected / paid, platform charges and what it receives; none on a quiet day", async () => {
    const { customer, shop, addressId, trip } = await cartOf("GROCERY_KIRANA", 30_000);
    const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: "share-daily", paymentMethod: "WALLET" });
    const id = placed[0].id;
    await db.insert(deliveryBookings).values({ orderId: id, shopId: shop.id, channel: "EXTERNAL", status: "DELIVERED", quotedFeePaise: trip, finalFeePaise: trip, idempotencyKey: `daily-${id}` });
    await db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, id));
    await recordOrderFinancials(id);
    const [f] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, id));
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const st = (await shopDayStatement(shop.id, today))!;
    expect(st.orders).toEqual([
      expect.objectContaining({ orderNumber: placed[0].orderNumber, goodsPaise: 30_000, deliveryCollectedPaise: trip - 1500, deliveryGetPaise: 0, deliveryPayPaise: 1500, platformChargesPaise: f.commissionPaise, netPaise: 30_000 - f.commissionPaise - 1500 }),
    ]);
    const mail = renderShopDayEmail(st, "https://test.gokesari.com/shop/finance");
    expect(mail.subject).toContain("1 order");
    expect(mail.html).toContain(placed[0].orderNumber);
    expect(mail.text).toContain("refund");
    // Rule off: nothing is sent. On: tomorrow morning one e-mail for this shop; a day without orders sends none.
    const tomorrowMorning = new Date(Date.now() + 24 * 3_600_000);
    expect(await sendShopDailyStatements(tomorrowMorning)).toMatchObject({ skipped: expect.any(String) });
    await turnOn(await admin(), { shopDailyEmail: true });
    expect(await sendShopDailyStatements(tomorrowMorning)).toMatchObject({ sent: 1 });
    expect(await sendShopDailyStatements(new Date(Date.now() + 3 * 24 * 3_600_000))).toMatchObject({ sent: 0 });
  });

  it("at delivery the shop pays the trip less what the customer paid, including a dearer trip's extra (owner 23-Dec-2026)", async () => {
    // ₹300 of groceries: the shop's limit is ₹15.
    for (const [extra, share] of [
      [0, 1500], // the trip costs what was quoted: the shop pays its ₹15
      [2000, 3500], // ₹20 dearer: its ₹15 plus the ₹20 gap (the customer's price never changes)
      [-1000, 500], // ₹10 cheaper: the shop pays only what is left above the customer's part
      [-3000, 0], // ₹30 cheaper: the customer's part covers it, the shop pays nothing
    ] as [number, number][]) {
      const { customer, shop, addressId, trip } = await cartOf("GROCERY_KIRANA", 30_000);
      const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: `share-settle-${extra}`, paymentMethod: "WALLET" });
      const id = placed[0].id;
      const cost = trip + extra;
      await db.insert(deliveryBookings).values({ orderId: id, shopId: shop.id, channel: "EXTERNAL", status: "DELIVERED", quotedFeePaise: cost, finalFeePaise: cost, idempotencyKey: `share-${id}` });
      await db.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, id));
      await recordOrderFinancials(id);
      const [row] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, id));
      expect(row).toMatchObject({ actualDeliveryCostPaise: cost, shopSharePaise: share, gokesariDeliveryMarginPaise: row.customerDeliveryFeePaise + share - cost });
      expect((await deliveryAdjustment(id))?.amountPaise ?? 0).toBe(share === 0 ? 0 : -share);
    }
  });

  it("the shop sees its share and its limit before choosing GoKesari delivery", async () => {
    const { customer, addressId } = await cartOf("BAKERY", 30_000); // limit 15% = ₹45
    const { orders: placed } = await checkout({ userId: customer.id, addressId, requestId: "share-choice" });
    await db.update(orders).set({ deliveryAddressSnapshot: { line1: "x", city: "Pune", pincode: "411014", latitude: "18.5750", longitude: "73.9600" } }).where(eq(orders.id, placed[0].id));
    const view = (await getShopDeliveryChoices(placed[0].id))!;
    const g = view.choices.find((c) => c.option === "GOKESARI_DELIVERY")!;
    expect(g.shopPaysPaise).toBeLessThanOrEqual(4500);
    expect(g.label).toContain("(your limit ₹45)");
  });

  it("admin: the shop's share is 0–100% and logged", async () => {
    const a = await admin();
    await expect(updateGroup("FOOD_CLOUD", { shopCapBp: 10_001 }, a)).rejects.toThrow(/between 0% and 100%/);
    expect(await updateGroup("FOOD_CLOUD", { shopCapBp: 1200 }, a)).toMatchObject({ shopCapBp: 1200 });
    const [log] = await db.select().from(auditLogs).where(eq(auditLogs.entityId, "FOOD_CLOUD"));
    expect(describeGroupChange(log.previousValue, log.newValue, new Map())).toBe("shop pays up to 15% → 12%");
  });
});
