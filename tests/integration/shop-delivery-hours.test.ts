/**
 * Owner 08-Dec-2026: a shop can stay open but deliver only at set times. Outside
 * its delivery hours a delivery order is refused (pickup still works) and
 * scheduled delivery slots stay inside the delivery hours.
 */
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { orders, platformSettings, shops } from "@/server/db/schema";
import { addToCart } from "@/server/services/cart";
import { checkout } from "@/server/services/orders";
import { listScheduledSlots } from "@/server/services/scheduled-slots";
import { clearRuleCache, setRule } from "@/server/services/settings";
import {
  createCategory,
  createProduct,
  createShop,
  createShopProduct,
  createUser,
  createUserWithWallet,
  deliveryAddressId,
  resetDatabase,
} from "../helpers/fixtures";

const days = (open: string, close: string, closed = false) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open, close, closed }));
const OPEN_24H = days("00:00", "23:59");
/** Delivery hours with no delivery day: always outside them, whatever the real clock says. */
const NEVER = days("09:00", "21:00", true);
const MONDAY_0915_IST = new Date("2026-10-05T03:45:00Z");

beforeEach(async () => {
  await resetDatabase();
  await db.delete(platformSettings).where(sql`${platformSettings.key} IN ('deliverySlots', 'scheduledSlots')`);
  clearRuleCache();
});

async function shopWithMilk(deliveryHours: { day: number; open: string; close: string; closed?: boolean }[]) {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const cat = await createCategory({ department: "DAIRY", name: "Milk" });
  const milk = await createProduct(cat.id, { name: "Cow Milk", unit: "L" });
  const shop = await createShop(owner.id, { name: "Dairy One" });
  await db.update(shops).set({ openingHours: OPEN_24H, deliveryHours }).where(eq(shops.id, shop.id));
  const sp = await createShopProduct(shop.id, milk.id, { onlinePricePaise: 7000, onlineStock: 50 });
  return { shop, sp };
}

async function customerWithCart(spId: string) {
  const { user } = await createUserWithWallet({ balancePaise: 500_000 });
  await addToCart(user.id, spId, 1);
  return user;
}

describe("delivery hours at checkout", () => {
  it("refuses a delivery order outside the delivery hours", async () => {
    const { shop, sp } = await shopWithMilk(NEVER);
    const user = await customerWithCart(sp.id);
    await expect(
      checkout({ userId: user.id, addressId: await deliveryAddressId(user.id), requestId: "dh-1", acknowledgeClosedShopIds: [shop.id] }),
    ).rejects.toThrow(/delivers only at set times/);
    expect(await db.select().from(orders).where(eq(orders.shopId, shop.id))).toHaveLength(0);
  });

  it("still takes a pickup order outside the delivery hours", async () => {
    const { shop, sp } = await shopWithMilk(NEVER);
    const user = await customerWithCart(sp.id);
    const result = await checkout({ userId: user.id, requestId: "dh-2", pickupAtShop: true, acknowledgeClosedShopIds: [shop.id] });
    expect(result.orders).toHaveLength(1);
  });

  it("takes a delivery order when no delivery hours are set", async () => {
    const { shop, sp } = await shopWithMilk([]);
    const user = await customerWithCart(sp.id);
    const result = await checkout({
      userId: user.id,
      addressId: await deliveryAddressId(user.id),
      requestId: "dh-3",
      acknowledgeClosedShopIds: [shop.id],
    });
    expect(result.orders).toHaveLength(1);
  });
});

describe("scheduled slots", () => {
  it("offer only slots inside the delivery hours", async () => {
    const admin = { id: (await createUser({ role: "ADMIN" })).id, role: "ADMIN" as const };
    await setRule("scheduledSlots", { enabled: true, slotMinutes: 120, daysAhead: 2, cutoffMinutes: 60 }, admin);
    const { shop } = await shopWithMilk(days("10:00", "14:00"));
    const { slots } = await listScheduledSlots(shop.id, MONDAY_0915_IST);
    expect(slots.filter((s) => s.date === "2026-10-06").map((s) => s.key)).toEqual(["2026-10-06@10:00", "2026-10-06@12:00"]);
  });
});
