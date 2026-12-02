/**
 * My products: delete and restore (owner 02-Dec-2026). Deleted listings stay in the database, hidden from
 * My products and from customers, and come back as they were from the "Deleted" tab; one, many or all at once.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({ auth: async () => null, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { db } from "@/server/db";
import { auditLogs, shopProducts } from "@/server/db/schema";
import { deleteListings, listDeletedListings, listShopListings, restoreListings } from "@/server/services/shop-product-setup";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

const actorOf = (u: { id: string }) => ({ id: u.id, role: "SHOP_OWNER" as const });

describe("My products: delete and restore", () => {
  beforeEach(resetDatabase);

  it("hides deleted listings, lists them under Deleted, and restores them as they were", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { status: "APPROVED" });
    const category = await createCategory();
    const [milk, curd, ghee] = await Promise.all(["Milk", "Curd", "Ghee"].map((name) => createProduct(category.id, { name })));
    const spMilk = await createShopProduct(shop.id, milk.id, { onlinePricePaise: 6000, onlineStock: 10, isAvailable: true });
    const spCurd = await createShopProduct(shop.id, curd.id, { onlinePricePaise: 4000, onlineStock: 5, isAvailable: true });
    await createShopProduct(shop.id, ghee.id, { onlinePricePaise: 50000, onlineStock: 2, isAvailable: true });

    expect(await deleteListings(shop.id, [spMilk.id, spCurd.id, spMilk.id], actorOf(owner))).toEqual({ deleted: 2 });
    expect((await listShopListings(shop.id)).map((r) => r.name)).toEqual(["Ghee"]);
    const deleted = await listDeletedListings(shop.id, actorOf(owner));
    expect(deleted.map((r) => r.name).sort()).toEqual(["Curd", "Milk"]);
    // Still in the database, hidden.
    const [row] = await db.select().from(shopProducts).where(eq(shopProducts.id, spMilk.id));
    expect(row.deletedAt).not.toBeNull();
    expect(row.isAvailable).toBe(false);

    // Deleting again changes nothing.
    expect(await deleteListings(shop.id, [spMilk.id], actorOf(owner))).toEqual({ deleted: 0 });

    expect(await restoreListings(shop.id, [spMilk.id], actorOf(owner))).toEqual({ restored: 1 });
    const [back] = await db.select().from(shopProducts).where(eq(shopProducts.id, spMilk.id));
    expect(back.deletedAt).toBeNull();
    expect(back.isAvailable).toBe(true);
    expect(back.onlinePricePaise).toBe(6000);
    expect(Number(back.onlineStock)).toBe(10);
    expect((await listShopListings(shop.id)).map((r) => r.name).sort()).toEqual(["Ghee", "Milk"]);
    expect((await listDeletedListings(shop.id, actorOf(owner))).map((r) => r.name)).toEqual(["Curd"]);

    const actions = (await db.select({ a: auditLogs.action }).from(auditLogs)).map((r) => r.a);
    expect(actions).toContain("shop_product.removed");
    expect(actions).toContain("shop_product.restored");
  });

  it("touches only the owner's own shop", async () => {
    const a = await createUser({ role: "SHOP_OWNER" });
    const b = await createUser({ role: "SHOP_OWNER" });
    const shopA = await createShop(a.id, { status: "APPROVED" });
    const shopB = await createShop(b.id, { status: "APPROVED" });
    const category = await createCategory();
    const product = await createProduct(category.id, { name: "Rice" });
    const spA = await createShopProduct(shopA.id, product.id);
    const spB = await createShopProduct(shopB.id, product.id);

    await expect(deleteListings(shopA.id, [spA.id], actorOf(b))).rejects.toThrow(/does not belong to you/);
    await expect(listDeletedListings(shopA.id, actorOf(b))).rejects.toThrow(/does not belong to you/);
    // Another shop's listing cannot be reached through this shop.
    expect(await deleteListings(shopA.id, [spB.id], actorOf(a))).toEqual({ deleted: 0 });
    await expect(deleteListings(shopA.id, [], actorOf(a))).rejects.toThrow(/at least one/);
  });
});
