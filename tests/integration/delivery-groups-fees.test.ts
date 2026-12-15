/**
 * Delivery groups + platform fee + locked quote + delivery settlement (docs/delivery-groups-2026-12).
 */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { auditLogs, cartFeeQuotes, deliveryEarningsConfig, deliveryGroups, deliveryOrders, deliveryPartnerEarnings, orderDeliveryFees, orderFinancials, orders, shops } from "@/server/db/schema";
import { addToCart, getCart } from "@/server/services/cart";
import {
  listUnmappedShops,
  mapShopType,
  resolveGroupForShop,
  setShopOverride,
  updateGroup,
} from "@/server/services/delivery-groups";
import { applyShopWalletEntry } from "@/server/services/shop-wallet";
import { getShopDeliveryChoices } from "@/server/services/delivery-fee-choices";
import { recordOrderFinancials } from "@/server/services/finance";
import { planFulfilment } from "@/server/services/fulfilment-options";
import { checkout } from "@/server/services/orders";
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
  // The groups' fees may have been edited by an earlier test: back to the seeded placeholders.
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 4000 }).where(eq(deliveryGroups.id, "DAILY_NEEDS"));
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 2500 }).where(eq(deliveryGroups.id, "FOOD_CLOUD"));
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 3000 }).where(eq(deliveryGroups.id, "SPECIALITY"));
});

async function admin() {
  const a = await createUser({ role: "ADMIN" });
  return { id: a.id, role: "ADMIN" as const };
}
const turnOn = async (a: { id: string; role: "ADMIN" }, extra: Record<string, unknown> = {}) => {
  await setRule("deliveryFees", { enabled: true, platformFeePaise: 500, quoteLockMinutes: 15, ...extra }, a);
  clearRuleCache();
};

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
    await turnOn(a);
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
    // payable = goods − commission (on ₹100 only) + the ₹40 fee
    expect(snap.shopPayablePaise).toBe(10_000 - snap.commissionPaise + 4000);
    expect(shop.id).toBe(snap.shopId);

    // A second DELIVERED books nothing more.
    await recordOrderFinancials(placed[0].id);
    const [again] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, placed[0].id));
    expect(again.shopPayablePaise).toBe(snap.shopPayablePaise);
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
    return { fee, snap };
  }

  it("actual ₹70 > fee ₹40: share ₹30 comes out of the shop's settlement", async () => {
    const { fee, snap } = await delivered(7000);
    expect(fee).toMatchObject({ fulfilmentOption: "GOKESARI_DELIVERY", deliveredBy: "GOKESARI_RIDER", actualDeliveryCostPaise: 7000, shopSharePaise: 3000, gokesariDeliveryMarginPaise: 0 });
    expect(snap.shopPayablePaise).toBe(10_000 - snap.commissionPaise - 3000);
    expect(snap.shopDeliveryChargePaise).toBe(0);
  });

  it("actual ₹30 < fee ₹40: no share, ₹10 stays with GoKesari", async () => {
    const { fee, snap } = await delivered(3000);
    expect(fee).toMatchObject({ shopSharePaise: 0, gokesariDeliveryMarginPaise: 1000 });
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
