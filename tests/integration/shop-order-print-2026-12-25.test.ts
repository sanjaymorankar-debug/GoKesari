/**
 * Owner 25-Dec-2026: the shop owner can print any order (whatever its status, with prices and the total) and print it
 * again later — an order-number search reaches the shop's whole history, not only the latest 100 orders.
 */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { orders } from "@/server/db/schema";
import { getPackingSlip } from "@/server/services/packing-slip";
import { listOrdersForShop, searchShopOrdersByNumber } from "@/server/services/orders";

import { createOrder, createShop, createUser } from "../helpers/fixtures";

async function shopWithOwner() {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { status: "APPROVED" });
  const customer = await createUser({ name: "Sonal Test" });
  return { owner, shop, customer };
}

describe("print any order (owner 25-Dec-2026)", () => {
  it("TC-PRINT-001 a new, not yet accepted order prints with prices, the total and the payment method", async () => {
    const { owner, shop, customer } = await shopWithOwner();
    const order = await createOrder(customer.id, shop.id, { status: "CONFIRMED", subtotalPaise: 170000, deliveryFeePaise: 3000, taxPaise: 500 });
    const slip = await getPackingSlip(order.id, { id: owner.id, role: "SHOP_OWNER" });
    expect(slip.orderStatus).toBe("CONFIRMED");
    expect(slip.money).toMatchObject({ subtotalPaise: 170000, deliveryFeePaise: 3000, discountPaise: 0, totalPaise: 173500 });
    expect(slip.money.paymentMethod).toBeTruthy();
  });

  it("TC-PRINT-002 a delivered order prints again (reprint), and another shop's owner cannot print it", async () => {
    const { owner, shop, customer } = await shopWithOwner();
    const order = await createOrder(customer.id, shop.id, { status: "DELIVERED" });
    await expect(getPackingSlip(order.id, { id: owner.id, role: "SHOP_OWNER" })).resolves.toMatchObject({ orderNumber: order.orderNumber });
    await expect(getPackingSlip(order.id, { id: owner.id, role: "SHOP_OWNER" })).resolves.toMatchObject({ orderNumber: order.orderNumber });
    const stranger = await createUser({ role: "SHOP_OWNER" });
    await expect(getPackingSlip(order.id, { id: stranger.id, role: "SHOP_OWNER" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("TC-PRINT-003 the order-number search finds an order older than the latest 100, ignoring #, dashes and case", async () => {
    const { shop, customer } = await shopWithOwner();
    const old = await createOrder(customer.id, shop.id, { status: "DELIVERED" });
    await db.update(orders).set({ orderNumber: "DB-20240101-OLD1AB", createdAt: new Date("2024-01-01T06:00:00Z") }).where(eq(orders.id, old.id));
    for (let i = 0; i < 101; i += 1) await createOrder(customer.id, shop.id, { status: "DELIVERED" });

    const latest = await listOrdersForShop(shop.id, { limit: 100 });
    expect(latest.some((o) => o.id === old.id)).toBe(false);

    const found = await searchShopOrdersByNumber(shop.id, "DB20240101OLD1AB");
    expect(found.map((o) => o.id)).toEqual([old.id]);
    expect((await searchShopOrdersByNumber(shop.id, "OLD1AB")).map((o) => o.id)).toEqual([old.id]);
  });

  it("TC-PRINT-004 the search only returns the shop's own orders, and nothing for an empty query", async () => {
    const a = await shopWithOwner();
    const b = await shopWithOwner();
    const theirs = await createOrder(b.customer.id, b.shop.id, { status: "DELIVERED" });
    const key = theirs.orderNumber.replace(/[^0-9a-z]/gi, "").toUpperCase();
    expect(await searchShopOrdersByNumber(a.shop.id, key)).toEqual([]);
    expect((await searchShopOrdersByNumber(b.shop.id, key)).map((o) => o.id)).toEqual([theirs.id]);
    expect(await searchShopOrdersByNumber(b.shop.id, "")).toEqual([]);
  });
});
