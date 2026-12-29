/**
 * "Return delivery fee" button (docs/delivery-groups-2026-12, owner 23-Dec-2026): the shop that delivered an order
 * itself gives the customer's delivery fee back; GoKesari refunds the customer and the shop's payout gives it up.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { deliveryEarningsConfig, deliveryGroups, deliveryOrders, financialAdjustments, orderFinancials, orders, shopProducts, shops, wallets } from "@/server/db/schema";
import { markDelivered } from "@/server/services/delivery-assignment";
import { deliveryFeeReturnStates, listDeliveryFeeReturns, returnDeliveryFee, returnedDeliveryFees } from "@/server/services/delivery-fee-return";
import { addToCart } from "@/server/services/cart";
import { getShopPendingPayable } from "@/server/services/finance";
import { checkout, updateOrderStatus } from "@/server/services/orders";
import { clearRuleCache, setRule } from "@/server/services/settings";
import { renderShopDayEmail, shopDayStatement } from "@/server/services/shop-daily-statement";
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

beforeEach(async () => {
  await resetDatabase();
  await db.update(deliveryGroups).set({ customerFlatFeePaise: 4000, smallOrderMaxPaise: null, freeAbovePaise: null, shopCapBp: null }).where(eq(deliveryGroups.id, "DAILY_NEEDS"));
});

const walletOf = async (userId: string) => (await db.select().from(wallets).where(eq(wallets.userId, userId)))[0]?.balancePaise ?? 0;

/** A ₹100 order from a grocery (₹40 delivery, ₹5 platform fee), out for delivery. */
async function place(paymentMethod: "WALLET" | "COD", refundOwnDelivery = false) {
  const a = await createUser({ role: "ADMIN" });
  const admin = { id: a.id, role: "ADMIN" as const };
  await setRule("deliveryFees", { enabled: true, platformFeePaise: 500, platformFeeBp: 0, quoteLockMinutes: 15, refundOwnDelivery }, admin);
  clearRuleCache();
  const { user: customer } = await createUserWithWallet({ balancePaise: 1_000_000 });
  const owner = await createUser({ role: "SHOP_OWNER" });
  const cat = await createCategory({ department: "DAIRY", name: "Milk" });
  const product = await createProduct(cat.id, { name: "Item", unit: "piece" });
  const shop = await createShop(owner.id, { name: "Return Shop", shopType: "GROCERY_KIRANA", deliveryFeePaise: 2000 });
  await db.update(shops).set({ codEnabled: true }).where(eq(shops.id, shop.id));
  const sp = await createShopProduct(shop.id, product.id, { onlinePricePaise: 10_000, onlineStock: 50 });
  await addToCart(customer.id, sp.id, 1);
  const { orders: placed } = await checkout({
    userId: customer.id,
    addressId: await deliveryAddressId(customer.id),
    requestId: `dfr-${shop.id}`,
    ...(paymentMethod === "COD" ? { paymentMethod: "COD" as const } : {}),
  });
  await db.update(orders).set({ status: "OUT_FOR_DELIVERY" }).where(eq(orders.id, placed[0].id));
  return { admin, customer, shop, owner: { id: owner.id, role: "SHOP_OWNER" as const }, orderId: placed[0].id };
}

