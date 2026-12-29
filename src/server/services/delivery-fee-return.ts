/**
 * docs/delivery-groups-2026-12 (owner, 23-Dec-2026): the shop that delivered an order itself may give the customer's
 * delivery fee back with one button. The customer paid the fee up front; settlement credited it to the shop
 * (delivery-fee-settlement.ts, "own delivery"). Returning it:
 *
 *   customer   gets the fee back in the wallet (rule deliveryFees.returnToWallet, on by default): wallet orders
 *              through refundOrderPart, cash and online orders as a wallet credit. Rule off: an online order goes
 *              back to the original payment method
 *   shop       a PENDING SHOP_ADJUSTMENT of −fee (the mirror of the own-delivery credit), which the next settlement / payout recovers, so the shop
 *              does not pay it twice (no cash or UPI of its own)
 *   GoKesari   nothing: the platform fee and the shop's platform charges (commission on items) are unchanged
 *
 * Once per order, the full fee, only after delivery and only for the shop's own delivery. The idempotency key of the
 * adjustment is the record (no extra column): `delivery-fee-return:<orderId>`.
 */
import { and, desc, eq, inArray, like } from "drizzle-orm";

import { conflict, notFound } from "@/lib/errors";
import { formatPaise } from "@/lib/money";
import { db, type DbClient } from "@/server/db";
import { financialAdjustments, orderDeliveryFees, orders, shops, users, type UserRole } from "@/server/db/schema";
import { NOTIFICATION_TYPES } from "@/server/notifications/types";

import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { postLedger } from "./finance";
import { notify } from "./notifications";
import { getRule } from "./settings";
import { applyWalletMutation } from "./wallet";

export const deliveryFeeReturnKey = (orderId: string) => `delivery-fee-return:${orderId}`;

export interface Actor {
  id: string;
  role: UserRole;
}

export type ReturnableReason = "OK" | "NOT_DELIVERED" | "NOT_OWN_DELIVERY" | "NO_FEE" | "ALREADY_RETURNED" | "NO_FEE_ROW";

export interface DeliveryFeeReturnState {
  feePaise: number;
  returnedPaise: number;
  returnedAt: Date | null;
  reason: ReturnableReason;
}

type FeeRow = typeof orderDeliveryFees.$inferSelect;

/** Pure: may the shop return this order's delivery fee now? */
export function returnableReason(
  order: { status: string },
  fee: Pick<FeeRow, "customerDeliveryFeePaise" | "deliveredBy" | "settledAt"> | null | undefined,
  alreadyReturned: boolean,
): ReturnableReason {
  if (!fee) return "NO_FEE_ROW";
  if (alreadyReturned) return "ALREADY_RETURNED";
  if (order.status !== "DELIVERED" || fee.settledAt == null) return "NOT_DELIVERED";
  if (fee.deliveredBy !== "SHOP") return "NOT_OWN_DELIVERY";
  if (fee.customerDeliveryFeePaise <= 0) return "NO_FEE";
  return "OK";
}

/** For the shop's order lists: per order, the fee, what was returned and whether the button shows. */
export async function deliveryFeeReturnStates(
  rows: { id: string; status: string }[],
): Promise<Map<string, DeliveryFeeReturnState>> {
  const out = new Map<string, DeliveryFeeReturnState>();
  if (rows.length === 0) return out;
  const ids = rows.map((r) => r.id);
  const fees = await db.select().from(orderDeliveryFees).where(inArray(orderDeliveryFees.orderId, ids));
  const returns = await db
    .select({ orderId: financialAdjustments.orderId, refund: financialAdjustments.customerRefundPaise, at: financialAdjustments.createdAt })
    .from(financialAdjustments)
    .where(inArray(financialAdjustments.idempotencyKey, ids.map(deliveryFeeReturnKey)));
  const feeBy = new Map(fees.map((f) => [f.orderId, f]));
  const retBy = new Map(returns.map((r) => [r.orderId, r]));
  for (const r of rows) {
    const fee = feeBy.get(r.id);
    if (!fee) continue;
    const ret = retBy.get(r.id);
    out.set(r.id, {
      feePaise: fee.customerDeliveryFeePaise,
      returnedPaise: ret?.refund ?? 0,
      returnedAt: ret?.at ?? null,
      reason: returnableReason(r, fee, ret != null),
    });
  }
  return out;
}

