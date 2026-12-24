/**
 * docs/close-old-orders-2026-12 (flag close_old_orders_enabled): an order placed more than a day ago that is still
 * open can be closed by its customer or its shop.
 *
 *   COMPLETE — marked DELIVERED with no money step: no cash-on-delivery collection, no finance snapshot (so no shop
 *              payout and no commission), no shop-wallet charge, no referral or dealer reward, no invoice.
 *   REJECT   — cancelled through the normal privileged cancel (cancelOrder), so an order paid online or by wallet
 *              gets its full refund, exactly as when a shop cancels.
 *
 * Whoever closes first decides (the row lock and the open-status check make the second attempt fail); the other
 * side is told and can raise a dispute. An order a rider still holds is left to operations.
 */
import { and, desc, eq, inArray, lt } from "drizzle-orm";

import { conflict, forbidden, notFound, validationFailed } from "@/lib/errors";
import { requireShopPermission } from "@/server/authz/shop-permission";
import { db } from "@/server/db";
import { deliveryOrders, orders, orderStatusHistory, shops, type Order, type OrderStatus, type UserRole } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { NOTIFICATION_TYPES, notify } from "@/server/services/notifications";
import { PERMISSIONS } from "@/server/authz/permissions";

/** How old an order must be before its customer or shop may close it. */
export const OLD_ORDER_AGE_MS = 24 * 60 * 60 * 1000;

/** Statuses that are still open: not delivered, cancelled, refunded, returned or under dispute. */
export const OLD_ORDER_OPEN_STATUSES: readonly OrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "ASSIGNED",
  "OUT_FOR_DELIVERY",
  "FAILED",
];

export type OldOrderOutcome = "COMPLETE" | "REJECT";

/** Pure: may this order be closed as old right now (age and status only; the caller checks who asks)? */
export function isClosableOldOrder(order: Pick<Order, "status" | "createdAt">, now: Date = new Date()): boolean {
  return OLD_ORDER_OPEN_STATUSES.includes(order.status) && now.getTime() - order.createdAt.getTime() >= OLD_ORDER_AGE_MS;
}

export async function closeOldOrdersOn(): Promise<boolean> {
  return isFeatureEnabled("close_old_orders_enabled").catch(() => false);
}

type Actor = { id: string; role: UserRole };

/**
 * Who is asking: the order's customer, or someone allowed to change the shop's orders (owner, staff with
 * orders.edit, operations). Throws 403 otherwise.
 */
async function sideOf(order: Pick<Order, "userId" | "shopId">, user: Actor): Promise<"CUSTOMER" | "SHOP"> {
  if (order.userId === user.id) return "CUSTOMER";
  await requireShopPermission(order.shopId, "orders.edit", { anyPermission: PERMISSIONS.ORDER_UPDATE_STATUS_ANY });
  return "SHOP";
}