describe("return delivery fee button (automatic refund off): the shop's own delivery", () => {
  it("wallet order: the customer gets ₹40 back, the shop's payout gives up ₹40, once", async () => {
    const { admin, customer, shop, owner, orderId } = await place("WALLET");
    await updateOrderStatus(orderId, "DELIVERED", admin);
    const before = (await getShopPendingPayable(shop.id)).netPaise;
    const walletBefore = await walletOf(customer.id);
    const [o0] = await db.select().from(orders).where(eq(orders.id, orderId));

    const states = await deliveryFeeReturnStates([{ id: orderId, status: "DELIVERED" }]);
    expect(states.get(orderId)).toMatchObject({ feePaise: 4000, returnedPaise: 0, reason: "OK" });

    const result = await returnDeliveryFee(orderId, owner);
    expect(result).toMatchObject({ amountPaise: 4000, repeated: false });
    expect(await walletOf(customer.id)).toBe(walletBefore + 4000);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(before - 4000);
    const [o1] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(o1.totalPaise).toBe(o0.totalPaise - 4000);
    expect(o1.refundedPaise).toBe(o0.refundedPaise + 4000);
    const [adj] = await db.select().from(financialAdjustments).where(eq(financialAdjustments.idempotencyKey, `delivery-fee-return:${orderId}`));
    expect(adj).toMatchObject({ type: "SHOP_ADJUSTMENT", status: "PENDING", amountPaise: -4000, customerRefundPaise: 4000, shopId: shop.id });

    // A second press changes nothing.
    expect(await returnDeliveryFee(orderId, owner)).toMatchObject({ amountPaise: 4000, repeated: true });
    expect(await walletOf(customer.id)).toBe(walletBefore + 4000);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(before - 4000);
    expect((await deliveryFeeReturnStates([{ id: orderId, status: "DELIVERED" }])).get(orderId)).toMatchObject({ returnedPaise: 4000, reason: "ALREADY_RETURNED" });
    expect((await returnedDeliveryFees([orderId])).get(orderId)).toBe(4000);
  });

  it("cash order: the customer gets ₹40 in the wallet, the shop gives it up from its payout", async () => {
    const { admin, customer, shop, owner, orderId } = await place("COD");
    await updateOrderStatus(orderId, "DELIVERED", admin);
    const before = (await getShopPendingPayable(shop.id)).netPaise;
    const walletBefore = await walletOf(customer.id);
    await returnDeliveryFee(orderId, owner);
    expect(await walletOf(customer.id)).toBe(walletBefore + 4000);
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(before - 4000);
  });

  it("the day's e-mail lists the return and takes it off what the shop receives", async () => {
    const { admin, shop, owner, orderId } = await place("WALLET");
    await updateOrderStatus(orderId, "DELIVERED", admin);
    await returnDeliveryFee(orderId, owner);
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10) as `${number}-${number}-${number}`;
    const statement = await shopDayStatement(shop.id, day as never);
    expect(statement?.returns).toHaveLength(1);
    expect(statement!.payablePaise).toBe(statement!.totals.netPaise - 4000);
    const mail = renderShopDayEmail(statement!, "https://example.test/shop/finance");
    expect(mail.text).toContain("Delivery charges refunded to customers");
    expect(mail.html).toContain("−₹40.00");
  });
});

describe("return delivery fee: refused", () => {
  it("before delivery", async () => {
    const { owner, orderId } = await place("WALLET");
    await expect(returnDeliveryFee(orderId, owner)).rejects.toThrow(/once the order is delivered/);
  });

  it("when a GoKesari rider delivered it", async () => {
    const { owner, orderId } = await place("WALLET");
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 7000, perKmFeePaise: 0, isActive: true });
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id);
    const [job] = await db.insert(deliveryOrders).values({ orderId, deliveryPartnerId: rider.id, status: "PICKED_UP", pickedUpAt: new Date() }).returning();
    await markDelivered(job.id, { id: riderUser.id, role: "DELIVERY_PARTNER" }, undefined, false);
    await expect(returnDeliveryFee(orderId, owner)).rejects.toThrow(/delivery you made yourself/);
    expect((await deliveryFeeReturnStates([{ id: orderId, status: "DELIVERED" }])).get(orderId)?.reason).toBe("NOT_OWN_DELIVERY");
  });
});