/** Per order, the delivery fee the shop returned to the customer (none: not in the map). */
export async function returnedDeliveryFees(orderIds: string[]): Promise<Map<string, number>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ orderId: financialAdjustments.orderId, refund: financialAdjustments.customerRefundPaise })
    .from(financialAdjustments)
    .where(inArray(financialAdjustments.idempotencyKey, orderIds.map(deliveryFeeReturnKey)));
  return new Map(rows.filter((r) => r.orderId).map((r) => [r.orderId!, r.refund]));
}

export interface DeliveryFeeReturnRecord {
  orderId: string;
  orderNumber: string;
  shopId: string;
  shopName: string;
  customerId: string;
  customerName: string;
  amountPaise: number;
  returnedAt: Date;
  /** WALLET: credited to the customer's wallet (walletTransactionId). ORIGINAL: sent back the way it was paid. */
  destination: "WALLET" | "ORIGINAL";
  walletTransactionId: string | null;
  /** True when the shop pressed the button; false when it was refunded automatically at delivery. */
  byShop: boolean;
}

/** Every delivery fee returned, newest first, with the wallet entry it went to. */
export async function listDeliveryFeeReturns(options: { shopId?: string; customerId?: string; limit?: number } = {}): Promise<DeliveryFeeReturnRecord[]> {
  const rows = await db
    .select({ a: financialAdjustments, orderNumber: orders.orderNumber, customerId: orders.userId, customerName: users.name, shopName: shops.name })
    .from(financialAdjustments)
    .innerJoin(orders, eq(orders.id, financialAdjustments.orderId))
    .innerJoin(shops, eq(shops.id, orders.shopId))
    .innerJoin(users, eq(users.id, orders.userId))
    .where(
      and(
        like(financialAdjustments.idempotencyKey, `${deliveryFeeReturnKey("")}%`),
        options.shopId ? eq(orders.shopId, options.shopId) : undefined,
        options.customerId ? eq(orders.userId, options.customerId) : undefined,
      ),
    )
    .orderBy(desc(financialAdjustments.createdAt))
    .limit(options.limit ?? 200);
  return rows.map(({ a, orderNumber, customerId, customerName, shopName }) => ({
    orderId: a.orderId!,
    orderNumber,
    shopId: a.shopId!,
    shopName,
    customerId,
    customerName: customerName ?? `Customer ${customerId.slice(0, 8)}`,
    amountPaise: a.customerRefundPaise,
    returnedAt: a.createdAt,
    destination: a.walletTransactionId ? "WALLET" : "ORIGINAL",
    walletTransactionId: a.walletTransactionId,
    byShop: a.createdBy != null,
  }));
}

const REFUSALS: Record<Exclude<ReturnableReason, "OK" | "ALREADY_RETURNED">, string> = {
  NO_FEE_ROW: "This order has no delivery fee to return.",
  NOT_DELIVERED: "The delivery fee can be returned once the order is delivered.",
  NOT_OWN_DELIVERY: "Only a delivery you made yourself can have its fee returned here.",
  NO_FEE: "The customer paid no delivery fee on this order.",
};

/**
 * The refund itself, inside the caller's transaction (order and fee rows locked here). `actor` null = automatic,
 * at delivery (rule deliveryFees.refundOwnDelivery). Idempotent: a repeat returns the first result. The customer's
 * message is queued in the same transaction (notifications are written, then sent by the worker).
 */