export async function closeOldOrder(
  orderId: string,
  user: Actor,
  input: { outcome: OldOrderOutcome; reason?: string | null },
  now: Date = new Date(),
): Promise<{ orderId: string; status: OrderStatus; outcome: OldOrderOutcome }> {
  if (!(await closeOldOrdersOn())) throw forbidden("Closing old orders is not available.");
  const [first] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!first) throw notFound("Order");
  const side = await sideOf(first, user);
  const reason = (input.reason ?? "").trim().slice(0, 300);
  const sideLabel = side === "CUSTOMER" ? "the customer" : "the shop";

  if (input.outcome === "REJECT") {
    await assertClosable(first, now);
    // The normal privileged cancel (full refund of anything paid). onlyIfStatus: if the other side closed it a
    // moment ago, this one is refused instead of cancelling a delivered order.
    const { cancelOrder } = await import("@/server/services/orders");
    const note = `Old order rejected by ${sideLabel}${reason ? `: ${reason}` : ""}`;
    const cancelled = await cancelOrder(orderId, user, note, { onlyIfStatus: first.status });
    await db
      .update(orders)
      .set({ closedAsOldAt: now, closedAsOldBy: user.id, closedAsOldOutcome: "REJECT" })
      .where(eq(orders.id, orderId));
    return { orderId, status: cancelled.status, outcome: "REJECT" };
  }

  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!order) throw notFound("Order");
    await assertClosable(order, now, tx);
    const note = `Old order marked completed by ${sideLabel} — no payment, payout or commission${reason ? `: ${reason}` : ""}`;
    const [updated] = await tx
      .update(orders)
      .set({
        status: "DELIVERED",
        completedAt: now,
        closedAsOldAt: now,
        closedAsOldBy: user.id,
        closedAsOldOutcome: "COMPLETE",
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .returning();
    await tx.insert(orderStatusHistory).values({ orderId, previousStatus: order.status, newStatus: "DELIVERED", changedBy: user.id, note });
    await recordAudit(
      {
        actorId: user.id,
        actorRole: user.role,
        action: AUDIT_ACTIONS.ORDER_STATUS_CHANGED,
        entityType: "order",
        entityId: orderId,
        previousValue: { status: order.status },
        newValue: { status: "DELIVERED", closedAsOld: "COMPLETE", side, note },
      },
      tx,
    );
    // Tell the other side (the one who closed it knows).
    const [shop] = await tx.select({ ownerId: shops.ownerId, name: shops.name }).from(shops).where(eq(shops.id, order.shopId));
    const other = side === "CUSTOMER" ? shop?.ownerId : order.userId;
    if (other) {
      await notify(
        {
          userId: other,
          type: side === "CUSTOMER" ? NOTIFICATION_TYPES.SHOP_ORDER_DELIVERED : NOTIFICATION_TYPES.ORDER_DELIVERED,
          title: `Order ${order.orderNumber} closed as completed`,
          body:
            side === "CUSTOMER"
              ? `The customer marked this old order as received. No payment or payout was made for it. If that is wrong, raise a dispute from the order.`
              : `${shop?.name ?? "The shop"} marked this old order as completed. No payment was taken. If you did not receive it, raise a dispute from the order.`,
          actionUrl: side === "CUSTOMER" ? `/shop/orders/${orderId}` : `/orders/${orderId}`,
          dedupeKey: `old-order-closed:${orderId}`,
        },
        tx,
      );
    }
    return { orderId, status: updated.status, outcome: "COMPLETE" as const };
  });
}

async function assertClosable(order: Order, now: Date, client: Pick<typeof db, "select"> = db): Promise<void> {
  if (!OLD_ORDER_OPEN_STATUSES.includes(order.status)) {
    throw conflict("This order is already closed.");
  }
  if (now.getTime() - order.createdAt.getTime() < OLD_ORDER_AGE_MS) {
    throw validationFailed("Only orders placed more than a day ago can be closed this way.");
  }
  const [riderHolding] = await client
    .select({ id: deliveryOrders.id })
    .from(deliveryOrders)
    .where(and(eq(deliveryOrders.orderId, order.id), inArray(deliveryOrders.status, ["OFFERED", "ACCEPTED", "PICKED_UP"])))
    .limit(1);
  if (riderHolding) {
    throw conflict("A delivery partner is still assigned to this order. Operations will close it — use Help on the order.");
  }
}

/** The shop's open orders placed more than a day ago (newest first), for the "Old open orders" card. */
export async function listOldOpenOrdersForShop(
  shopId: string,
  now: Date = new Date(),
  limit = 50,
): Promise<Pick<Order, "id" | "orderNumber" | "status" | "createdAt" | "totalPaise" | "paymentMethod" | "paidAt">[]> {
  return db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      createdAt: orders.createdAt,
      totalPaise: orders.totalPaise,
      paymentMethod: orders.paymentMethod,
      paidAt: orders.paidAt,
    })
    .from(orders)
    .where(and(eq(orders.shopId, shopId), inArray(orders.status, [...OLD_ORDER_OPEN_STATUSES]), lt(orders.createdAt, new Date(now.getTime() - OLD_ORDER_AGE_MS))))
    .orderBy(desc(orders.createdAt))
    .limit(limit);
}

/** Paid online or by wallet already (so rejecting refunds it). */
export function isPrepaid(order: Pick<Order, "paymentMethod" | "paidAt">): boolean {
  return order.paymentMethod !== "COD" && order.paidAt != null;
}
