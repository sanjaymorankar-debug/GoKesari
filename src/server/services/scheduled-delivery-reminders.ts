/**
 * Booked deliveries: the shop is reminded on the day.
 *
 * A customer can book a delivery date and time in advance (GS-027). The order
 * reaches the shop at once, and waits on the board's "Scheduled" tab. This
 * sweep tells the shop owner, once per order, when the slot is about two hours
 * away (the same lead at which the board moves the order to its working tab),
 * so the order is started on time. Run every minute from the timeout sweep.
 * Safe to overlap: the notification carries a dedupe key per order, so two
 * overlapping sweeps never remind twice.
 */
import { and, eq, gt, inArray, lte } from "drizzle-orm";

import { SCHEDULED_LEAD_MS } from "@/lib/board/order-board";
import { formatScheduledSlot } from "@/lib/scheduled-slots";
import { db } from "@/server/db";
import { orders, shops, type OrderStatus } from "@/server/db/schema";
import { NOTIFICATION_TYPES, notify } from "./notifications";

/** Orders the shop has not finished: accepted or being prepared, not yet out for delivery. */
const OPEN_STATUSES: OrderStatus[] = ["CONFIRMED", "ACCEPTED", "PREPARING", "READY"];

export async function sendScheduledDeliveryReminders(now: Date = new Date()): Promise<{ due: number }> {
  const rows = await db
    .select({ order: orders, ownerId: shops.ownerId, shopName: shops.name })
    .from(orders)
    .innerJoin(shops, eq(shops.id, orders.shopId))
    .where(
      and(
        inArray(orders.status, OPEN_STATUSES),
        gt(orders.scheduledSlotStart, now),
        lte(orders.scheduledSlotStart, new Date(now.getTime() + SCHEDULED_LEAD_MS)),
      ),
    )
    .limit(500);

  let count = 0;
  for (const { order, ownerId } of rows) {
    if (!order.scheduledSlotStart || !order.scheduledSlotEnd) continue;
    const slot = formatScheduledSlot(order.scheduledSlotStart, order.scheduledSlotEnd);
    try {
      await notify({
        userId: ownerId,
        type: NOTIFICATION_TYPES.SHOP_SCHEDULED_DELIVERY_DUE,
        vars: { orderNumber: order.orderNumber, slot },
        actionUrl: "/shop/orders",
        dedupeKey: `scheduled-delivery-due:${order.id}`,
      });
      count += 1;
    } catch (err) {
      console.error("[scheduled-delivery-reminders] notify failed", order.id, err instanceof Error ? err.message : err);
    }
  }
  return { due: count };
}
