/** docs/seo-2026-12: /shops-in/kharadi-pune lists real, findable shops by distance. */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { findPlace, placeForShop } from "@/lib/places";
import { siteOrigin } from "@/lib/seo";
import { shopListLd } from "@/lib/structured-data";
import { db } from "@/server/db";
import { shops } from "@/server/db/schema";
import { listPlaceShops } from "@/server/services/places";
import { buildSitemap } from "@/server/services/sitemap";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

const kharadi = findPlace("kharadi-pune")!;
beforeEach(resetDatabase);

async function shopAt(name: string, latitude: string | null, longitude: string | null, options: { products?: boolean; status?: "APPROVED" | "SUSPENDED" } = {}) {
  const shop = await createShop((await createUser({ role: "SHOP_OWNER" })).id, { name, status: options.status ?? "APPROVED" });
  await db.update(shops).set({ latitude, longitude }).where(eq(shops.id, shop.id));
  if (options.products !== false) {
    const category = await createCategory({ department: "RESTAURANT", name: `Cat ${name}` });
    await createShopProduct(shop.id, (await createProduct(category.id, { name: `Item ${name}` })).id);
  }
  return shop;
}

describe("area page", () => {
  it("splits shops into the area and nearby, nearest first, and leaves out the rest", async () => {
    await shopAt("Two km", "18.562", "73.932");
    await shopAt("Centre", "18.558", "73.947");
    await shopAt("Wagholi", "18.574", "73.982");
    await shopAt("Mumbai", "19.076", "72.877");
    await shopAt("No location", null, null);
    await shopAt("Suspended", "18.558", "73.947", { status: "SUSPENDED" });
    const { core, near } = await listPlaceShops(kharadi);
    expect(core.map((s) => s.name)).toEqual(["Centre", "Two km"]);
    expect(near.map((s) => s.name)).toEqual(["Wagholi"]);
  });

  it("is in the sitemap only while the area has a listed shop", async () => {
    const has = async () => (await buildSitemap()).some((e) => e.url === `${siteOrigin()}/shops-in/kharadi-pune`);
    await shopAt("Wagholi", "18.574", "73.982");
    expect(await has()).toBe(false);
    await shopAt("Centre", "18.558", "73.947");
    expect(await has()).toBe(true);
  });

  it("a shop links to its area only when it is within reach", () => {
    expect(placeForShop({ latitude: "18.475", longitude: "73.959" })?.slug).toBe("kharadi-pune");
    expect(placeForShop({ latitude: "20.259", longitude: "75.136" })).toBeNull();
    expect(placeForShop({ latitude: null, longitude: null })).toBeNull();
  });

  it("lists the shops for search engines in page order", () => {
    expect(shopListLd("Shops", [{ name: "A", slug: "a" }])).toMatchObject({ "@type": "ItemList", numberOfItems: 1, itemListElement: [{ position: 1, url: `${siteOrigin()}/shops/a` }] });
  });
});
