/**
 * docs/food-pack-sizes-2026-12 (owner, 02-Dec-2026): a food shop lists a product in 250 g / 500 g /
 * 1 kg packs before it has prices ("Price coming soon"), sets each pack's price and In stock state
 * later, and customers buy a chosen pack — cart, checkout and the order all carry it.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { cartItems, orderItems, productImages, shopProducts } from "@/server/db/schema";
import { addToCart, getCart } from "@/server/services/cart";
import { listStorefrontProducts } from "@/server/services/catalogue";
import { setListingPacks } from "@/server/services/listing-packs";
import { checkout } from "@/server/services/orders";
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

beforeEach(resetDatabase);

async function sweetShop() {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { shopType: "SWEET_SHOP", latitude: 0, longitude: 0 });
  const category = await createCategory({ department: "SWEET_SHOP", name: "Sweets" });
  const ladoo = await createProduct(category.id, { name: "Besan Ladoo", unit: "pcs" });
  // A listing as the bulk upload leaves it: no price, no counted stock.
  const sp = await createShopProduct(shop.id, ladoo.id, { onlinePricePaise: null, onlineSaleEnabled: false, onlineStock: 0 });
  return { owner, shop, sp };
}

const all3 = (prices: (number | null)[], inStock = [true, true, true]) =>
  [250, 500, 1000].map((grams, i) => ({ grams, pricePaise: prices[i], inStock: inStock[i] }));

describe("food pack sizes", () => {
  it("shows an unpriced pack listing to customers but refuses to sell an unpriced pack", async () => {
    const { owner, shop, sp } = await sweetShop();
    await setListingPacks(shop.id, sp.id, all3([null, null, null]), owner);

    const listed = await listStorefrontProducts({ shopId: shop.id });
    expect(listed.map((p) => p.productName)).toEqual(["Besan Ladoo"]);
    expect(listed[0].packOptions?.map((p) => [p.label, p.pricePaise])).toEqual([
      ["250 g", null],
      ["500 g", null],
      ["1 kg", null],
    ]);

    const { user } = await createUserWithWallet({ balancePaise: 500_000 });
    await expect(addToCart(user.id, sp.id, 1, "500g")).rejects.toThrow(/not priced yet/);
  });

  it("sells chosen packs at their own prices; the order names the pack", async () => {
    const { owner, shop, sp } = await sweetShop();
    await setListingPacks(shop.id, sp.id, all3([12000, 22000, 42000]), owner);
    const [row] = await db.select().from(shopProducts).where(eq(shopProducts.id, sp.id));
    expect(row.onlinePricePaise).toBe(12000);
    expect(row.trackInventory).toBe(false);

    const { user } = await createUserWithWallet({ balancePaise: 500_000 });
    await addToCart(user.id, sp.id, 2, "500g");
    await addToCart(user.id, sp.id, 1, "1kg");
    await addToCart(user.id, sp.id, 1, "500g");
    const lines = await db.select().from(cartItems).where(eq(cartItems.shopProductId, sp.id));
    expect(lines.map((l) => [l.packKey, l.quantity]).sort()).toEqual([
      ["1kg", 1],
      ["500g", 3],
    ]);

    const cart = await getCart(user.id);
    const priced = cart.groups[0].lines.map((l) => [l.productName, l.unitPricePaise, l.lineTotalPaise, l.purchasable]).sort();
    expect(priced).toEqual([
      ["Besan Ladoo (1 kg)", 42000, 42000, true],
      ["Besan Ladoo (500 g)", 22000, 66000, true],
    ]);
    expect(cart.subtotalPaise).toBe(108000);

    const { orders } = await checkout({ userId: user.id, addressId: await deliveryAddressId(user.id), requestId: `packs-${user.id}` });
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orders[0].id));
    expect(items.map((i) => [i.productNameSnapshot, i.packKey, i.packLabel, i.unitPricePaise, i.lineTotalPaise]).sort()).toEqual([
      ["Besan Ladoo (1 kg)", "1kg", "1 kg", 42000, 42000],
      ["Besan Ladoo (500 g)", "500g", "500 g", 22000, 66000],
    ]);
  });

  it("refuses an out-of-stock pack and flags it in the cart", async () => {
    const { owner, shop, sp } = await sweetShop();
    await setListingPacks(shop.id, sp.id, all3([12000, 22000, 42000]), owner);
    const { user } = await createUserWithWallet({ balancePaise: 500_000 });
    await addToCart(user.id, sp.id, 1, "250g");

    await setListingPacks(shop.id, sp.id, all3([12000, 22000, 42000], [false, true, true]), owner);
    await expect(addToCart(user.id, sp.id, 1, "250g")).rejects.toThrow(/out of stock/);
    const cart = await getCart(user.id);
    expect(cart.groups[0].lines[0]).toMatchObject({ purchasable: false, unavailableReason: "The 250 g pack is out of stock." });
  });

  it("sells volumes with their own MRP, and the order records the pack's MRP", async () => {
    const { owner, shop, sp } = await sweetShop();
    const ml = (grams: number, pricePaise: number, mrpPaise: number) => ({ grams, unit: "ml" as const, pricePaise, mrpPaise, inStock: true });
    await expect(setListingPacks(shop.id, sp.id, [ml(200, 9000, 8000)], owner)).rejects.toThrow(/above its MRP/);
    await setListingPacks(shop.id, sp.id, [ml(1000, 30000, 35000), ml(200, 7000, 8000)], owner);
    const { user } = await createUserWithWallet({ balancePaise: 500_000 });
    await addToCart(user.id, sp.id, 1, "1l");
    const { orders } = await checkout({ userId: user.id, addressId: await deliveryAddressId(user.id), requestId: `ml-${user.id}` });
    const [item] = await db.select().from(orderItems).where(eq(orderItems.orderId, orders[0].id));
    expect(item).toMatchObject({ productNameSnapshot: "Besan Ladoo (1 L)", unitPricePaise: 30000, mrpPaise: 35000 });
  });

  it("works for a shop that does not sell food too (every shop type, owner 24-Dec-2026)", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { shopType: "GENERAL_TRADING", latitude: 0, longitude: 0 });
    const category = await createCategory({ department: "GENERAL_TRADING", name: "Puja" });
    const camphor = await createProduct(category.id, { name: "Bhimseni Camphor" });
    const sp = await createShopProduct(shop.id, camphor.id);
    const packs = await setListingPacks(shop.id, sp.id, [
      { grams: 100, pricePaise: 5000, inStock: true },
      { grams: 500, pricePaise: 130000, inStock: true },
    ], owner);
    expect(packs?.map((p) => p.key)).toEqual(["100g", "500g"]);
    const { user } = await createUserWithWallet({ balancePaise: 500_000 });
    await addToCart(user.id, sp.id, 1, "500g");
    const cart = await getCart(user.id);
    expect(cart.groups[0].lines[0]).toMatchObject({ packKey: "500g", lineTotalPaise: 130000 });
  });

  it("sells same-price items as one product with a fragrance choice (owner 24-Dec-2026)", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { shopType: "GENERAL_TRADING", latitude: 0, longitude: 0 });
    const category = await createCategory({ department: "GENERAL_TRADING", name: "Agarbatti" });
    const sticks = await createProduct(category.id, { name: "Daily Use Agarbatti 500g" });
    const sp = await createShopProduct(shop.id, sticks.id);
    const opt = (grams: number, label: string, inStock = true) => ({ grams, unit: "opt" as const, label, pricePaise: 15000, mrpPaise: 15000, inStock });
    await expect(setListingPacks(shop.id, sp.id, [opt(1, "Gulab"), { grams: 2, unit: "opt" as const, pricePaise: 15000, inStock: true }], owner)).rejects.toThrow(/name/);
    await expect(setListingPacks(shop.id, sp.id, [opt(1, "Gulab"), opt(2, " gulab ")], owner)).rejects.toThrow(/twice/);
    const packs = await setListingPacks(shop.id, sp.id, [opt(1, "Gulab"), opt(2, "Fruti Garden"), opt(3, "Fantsia", false)], owner);
    expect(packs?.map((p) => p.key)).toEqual(["opt-gulab", "opt-fruti-garden", "opt-fantsia"]);
    const { user } = await createUserWithWallet({ balancePaise: 500_000 });
    await expect(addToCart(user.id, sp.id, 1, "opt-fantsia")).rejects.toThrow();
    await addToCart(user.id, sp.id, 2, "opt-fruti-garden");
    const { orders } = await checkout({ userId: user.id, addressId: await deliveryAddressId(user.id), requestId: `opt-${user.id}` });
    const [item] = await db.select().from(orderItems).where(eq(orderItems.orderId, orders[0].id));
    expect(item).toMatchObject({ productNameSnapshot: "Daily Use Agarbatti 500g (Fruti Garden)", unitPricePaise: 15000 });
  });

  it("shows each pack's own photo when the shop chose one (owner 24-Dec-2026)", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { shopType: "GENERAL_TRADING", latitude: 0, longitude: 0 });
    const category = await createCategory({ department: "GENERAL_TRADING", name: "Puja" });
    const camphor = await createProduct(category.id, { name: "Bappa Morya Camphor" });
    const sp = await createShopProduct(shop.id, camphor.id);
    // The catalogue product's photo, then the listing's own: pouch first (primary), jar second.
    await db.insert(productImages).values([
      { productId: camphor.id, shopProductId: null, url: "https://img.test/catalogue.jpg", isPrimary: true },
      { productId: camphor.id, shopProductId: sp.id, url: "https://img.test/pouch.jpg", isPrimary: true, sortOrder: 0 },
      { productId: camphor.id, shopProductId: sp.id, url: "https://img.test/jar.jpg", sortOrder: 1 },
    ]);
    await expect(setListingPacks(shop.id, sp.id, [{ grams: 100, pricePaise: 5000, inStock: true, photo: 11 }], owner)).rejects.toThrow(/photo/);
    const packs = await setListingPacks(shop.id, sp.id, [
      { grams: 100, pricePaise: 5000, inStock: true, photo: 1 },
      { grams: 500, pricePaise: 130000, inStock: true, photo: 2 },
      { grams: 1000, pricePaise: 250000, inStock: true, photo: 5 },
    ], owner);
    expect(packs?.map((p) => p.photo)).toEqual([1, 2, 5]);
    const [row] = await listStorefrontProducts({ shopId: shop.id });
    expect(row.packOptions?.map((p) => [p.key, p.imageUrl ?? null])).toEqual([
      ["100g", "https://img.test/pouch.jpg"],
      ["500g", "https://img.test/jar.jpg"],
      // No fifth photo: the card keeps the main one.
      ["1kg", null],
    ]);
    // The address is worked out for customers, never stored.
    const [stored] = await db.select({ packOptions: shopProducts.packOptions }).from(shopProducts).where(eq(shopProducts.id, sp.id));
    expect(JSON.stringify(stored.packOptions)).not.toContain("img.test");
  });

  it("leaves ordinary listings as they were", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { latitude: 0, longitude: 0 });
    const category = await createCategory({ department: "DAIRY", name: "Milk" });
    const milk = await createProduct(category.id, { name: "Cow Milk", unit: "L" });
    const sp = await createShopProduct(shop.id, milk.id, { onlinePricePaise: 7000, onlineStock: 5 });
    const { user } = await createUserWithWallet({ balancePaise: 100_000 });
    await addToCart(user.id, sp.id, 2);
    const cart = await getCart(user.id);
    expect(cart.groups[0].lines[0]).toMatchObject({ productName: "Cow Milk", packKey: "", packLabel: null, lineTotalPaise: 14000 });
  });
  it("lets an admin (who may upload any shop's products) set another shop's pack prices, but not a stranger", async () => {
    const { shop, sp } = await sweetShop();
    const admin = await createUser({ role: "ADMIN" });
    await setListingPacks(shop.id, sp.id, all3([12500, 25000, 50000]), admin);
    const [row] = await db.select().from(shopProducts).where(eq(shopProducts.id, sp.id));
    expect(row.onlinePricePaise).toBe(12500);
    const stranger = await createUser({ role: "SHOP_OWNER" });
    await expect(setListingPacks(shop.id, sp.id, all3([1, 2, 3]), stranger)).rejects.toThrow(/belong|own shop/);
  });

});