describe("automatic refund at delivery (refundOwnDelivery, on by default)", () => {
  it("wallet order delivered by the shop: the customer gets the ₹40 delivery charges back at once; the platform fee stays", async () => {
    const { admin, customer, shop, owner, orderId } = await place("WALLET", true);
    const walletBefore = await walletOf(customer.id);
    const [o0] = await db.select().from(orders).where(eq(orders.id, orderId));
    await updateOrderStatus(orderId, "DELIVERED", admin);
    expect(await walletOf(customer.id)).toBe(walletBefore + 4000);
    const [o1] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(o1.totalPaise).toBe(o0.totalPaise - 4000);
    // The shop keeps only goods − commission: the fee credit and its refund cancel out.
    const [snap] = await db.select().from(orderFinancials).where(eq(orderFinancials.orderId, orderId));
    expect((await getShopPendingPayable(shop.id)).netPaise).toBe(10_000 - snap.commissionPaise);
    // The button then only says it was returned; pressing it again changes nothing.
    expect((await deliveryFeeReturnStates([{ id: orderId, status: "DELIVERED" }])).get(orderId)).toMatchObject({ returnedPaise: 4000, reason: "ALREADY_RETURNED" });
    expect(await returnDeliveryFee(orderId, owner)).toMatchObject({ repeated: true });
    expect(await walletOf(customer.id)).toBe(walletBefore + 4000);
  });

  it("cash order delivered by the shop: the ₹40 goes to the customer's wallet", async () => {
    const { admin, customer, orderId } = await place("COD", true);
    const walletBefore = await walletOf(customer.id);
    await updateOrderStatus(orderId, "DELIVERED", admin);
    expect(await walletOf(customer.id)).toBe(walletBefore + 4000);
  });

  it("a GoKesari rider's delivery refunds nothing", async () => {
    const { customer, orderId } = await place("WALLET", true);
    await db.insert(deliveryEarningsConfig).values({ baseFeePaise: 7000, perKmFeePaise: 0, isActive: true });
    const walletBefore = await walletOf(customer.id);
    const riderUser = await createUser({ role: "DELIVERY_PARTNER" });
    const rider = await createDeliveryPartner(riderUser.id);
    const [job] = await db.insert(deliveryOrders).values({ orderId, deliveryPartnerId: rider.id, status: "PICKED_UP", pickedUpAt: new Date() }).returning();
    await markDelivered(job.id, { id: riderUser.id, role: "DELIVERY_PARTNER" }, undefined, false);
    expect(await walletOf(customer.id)).toBe(walletBefore);
    expect((await returnedDeliveryFees([orderId])).has(orderId)).toBe(false);
  });

  it("the cart says so next to the delivery charges, and not when the rule is off", async () => {
    const { admin, customer, shop } = await place("WALLET", true);
    const [sp] = await db.select().from(shopProducts).where(eq(shopProducts.shopId, shop.id));
    await addToCart(customer.id, sp.id, 1);
    const { getCart } = await import("@/server/services/cart");
    expect((await getCart(customer.id)).groups[0].deliveryRefundIfShopDelivers).toBe(true);
    await setRule("deliveryFees", { enabled: true, platformFeePaise: 500, platformFeeBp: 0, quoteLockMinutes: 15, refundOwnDelivery: false }, admin);
    clearRuleCache();
    expect((await getCart(customer.id)).groups[0].deliveryRefundIfShopDelivers).toBeFalsy();
  });
});

describe("tracking of returned delivery fees", () => {
  it("lists each return by order, shop and customer with its wallet entry", async () => {
    const { admin, customer, shop, owner, orderId } = await place("WALLET");
    await updateOrderStatus(orderId, "DELIVERED", admin);
    await returnDeliveryFee(orderId, owner);
    const [row] = await listDeliveryFeeReturns({ shopId: shop.id });
    expect(row).toMatchObject({ orderId, shopName: "Return Shop", customerId: customer.id, amountPaise: 4000, destination: "WALLET", byShop: true });
    expect(row.walletTransactionId).toBeTruthy();
    expect(await listDeliveryFeeReturns({ customerId: owner.id })).toEqual([]);
  });

  it("returnToWallet on: an online-paid order's fee is credited to the wallet, not sent back to the gateway", async () => {
    const { admin, customer, owner, orderId } = await place("WALLET");
    await updateOrderStatus(orderId, "DELIVERED", admin);
    await db.update(orders).set({ paymentMethod: "ONLINE", paidAt: new Date() }).where(eq(orders.id, orderId));
    await setRule("deliveryFees", { enabled: true, platformFeePaise: 500, platformFeeBp: 0, quoteLockMinutes: 15, refundOwnDelivery: false, returnToWallet: true }, admin);
    clearRuleCache();
    const before = await walletOf(customer.id);
    expect(await returnDeliveryFee(orderId, owner)).toMatchObject({ amountPaise: 4000, toWallet: true });
    expect(await walletOf(customer.id)).toBe(before + 4000);
  });
});