export async function refundDeliveryFeeInTx(
  tx: DbClient,
  orderId: string,
  actor: Actor | null,
): Promise<{ orderNumber: string; amountPaise: number; toWallet: boolean; repeated: boolean }> {
  const key = deliveryFeeReturnKey(orderId);
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!order) throw notFound("Order");
  const [fee] = await tx.select().from(orderDeliveryFees).where(eq(orderDeliveryFees.orderId, orderId)).for("update");
  const [existing] = await tx.select().from(financialAdjustments).where(eq(financialAdjustments.idempotencyKey, key));
  if (existing) return { orderNumber: order.orderNumber, amountPaise: existing.customerRefundPaise, toWallet: true, repeated: true };

  const reason = returnableReason(order, fee, false);
  if (reason !== "OK") throw conflict(REFUSALS[reason as keyof typeof REFUSALS]);
  // Only what the customer paid for delivery: never the platform fee, never more than is still held.
  const amountPaise = Math.min(fee.customerDeliveryFeePaise, order.totalPaise);
  if (amountPaise <= 0) throw conflict(REFUSALS.NO_FEE);

  const description = `Delivery charges refunded: the shop delivered order ${order.orderNumber} itself`;
  const createdBy = actor?.id ?? null;
  let walletTransactionId: string | null = null;
  let reference: string;
  let toWallet = true;
  // Rule deliveryFees.returnToWallet: an online order's fee goes to the wallet too, not back through the gateway.
  // A wallet order already goes to the wallet (below, keeping its promotional / paid split).
  if (order.paymentMethod === "COD" || (order.paymentMethod === "ONLINE" && order.paidAt != null && (await getRule("deliveryFees")).returnToWallet)) {
    const credit = await applyWalletMutation(
      { userId: order.userId, amountPaise, type: "REFUND", idempotencyKey: `refund:order:${order.id}:delivery-fee-return`, description, orderId: order.id, createdBy, promotionalAmountPaise: 0 },
      tx,
    );
    walletTransactionId = credit.transaction.id;
    reference = credit.transaction.id;
  } else {
    // Imported lazily: aftercare/refunds imports finance.ts.
    const { refundOrderPart } = await import("@/server/aftercare/refunds");
    const part = await refundOrderPart(tx, order, { amountPaise, key: "delivery-fee-return", description, actor });
    if (part.route === "NONE") throw conflict("This order has no payment on record to refund.");
    walletTransactionId = part.walletTransactionId;
    reference = part.refund?.id ?? part.walletTransactionId!;
    toWallet = part.route !== "ORIGINAL";
  }

  const [adjustment] = await tx
    .insert(financialAdjustments)
    .values({
      // SHOP_ADJUSTMENT, the mirror of the own-delivery credit: a REFUND_SHOP would make the payout statement
      // reverse GST TCS / TDS as if goods came back (payouts/cycle.ts).
      type: "SHOP_ADJUSTMENT",
      party: "SHOP",
      status: "PENDING",
      shopId: order.shopId,
      orderId: order.id,
      walletTransactionId,
      amountPaise: -amountPaise,
      customerRefundPaise: amountPaise,
      reason: `Delivery charges refunded to the customer for your own delivery of order ${order.orderNumber}`,
      idempotencyKey: key,
      createdBy,
    })
    .returning();

  const base = { orderId: order.id, sourceType: "financial_adjustments", sourceId: adjustment.id, reference, entryType: "REFUND" as const };
  await postLedger(
    [
      { ...base, entityType: "PLATFORM", direction: "DEBIT", amountPaise, key: `adj:${adjustment.id}:platform-refund` },
      { ...base, entityType: "SHOP", entityId: order.shopId, direction: "DEBIT", amountPaise, key: `adj:${adjustment.id}:shop` },
      { ...base, entityType: "PLATFORM", direction: "CREDIT", amountPaise, key: `adj:${adjustment.id}:platform-recovery` },
    ],
    createdBy,
    tx,
  );

  await tx
    .update(orders)
    .set({ totalPaise: order.totalPaise - amountPaise, refundedPaise: order.refundedPaise + amountPaise, updatedAt: new Date() })
    .where(eq(orders.id, order.id));

  await recordAudit(
    {
      actorId: createdBy,
      actorRole: actor?.role ?? null,
      action: AUDIT_ACTIONS.ORDER_DELIVERY_FEE_REFUNDED,
      entityType: "order",
      entityId: order.id,
      previousValue: { totalPaise: order.totalPaise, refundedPaise: order.refundedPaise },
      newValue: { amountPaise, by: actor ? "SHOP" : "AUTO_OWN_DELIVERY", reason: "the shop delivered the order itself", toWallet },
    },
    tx,
  );
  await notify(
    {
      userId: order.userId,
      type: NOTIFICATION_TYPES.ORDER_REFUND_UPDATED,
      vars: {
        statusLabel: "issued",
        orderNumber: order.orderNumber,
        amount: formatPaise(amountPaise),
        detail: `delivery charges refunded because the shop delivered your order itself${toWallet ? " (to your GoKesari wallet)" : " (to your original payment method)"}.`,
      },
      actionUrl: `/orders/${order.id}`,
      dedupeKey: `delivery-fee-return:${order.id}`,
    },
    tx,
  );
  return { orderNumber: order.orderNumber, amountPaise, toWallet, repeated: false };
}

/** The shop's button (when the automatic refund is off, or for an order delivered before it was on). */
export async function returnDeliveryFee(orderId: string, actor: Actor): Promise<{ orderNumber: string; amountPaise: number; toWallet: boolean; repeated: boolean }> {
  return db.transaction((tx) => refundDeliveryFeeInTx(tx, orderId, actor));
}
