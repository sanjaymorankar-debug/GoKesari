/**
 * Delivery money for orders placed under the rule `deliveryFees` (docs/delivery-groups-2026-12), booked when the
 * order is DELIVERED — i.e. after the delivery OTP — inside recordOrderFinancials (finance.ts). Orders without an
 * `order_delivery_fees` row (placed before the rule was on) are untouched.
 *
 *   own delivery        the customer's fee is credited to the shop. COD too: cod.ts recovers the whole cash amount
 *                       from the shop, so the credit is what lets it keep the fee it collected at the door
 *   GoKesari delivery   rider / courier is paid the actual cost; the shop pays max(0, actual − customer fee), from
 *                       its wallet (COD, when the order's commission is wallet-collected) or else its settlement;
 *                       a fee above the cost is GoKesari's margin. Small orders (slab ACTUAL): the customer paid the
 *                       quoted trip, the shop pays nothing and GoKesari keeps or bears any difference
 *   GST on the fee      with deliveryFees.recoverDeliveryGst: what money-flow.ts booked as GoKesari's s.9(5) GST is a cost
 *                       of the trip, so the shop pays max(0, actual + GST − customer fee). Small orders: the customer's
 *                       price included it
 *   settlement part     a PENDING SHOP_ADJUSTMENT, which both the weekly settlement and the payout cycle pay out;
 *                       order_financials.shop_payable_paise stays goods − commission
 *   commission          on item value only; the platform fee is GoKesari revenue
 */
import { and, eq } from "drizzle-orm";

import { db, type DbClient } from "@/server/db";
import { deliveryBookings } from "@/server/db/hdms-schema";
import {
  deliveryOrders,
  financialAdjustments,
  orderDeliveryFees,
  orderFinancials,
  orderFulfilmentArrangements,
  orderMoneyFlows,
  orders,
} from "@/server/db/schema";
import { orderLedger, type FulfilmentChoice, type OrderLedger } from "@/lib/delivery-fee-calc";
import { AppError } from "@/lib/errors";

