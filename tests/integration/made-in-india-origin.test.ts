/**
 * docs/made-in-india-filter-2026-11: a shop owner's new product carries the pack's country of
 * origin, stored in its normal spelling, and the /search "Made in India" filter finds it.
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { products, shopProducts } from "@/server/db/schema";
import { createProductForShop, listStorefrontProducts } from "@/server/services/catalogue";
import { createCategory, createShop, createUser, resetDatabase } from "../helpers/fixtures";

describe("country of origin on a shop owner's new product", () => {
  beforeEach(resetDatabase);

  it("stores it normalised and the Made in India filter keeps only India", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { shopType: "DAIRY", status: "APPROVED" });
    const category = await createCategory({ department: "DAIRY", name: "Milk" });
    const actor = { id: owner.id, role: "SHOP_OWNER" as const };
    const make = (name: string, countryOfOrigin: string | null) =>
      createProductForShop(
        {
          shopId: shop.id,
          categoryId: category.id,
          name,
          unit: "L",
          countryOfOrigin,
          onlineSaleEnabled: true,
          onlinePricePaise: 5000,
          isAvailable: true,
        },
        actor,
        true,
      );

    const desi = await make("Desi Cow Milk", "Made in India");
    const imported = await make("Imported Oat Milk", "made in sweden");
    const unknown = await make("Plain Milk", null);

    const origin = async (id: string) =>
      (await db.select({ c: products.countryOfOrigin }).from(products).where(eq(products.id, id)))[0]?.c;
    expect(await origin(desi.product.id)).toBe("India");
    expect(await origin(imported.product.id)).toBe("Sweden");
    expect(await origin(unknown.product.id)).toBeNull();

    // New listings start with no stock; give them some so customers see them.
    await db.update(shopProducts).set({ onlineStock: 5 }).where(eq(shopProducts.shopId, shop.id));
    const all = await listStorefrontProducts({ shopId: shop.id });
    const india = await listStorefrontProducts({ shopId: shop.id, madeInIndia: true });
    expect(all.map((p) => p.productName).sort()).toEqual(["Desi Cow Milk", "Imported Oat Milk", "Plain Milk"]);
    expect(india.map((p) => p.productName)).toEqual(["Desi Cow Milk"]);
  });
});
