/**
 * What the shop sees before choosing how an order is delivered (docs/delivery-groups-2026-12): own delivery
 * (receives the customer's fee) or GoKesari delivery (pays max(0, actual cost − customer fee)), with exact
 * amounts, and GoKesari delivery switched off when the wallet cannot cover the share.
 * Only for orders placed under the rule `deliveryFees` (they have an order_delivery_fees row).
 */
import { eq } from "drizzle-orm";

import { fulfilmentChoices, gstInsideFee, type FulfilmentChoiceView } from "@/lib/delivery-fee-calc";
import { notFound } from "@/lib/errors";
import { db } from "@/server/db";
import { orderDeliveryFees, orders, shops } from "@/server/db/schema";
import { getDeliveryOptions, ownRiderCostPaise } from "@/server/delivery/options";
import { haversineMeters, parsePoint, ROAD_FACTOR } from "@/server/delivery/geo";
import { recoveredDeliveryGstRateBp } from "@/server/services/delivery-fee-gst";
import { getRule } from "@/server/services/settings";
import { getShopWalletBalance } from "@/server/services/shop-wallet";

export interface ShopDeliveryChoices {
  customerFeePaise: number;
  platformFeePaise: number;
  actualCostPaise: number | null;
  walletBalancePaise: number;
  /** GoKesari delivery is blocked only because the wallet cannot cover the shop's share. */
  walletShort: boolean;
  choices: FulfilmentChoiceView[];
}

/** The cheapest GoKesari way (own rider pay or an available partner quote) for this order's trip; null when none. */
export async function actualDeliveryCost(orderId: string): Promise<number | null> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("Order");
  const [shop] = await db.select().from(shops).where(eq(shops.id, order.shopId));
  if (!shop) throw notFound("Shop");
  const costs: number[] = [];
  const view = await getDeliveryOptions(orderId).catch(() => null);
  for (const o of view?.options ?? []) {
    if (o.available && o.kind !== "SHOP_RIDER" && o.costPaise != null) costs.push(o.costPaise);
  }
  if (costs.length === 0) {
    const shopPoint = parsePoint(shop.latitude, shop.longitude);
    const snap = order.deliveryAddressSnapshot;
    const drop = parsePoint(snap?.latitude, snap?.longitude);
    if (shopPoint && drop) {
      const km = Math.round((haversineMeters(shopPoint, drop) * ROAD_FACTOR) / 100) / 10;
      const own = await ownRiderCostPaise(shop, km, order.subtotalPaise, null).catch(() => null);
      if (own != null) costs.push(own);
    }
  }
  return costs.length ? Math.min(...costs) : null;
}

export async function getShopDeliveryChoices(orderId: string): Promise<ShopDeliveryChoices | null> {
  const [fee] = await db.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, orderId));
  if (!fee) return null;
  const [order] = await db.select({ paymentMethod: orders.paymentMethod, address: orders.deliveryAddressSnapshot }).from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound("Order");
  const [walletBalancePaise, wallet] = await Promise.all([getShopWalletBalance(fee.shopId), getRule("shopWallet")]);
  const actualCostPaise = order.address ? await actualDeliveryCost(orderId) : null;
  // Before the trip: as for an unregistered rider. What is booked at delivery follows who delivered.
  const gstRateBp = await recoveredDeliveryGstRateBp(fee.shopId);
  const choices = fulfilmentChoices({
      customerFeePaise: fee.customerDeliveryFeePaise,
      actualCostPaise,
      // With the shop wallet switched off there is no wallet to run short: the share comes from settlement.
      walletBalancePaise: wallet.enabled ? walletBalancePaise : Number.MAX_SAFE_INTEGER,
      minWalletBalancePaise: wallet.enabled ? wallet.minBalancePaise : 0,
      paymentMethod: order.paymentMethod === "COD" ? "COD" : "ONLINE",
      hasDeliveryAddress: order.address != null,
      customerPaysActual: fee.feeSlab === "ACTUAL",
      shopCapPaise: fee.feeSlab === "SHARED" ? fee.shopCapPaise : null,
      deliveryGstPaise: gstRateBp ? gstInsideFee(fee.customerDeliveryFeePaise, gstRateBp) : 0,
  });
  const g = choices.find((c) => c.option === "GOKESARI_DELIVERY");
  return {
    customerFeePaise: fee.customerDeliveryFeePaise,
    platformFeePaise: fee.platformFeePaise,
    actualCostPaise,
    walletBalancePaise,
    walletShort: Boolean(g && !g.enabled && order.address != null && actualCostPaise != null && g.shopPaysPaise > 0),
    choices,
  };
}
