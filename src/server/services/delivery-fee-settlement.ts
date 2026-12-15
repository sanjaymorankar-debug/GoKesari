/**
 * Delivery money for orders placed under the rule `deliveryFees` (docs/delivery-groups-2026-12), booked when the
 * order is DELIVERED — i.e. after the delivery OTP — inside recordOrderFinancials (finance.ts). Orders without an
 * `order_delivery_fees` row (placed before the rule was on) are untouched.
 *
 *   own delivery        online: customer fee goes to the shop's settlement; COD: the shop's person keeps it in cash
 *   GoKesari delivery   rider / courier is paid the actual cost; the shop pays max(0, actual − customer fee),
 *                       from settlement (online) or its wallet (COD); a fee above the cost is GoKesari's margin
 *   commission          on item value only; the platform fee is GoKesari revenue
 */
import { and, eq } from "drizzle-orm";

import { db, type DbClient } from "@/server/db";
import { deliveryBookings } from "@/server/db/hdms-schema";
import {
  deliveryOrders,
  deliveryPartnerEarnings,
  orderDeliveryFees,
  orderFinancials,
  orderFulfilmentArrangements,
  orders,
} from "@/server/db/schema";
import { orderLedger, type FulfilmentChoice, type OrderLedger } from "@/lib/delivery-fee-calc";

import { postLedger } from "./finance";

export interface DeliveryFacts {
  option: FulfilmentChoice;
  courier: boolean;
  actualCostPaise: number | null;
}

/** Who delivered and what the trip cost, from what the delivery recorded. */
export async function deliveryFactsFor(orderId: string, hasAddress: boolean, client: DbClient = db): Promise<DeliveryFacts> {
  const [rider] = await client
    .select({ id: deliveryOrders.id })
    .from(deliveryOrders)
    .where(and(eq(deliveryOrders.orderId, orderId), eq(deliveryOrders.status, "DELIVERED")));
  if (rider) {
    const [earning] = await client.select({ total: deliveryPartnerEarnings.totalPaise }).from(deliveryPartnerEarnings).where(eq(deliveryPartnerEarnings.deliveryOrderId, rider.id));
    return { option: "GOKESARI_DELIVERY", courier: false, actualCostPaise: earning?.total ?? null };
  }
  const [booking] = await client
    .select({ finalFeePaise: deliveryBookings.finalFeePaise, quotedFeePaise: deliveryBookings.quotedFeePaise, pricing: deliveryBookings.pricing })
    .from(deliveryBookings)
    .where(and(eq(deliveryBookings.orderId, orderId), eq(deliveryBookings.channel, "EXTERNAL"), eq(deliveryBookings.status, "DELIVERED")));
  if (booking) {
    return { option: "GOKESARI_DELIVERY", courier: true, actualCostPaise: booking.finalFeePaise ?? booking.pricing?.totalFeePaise ?? booking.quotedFeePaise ?? null };
  }
  const [plan] = await client.select({ option: orderFulfilmentArrangements.option }).from(orderFulfilmentArrangements).where(eq(orderFulfilmentArrangements.orderId, orderId));
  if (plan?.option === "PICKUP") return { option: "PICKUP", courier: false, actualCostPaise: null };
  return { option: hasAddress ? "SHOP_DELIVERY" : "PICKUP", courier: false, actualCostPaise: null };
}

/**
 * Books the delivery money for a delivered order once. Call right after the order_financials row is inserted and
 * before the shop wallet is charged (it replaces the old per-trip delivery charge for these orders).
 * Returns null when the order has no fee row or was already booked.
 */
export async function settleDeliveryFees(orderId: string, client: DbClient = db): Promise<OrderLedger | null> {
  const [fee] = await client.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, orderId)).for("update");
  if (!fee || fee.settledAt) return null;
  const [order] = await client.select().from(orders).where(eq(orders.id, orderId));
  const [snap] = await client.select().from(orderFinancials).where(eq(orderFinancials.orderId, orderId));
  if (!order || !snap) return null;

  const facts = await deliveryFactsFor(orderId, order.deliveryAddressSnapshot != null, client);
  // A GoKesari trip whose cost is not known yet is booked as a no-share trip rather than guessed.
  const option = facts.option === "GOKESARI_DELIVERY" && facts.actualCostPaise == null ? "SHOP_DELIVERY" : facts.option;
  const ledger = orderLedger({
    itemsPaise: snap.goodsPaise,
    commissionBp: snap.commissionRateBp,
    customerFeePaise: fee.customerDeliveryFeePaise,
    platformFeePaise: fee.platformFeePaise,
    option,
    paymentMethod: order.paymentMethod === "COD" ? "COD" : "ONLINE",
    actualCostPaise: facts.actualCostPaise,
    courier: facts.courier,
  });

  // Settlement: goods (less commission unless the wallet paid it) + fee credited to the shop − share taken from it.
  const viaWallet = snap.commissionCollection === "SHOP_WALLET";
  const base = viaWallet ? snap.goodsPaise : snap.goodsPaise - snap.commissionPaise;
  const settlementRoom = Math.max(0, base + ledger.shopDeliveryCreditPaise);
  const fromSettlement = Math.min(ledger.shopShareFromSettlementPaise, settlementRoom);
  // What settlement cannot cover (a tiny order) is taken from the wallet instead.
  const fromWallet = ledger.shopShareFromWalletPaise + (ledger.shopShareFromSettlementPaise - fromSettlement);

  await client
    .update(orderFinancials)
    .set({ shopPayablePaise: base + ledger.shopDeliveryCreditPaise - fromSettlement, shopDeliveryChargePaise: fromWallet })
    .where(eq(orderFinancials.orderId, orderId));

  await client
    .update(orderDeliveryFees)
    .set({
      fulfilmentOption: option,
      commissionPaise: ledger.commissionPaise,
      actualDeliveryCostPaise: ledger.actualDeliveryCostPaise,
      shopSharePaise: ledger.shopSharePaise,
      gokesariDeliveryMarginPaise: ledger.gokesariDeliveryMarginPaise,
      deliveredBy: ledger.deliveredBy,
      settledAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(orderDeliveryFees.orderId, orderId));

  const entry = { orderId, sourceType: "order_delivery_fees", sourceId: orderId, entryType: "DELIVERY_FEE" as const };
  await postLedger(
    [
      // The customer's fee belongs to the shop that delivered: pass it through from the platform.
      { ...entry, entityType: "SHOP", entityId: order.shopId, direction: "CREDIT", amountPaise: ledger.shopDeliveryCreditPaise, key: `order:${orderId}:own-delivery-fee:shop` },
      { ...entry, entityType: "PLATFORM", direction: "DEBIT", amountPaise: ledger.shopDeliveryCreditPaise, key: `order:${orderId}:own-delivery-fee:platform` },
      // The share withheld from settlement (the wallet part is journaled by the wallet charge).
      { ...entry, entityType: "SHOP", entityId: order.shopId, direction: "DEBIT", amountPaise: fromSettlement, key: `order:${orderId}:delivery-share:shop` },
      { ...entry, entityType: "PLATFORM", direction: "CREDIT", amountPaise: fromSettlement, key: `order:${orderId}:delivery-share:platform` },
    ],
    null,
    client,
  );
  return ledger;
}
