/** docs/seller-dashboard-2026-12: the seller home's sales by day, in the shop's local calendar. */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { orders } from "@/server/db/schema";
import { getShopSalesByDay } from "@/server/services/shop-today";
import { createShop, createUser, resetDatabase } from "../helpers/fixtures";

beforeEach(async () => {
  await resetDatabase();
});

describe("getShopSalesByDay", () => {
  it("gives every day once, today last, without cancelled orders or other shops'", async () => {
    const customer = await createUser({ role: "CUSTOMER" });
    const shop = await createShop((await createUser({ role: "SHOP_OWNER" })).id);
    const other = await createShop((await createUser({ role: "SHOP_OWNER" })).id);
    let n = 0;
    const order = async (shopId: string, totalPaise: number, daysAgo: number, status: "DELIVERED" | "CONFIRMED" | "CANCELLED" = "DELIVERED") => {
      const [o] = await db.insert(orders).values({ orderNumber: `T-${++n}`, userId: customer.id, shopId, subtotalPaise: totalPaise, totalPaise, status }).returning();
      await db.update(orders).set({ createdAt: new Date(Date.now() - daysAgo * 86_400_000) }).where(eq(orders.id, o.id));
    };
    await order(shop.id, 10_000, 0);
    await order(shop.id, 5_000, 0, "CONFIRMED");
    await order(shop.id, 99_000, 0, "CANCELLED");
    await order(shop.id, 7_000, 3);
    await order(shop.id, 1_000, 40);
    await order(other.id, 50_000, 0);

    const days = await getShopSalesByDay(shop.id);
    expect(days).toHaveLength(14);
    expect(new Set(days.map((d) => d.date)).size).toBe(14);
    expect(days.at(-1)).toMatchObject({ date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), salesPaise: 15_000, orders: 2 });
    expect(days.at(-4)).toMatchObject({ salesPaise: 7_000, orders: 1 });
    expect(days.reduce((sum, d) => sum + d.salesPaise, 0)).toBe(22_000);
  });
});
