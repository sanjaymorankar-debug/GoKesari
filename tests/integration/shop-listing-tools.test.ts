/**
 * My products tools (owner 30-Nov-2026, docs/made-in-india-filter-2026-11):
 *  - a shop sets the country of origin of a product it sells (normalised, audited), but may not
 *    overwrite a value already set on a product other shops sell too;
 *  - the in-shop price becomes the online price for chosen listings, one or all at once.
 */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({ auth: async () => null, handlers: {}, signIn: async () => {}, signOut: async () => {} }));

import { db } from "@/server/db";
import { auditLogs, products, shopProducts } from "@/server/db/schema";
import { listShopListings } from "@/server/services/shop-product-setup";
import { matchInShopPrices, setListingOrigin } from "@/server/services/shop-listing-tools";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

const actorOf = (u: { id: string }) => ({ id: u.id, role: "SHOP_OWNER" as const });

describe("My products: country of origin", () => {
  beforeEach(resetDatabase);

  it("lets the only shop selling a staff-added product set and change it, normalised and audited", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { status: "APPROVED" });
    const category = await createCategory();
    const product = await createProduct(category.id, { name: "Desi Ghee" });
    const sp = await createShopProduct(shop.id, product.id);

    expect((await setListingOrigin(shop.id, sp.id, "Made in India", actorOf(owner))).countryOfOrigin).toBe("India");
    const [row] = await listShopListings(shop.id);
    expect(row.countryOfOrigin).toBe("India");

    // Only this shop sells it, so it may correct its own earlier answer.
    expect((await setListingOrigin(shop.id, sp.id, "nepal", actorOf(owner))).countryOfOrigin).toBe("Nepal");
    expect((await setListingOrigin(shop.id, sp.id, null, actorOf(owner))).countryOfOrigin).toBeNull();

    const audits = await db.select().from(auditLogs).where(eq(auditLogs.action, "product.origin_changed"));
    expect(audits).toHaveLength(3);
  });

  it("fills an empty value on a shared product but will not overwrite another shop's answer", async () => {
    const a = await createUser({ role: "SHOP_OWNER" });
    const b = await createUser({ role: "SHOP_OWNER" });
    const shopA = await createShop(a.id, { status: "APPROVED" });
    const shopB = await createShop(b.id, { status: "APPROVED" });
    const category = await createCategory();
    const product = await createProduct(category.id, { name: "Basmati Rice" });
    const spA = await createShopProduct(shopA.id, product.id);
    const spB = await createShopProduct(shopB.id, product.id);

    await setListingOrigin(shopA.id, spA.id, "India", actorOf(a));
    await expect(setListingOrigin(shopB.id, spB.id, "Pakistan", actorOf(b))).rejects.toThrow(/Other shops sell this product/);
    const [p] = await db.select({ c: products.countryOfOrigin }).from(products).where(eq(products.id, product.id));
    expect(p.c).toBe("India");

    // Not their shop: refused before anything is read.
    await expect(setListingOrigin(shopA.id, spA.id, "India", actorOf(b))).rejects.toThrow(/does not belong to you/);
    // A listing from another shop cannot be reached through this shop.
    await expect(setListingOrigin(shopA.id, spB.id, "India", actorOf(a))).rejects.toThrow(/not found/i);
  });
});

describe("My products: same price in shop as online", () => {
  beforeEach(resetDatabase);

  it("copies the online price into the in-shop price for the chosen listings only", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { status: "APPROVED" });
    const category = await createCategory();
    const p1 = await createProduct(category.id, { name: "Milk" });
    const p2 = await createProduct(category.id, { name: "Curd" });
    const p3 = await createProduct(category.id, { name: "Paneer" });
    const differ = await createShopProduct(shop.id, p1.id, { onlinePricePaise: 6000, offlinePricePaise: 5500, offlineSaleEnabled: true });
    const noOffline = await createShopProduct(shop.id, p2.id, { onlinePricePaise: 4000, offlinePricePaise: null, offlineSaleEnabled: false });
    const same = await createShopProduct(shop.id, p3.id, { onlinePricePaise: 9000, offlinePricePaise: 9000, offlineSaleEnabled: true });

    const listed = await listShopListings(shop.id);
    expect(listed.filter((r) => r.inShopPriceDiffers).map((r) => r.name).sort()).toEqual(["Curd", "Milk"]);

    const result = await matchInShopPrices(shop.id, [differ.id, noOffline.id, same.id], actorOf(owner));
    expect(result).toEqual({ matched: 2, unchanged: 1, errors: [] });

    const rows = await db
      .select({ id: shopProducts.id, off: shopProducts.offlinePricePaise, on: shopProducts.offlineSaleEnabled })
      .from(shopProducts)
      .where(and(eq(shopProducts.shopId, shop.id)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(differ.id)).toMatchObject({ off: 6000, on: true });
    expect(byId.get(noOffline.id)).toMatchObject({ off: 4000, on: true });
    expect(byId.get(same.id)).toMatchObject({ off: 9000, on: true });
    expect((await listShopListings(shop.id)).some((r) => r.inShopPriceDiffers)).toBe(false);

    const other = await createUser({ role: "SHOP_OWNER" });
    await expect(matchInShopPrices(shop.id, [differ.id], actorOf(other))).rejects.toThrow(/does not belong to you/);
  });
});
