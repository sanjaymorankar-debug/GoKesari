/** A booked delivery reminds the shop owner once, about two hours before its slot. */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { notifications, orders } from "@/server/db/schema";
import { sendScheduledDeliveryReminders } from "@/server/services/scheduled-delivery-reminders";
import { createOrder, createShop, createUser, resetDatabase } from "../helpers/fixtures";

const HOUR = 3_600_000;

async function setup() {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const customer = await createUser({ role: "CUSTOMER" });
  const shop = await createShop(owner.id, { status: "APPROVED" });
  return { owner, customer, shop };
}

async function booked(customerId: string, shopId: string, startsInMs: number, status: "CONFIRMED" | "CANCELLED" = "CONFIRMED") {
  const order = await createOrder(customerId, shopId, { status });
  const start = new Date(Date.now() + startsInMs);
  await db
    .update(orders)
    .set({ scheduledSlotStart: start, scheduledSlotEnd: new Date(start.getTime() + 2 * HOUR) })
    .where(eq(orders.id, order.id));
  return order;
}

const remindersFor = async (userId: string) =>
  db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "shop.scheduled_delivery_due")));

describe("scheduled delivery reminders", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("reminds the shop owner once for a slot under two hours away", async () => {
    const { owner, customer, shop } = await setup();
    const order = await booked(customer.id, shop.id, HOUR);
    await sendScheduledDeliveryReminders();
    await sendScheduledDeliveryReminders();
    const rows = await remindersFor(owner.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].body).toContain(order.orderNumber);
  });

  it("leaves a later slot and a cancelled order alone", async () => {
    const { owner, customer, shop } = await setup();
    await booked(customer.id, shop.id, 5 * HOUR);
    await booked(customer.id, shop.id, HOUR, "CANCELLED");
    await sendScheduledDeliveryReminders();
    expect(await remindersFor(owner.id)).toHaveLength(0);
  });
});