import { postLedger } from "./finance";
import { getRule } from "./settings";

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
    // The order turns DELIVERED before delivery-assignment.ts credits the rider, so credit the trip here (idempotent,
    // same transaction): the later call returns this same earning.
    const { creditDeliveryEarnings } = await import("./delivery-earnings");
    const earning = await creditDeliveryEarnings(rider.id, client);
    return { option: "GOKESARI_DELIVERY", courier: false, actualCostPaise: earning.totalPaise };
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
  // A courier trip with no fee on record: no share and no margin are booked rather than guessed, and the cost stays empty.
  const costUnknown = facts.option === "GOKESARI_DELIVERY" && facts.actualCostPaise == null;
  const option = facts.option;
  // Recorded just before this, in the same transaction (finance.ts); no row while billing v2 is off.
  const recover = (await getRule("deliveryFees")).recoverDeliveryGst;
  const [flow] = recover
    ? await client.select({ liable: orderMoneyFlows.deliveryGstLiable, gstPaise: orderMoneyFlows.deliveryGstPaise }).from(orderMoneyFlows).where(eq(orderMoneyFlows.orderId, orderId))
    : [];
  const deliveryGstPaise = option === "GOKESARI_DELIVERY" && !costUnknown && flow?.liable === "GOKESARI_S95" ? flow.gstPaise : 0;
  const ledger = orderLedger({
    itemsPaise: snap.goodsPaise,
    commissionBp: snap.commissionRateBp,
    customerFeePaise: fee.customerDeliveryFeePaise,
    platformFeePaise: fee.platformFeePaise,
    option,
    paymentMethod: order.paymentMethod === "COD" ? "COD" : "ONLINE",
    actualCostPaise: costUnknown ? fee.customerDeliveryFeePaise : facts.actualCostPaise,
    courier: facts.courier,
    customerPaysActual: fee.feeSlab === "ACTUAL",
    shopCapPaise: fee.feeSlab === "SHARED" ? fee.shopCapPaise : null,
    deliveryGstPaise,
  });

  const creditPaise = ledger.shopDeliveryCreditPaise + ledger.shopCashCollectedPaise;
  // The wallet is only charged for orders whose commission it pays (shop-wallet.ts).
  const fromWallet = snap.commissionCollection === "SHOP_WALLET" ? ledger.shopShareFromWalletPaise : 0;
  const fromSettlement = ledger.shopSharePaise + ledger.shopGstPaise - fromWallet;

  // Replaces the old per-trip delivery charge for these orders.
  await client.update(orderFinancials).set({ shopDeliveryChargePaise: fromWallet }).where(eq(orderFinancials.orderId, orderId));

  const settlementPaise = creditPaise - fromSettlement;
  if (settlementPaise !== 0) {
    await client
      .insert(financialAdjustments)
      .values({
        type: "SHOP_ADJUSTMENT",
        party: "SHOP",
        status: "PENDING",
        shopId: order.shopId,
        orderId,
        amountPaise: settlementPaise,
        reason: settlementPaise > 0 ? `Delivery fee for your own delivery of order ${order.orderNumber}` : `Your share of GoKesari delivery${ledger.shopGstPaise > 0 ? " with GST on the delivery fee" : ""} for order ${order.orderNumber}`,
        idempotencyKey: `delivery-fees:${orderId}`,
      })
      .onConflictDoNothing();
  }

  await client
    .update(orderDeliveryFees)
    .set({
      fulfilmentOption: option,
      commissionPaise: ledger.commissionPaise,
      actualDeliveryCostPaise: costUnknown ? null : ledger.actualDeliveryCostPaise,
      shopSharePaise: ledger.shopSharePaise,
      gokesariDeliveryMarginPaise: ledger.gokesariDeliveryMarginPaise,
      deliveryGstPaise: recover ? ledger.deliveryGstPaise : null,
      shopDeliveryGstPaise: recover ? ledger.shopGstPaise : null,
      deliveredBy: ledger.deliveredBy,
      settledAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(orderDeliveryFees.orderId, orderId));

  const entry = { orderId, sourceType: "order_delivery_fees", sourceId: orderId, entryType: "DELIVERY_FEE" as const };
  await postLedger(
    [
      // The customer's fee belongs to the shop that delivered: pass it through from the platform.
      { ...entry, entityType: "SHOP", entityId: order.shopId, direction: "CREDIT", amountPaise: creditPaise, key: `order:${orderId}:own-delivery-fee:shop` },
      { ...entry, entityType: "PLATFORM", direction: "DEBIT", amountPaise: creditPaise, key: `order:${orderId}:own-delivery-fee:platform` },
      // The share withheld from settlement (the wallet part is journaled by the wallet charge).
      { ...entry, entityType: "SHOP", entityId: order.shopId, direction: "DEBIT", amountPaise: fromSettlement, key: `order:${orderId}:delivery-share:shop` },
      { ...entry, entityType: "PLATFORM", direction: "CREDIT", amountPaise: fromSettlement, key: `order:${orderId}:delivery-share:platform` },
    ],
    null,
    client,
  );

  // Owner, 23-Dec-2026 (rule deliveryFees.refundOwnDelivery): the shop delivered itself, so the delivery charges the
  // customer paid go back to the customer now, and come off the shop's payout (delivery-fee-return.ts). A refusal
  // (nothing to refund) never stops the delivery; a database error still does.
  if (option === "SHOP_DELIVERY" && fee.customerDeliveryFeePaise > 0 && (await getRule("deliveryFees")).refundOwnDelivery) {
    const { refundDeliveryFeeInTx } = await import("./delivery-fee-return");
    try {
      await refundDeliveryFeeInTx(client, orderId, null);
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "CONFLICT") throw error;
      console.warn("[delivery-fee-return] automatic refund skipped for order", orderId, error.message);
    }
  }
  return ledger;
}
