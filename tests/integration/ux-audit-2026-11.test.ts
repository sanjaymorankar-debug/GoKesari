/**
 * docs/ux-audit-2026-11: shop visibility threshold (A1), out-of-stock listings (A2),
 * "Notify me", the stock switch on add paths and the owner's "mark in stock" + undo (B).
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({ auth: async () => null, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { db } from "@/server/db";
import { notifications, notifyRequests, platformSettings, shopProducts, shops } from "@/server/db/schema";
import { RULES, type RuleValue } from "@/server/config/rules";
import { listStorefrontCategories, listStorefrontProducts } from "@/server/services/catalogue";
import { clearRuleCache } from "@/server/services/settings";
import { searchShops } from "@/server/services/shops";
import { addPickedProducts } from "@/server/services/shop-product-setup";
import { hiddenItemCounts, markHiddenItemsInStock, undoMarkInStock } from "@/server/ux-audit/hidden-items";
import { requestNotify, sweepNotifyRequests } from "@/server/ux-audit/notify-me";
import { buyableItemCounts } from "@/server/ux-audit/visibility";
import { createCategory, createProduct, createShop, createShopProduct, createUser, linkShopCategory, resetDatabase } from "../helpers/fixtures";

async function setUx(values: Partial<RuleValue<"uxAudit2026">>) {
  await db
    .insert(platformSettings)
    .values({ key: "uxAudit2026", value: { ...RULES.uxAudit2026.defaults, ...values } })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: { ...RULES.uxAudit2026.defaults, ...values } } });
  clearRuleCache();
}

async function shopWithItems(n: number, name: string, opts: { stock?: number } = {}) {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { name, shopType: "DAIRY" });
  const category = await createCategory({ department: "DAIRY", name: `Milk ${name}` });
  await linkShopCategory(shop.id, category.id);
  const items = [];
  for (let i = 0; i < n; i += 1) {
    const product = await createProduct(category.id, { name: `${name} item ${i}` });
    items.push(await createShopProduct(shop.id, product.id, { onlineStock: opts.stock ?? 5 }));
  }
  return { owner, shop, category, items };
}

describe("ux-audit 2026-11", () => {
  beforeEach(async () => {
    await resetDatabase();
    clearRuleCache();
  });

  it("A1: lists a shop only from the item threshold up; switch off lists every shop", async () => {
    const big = await shopWithItems(3, "Big");
    const small = await shopWithItems(1, "Small");
    await setUx({ shopVisibility: true, minVisibleItems: 3 });
    expect((await buyableItemCounts([big.shop.id, small.shop.id])).get(big.shop.id)).toBe(3);
    const listed = (await searchShops({ limit: 50 })).map((s) => s.name);
    expect(listed).toContain("Big");
    expect(listed).not.toContain("Small");
    expect((await searchShops({ limit: 50, includeComingSoon: true })).map((s) => s.name)).toContain("Small");
    await setUx({ shopVisibility: false });
    expect((await searchShops({ limit: 50 })).map((s) => s.name)).toEqual(expect.arrayContaining(["Big", "Small"]));
  });

  it("A2: out-of-stock listings come after the buyable ones only when asked", async () => {
    const { shop, category, items } = await shopWithItems(2, "Mixed");
    await db.update(shopProducts).set({ onlineStock: 0 }).where(eq(shopProducts.id, items[0].id));
    expect((await listStorefrontProducts({ shopId: shop.id })).map((p) => p.shopProductId)).toEqual([items[1].id]);
    const all = await listStorefrontProducts({ shopId: shop.id, includeOutOfStock: true });
    expect(all.map((p) => p.shopProductId)).toEqual([items[1].id, items[0].id]);
    expect((await listStorefrontCategories(shop.id, { includeOutOfStock: true })).find((c) => c.categoryId === category.id)?.count).toBe(2);
  });

  it("Notify me: one open request per target; the sweep tells the customer once the item is back", async () => {
    const { items } = await shopWithItems(1, "Back", { stock: 0 });
    const customer = await createUser({ role: "CUSTOMER" });
    await setUx({ showOutOfStock: true });
    expect(await requestNotify(customer.id, { shopProductId: items[0].id })).toEqual({ saved: true });
    expect(await requestNotify(customer.id, { shopProductId: items[0].id })).toEqual({ saved: false });
    expect((await sweepNotifyRequests()).items).toBe(0);
    await db.update(shopProducts).set({ onlineStock: 4 }).where(eq(shopProducts.id, items[0].id));
    expect((await sweepNotifyRequests()).items).toBe(1);
    const [req] = await db.select().from(notifyRequests).where(eq(notifyRequests.userId, customer.id));
    expect(req.notifiedAt).not.toBeNull();
    const sent = await db.select().from(notifications).where(eq(notifications.userId, customer.id));
    expect(sent.some((n) => n.title.startsWith("Back in stock"))).toBe(true);
  });

  it("Notify me: a shop that reaches the threshold is announced", async () => {
    const { shop, category } = await shopWithItems(1, "Growing");
    const customer = await createUser({ role: "CUSTOMER" });
    await setUx({ shopVisibility: true, minVisibleItems: 2 });
    await requestNotify(customer.id, { shopId: shop.id });
    expect((await sweepNotifyRequests()).shops).toBe(0);
    const product = await createProduct(category.id, { name: "Growing extra" });
    await createShopProduct(shop.id, product.id, { onlineStock: 3 });
    expect((await sweepNotifyRequests()).shops).toBe(1);
  });

  it("Notify me: an unknown, closed or removed shop or item is a 404 and saves nothing", async () => {
    const { shop, items } = await shopWithItems(3, "Listed", { stock: 0 });
    const hidden = await shopWithItems(1, "Pending");
    await db.update(shops).set({ status: "PENDING_APPROVAL" }).where(eq(shops.id, hidden.shop.id));
    await db.update(shopProducts).set({ isActive: false }).where(eq(shopProducts.id, items[1].id));
    await db.update(shopProducts).set({ deletedAt: new Date() }).where(eq(shopProducts.id, items[2].id));
    const customer = await createUser({ role: "CUSTOMER" });

    for (const shopId of [randomUUID(), hidden.shop.id]) {
      await expect(requestNotify(customer.id, { shopId })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Shop was not found." });
    }
    for (const shopProductId of [randomUUID(), hidden.items[0].id, items[1].id, items[2].id]) {
      await expect(requestNotify(customer.id, { shopProductId })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Product was not found." });
    }
    expect(await db.select().from(notifyRequests)).toHaveLength(0);

    await db.update(shops).set({ deletedAt: new Date() }).where(eq(shops.id, shop.id));
    await expect(requestNotify(customer.id, { shopId: shop.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(requestNotify(customer.id, { shopProductId: items[0].id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("B: mark hidden (stock 0) items in stock with the owner's tap, and undo it", async () => {
    const { owner, shop, items } = await shopWithItems(3, "Hidden", { stock: 0 });
    await db.update(shopProducts).set({ onlinePricePaise: null, offlinePricePaise: null, onlineSaleEnabled: false }).where(eq(shopProducts.id, items[2].id));
    expect(await hiddenItemCounts(shop.id)).toEqual({ stockZero: 2, needsPrice: 1, canUndo: false });
    const actor = { id: owner.id, role: "SHOP_OWNER" as const };
    expect(await markHiddenItemsInStock(shop.id, actor)).toEqual({ marked: 2 });
    expect((await listStorefrontProducts({ shopId: shop.id })).length).toBe(2);
    expect((await hiddenItemCounts(shop.id)).canUndo).toBe(true);
    expect(await undoMarkInStock(shop.id, actor)).toEqual({ restored: 2 });
    expect((await listStorefrontProducts({ shopId: shop.id })).length).toBe(0);
    const stranger = await createUser({ role: "SHOP_OWNER" });
    await expect(markHiddenItemsInStock(shop.id, { id: stranger.id, role: "SHOP_OWNER" })).rejects.toThrow();
  });

  it("B: with the stock switch on, picked products start in stock (quantity not tracked)", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { name: "Picker", shopType: "DAIRY" });
    const category = await createCategory({ department: "DAIRY", name: "Milk picker" });
    await linkShopCategory(shop.id, category.id);
    const product = await createProduct(category.id, { name: "Picked milk" });
    await db.execute(`update products set mrp_paise = 5000 where id = '${product.id}'` as never).catch(() => undefined);
    await setUx({ stockSwitch: true });
    await addPickedProducts(shop.id, [product.id], { id: owner.id, role: "SHOP_OWNER" });
    const [row] = await db.select().from(shopProducts).where(and(eq(shopProducts.shopId, shop.id), eq(shopProducts.productId, product.id)));
    expect(row.trackInventory).toBe(false);
    expect(row.stockPending).toBe(false);
  });
});
