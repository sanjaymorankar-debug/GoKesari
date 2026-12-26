/** docs/seo-2026-12: /sitemap.xml lists what customers can open, and nothing else. */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { featureFlags } from "@/server/db/schema";
import { siteOrigin } from "@/lib/seo";
import { buildSitemap } from "@/server/services/sitemap";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

beforeEach(async () => {
  await resetDatabase();
});

const owner = async () => (await createUser({ role: "SHOP_OWNER" })).id;

describe("buildSitemap", () => {
  it("lists live shops, products and categories once each, with the date they changed", async () => {
    const category = await createCategory({ department: "RESTAURANT", name: "Snacks" });
    const chivda = await createProduct(category.id, { name: "Chivda" });
    const paused = await createProduct(category.id, { name: "Not on sale" });
    const [one, two, empty] = [await createShop(await owner(), { name: "One" }), await createShop(await owner(), { name: "Two" }), await createShop(await owner(), { name: "Empty" })];
    const suspended = await createShop(await owner(), { name: "Gone", status: "SUSPENDED" });
    await createShopProduct(one.id, chivda.id);
    await createShopProduct(two.id, chivda.id);
    await createShopProduct(one.id, paused.id, { isActive: false });
    await createShopProduct(suspended.id, paused.id);

    const entries = await buildSitemap();
    const paths = entries.map((e) => e.url.replace(siteOrigin(), ""));
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.filter((p) => p.startsWith("/products/"))).toEqual([`/products/${chivda.id}`]);
    expect(paths.filter((p) => p.startsWith("/shops/")).sort()).toEqual([`/shops/${one.slug}`, `/shops/${two.slug}`].sort());
    expect(paths).toContain("/category/RESTAURANT");
    expect(paths).not.toContain("/category/ARCHITECT");
    expect(paths).not.toContain(`/shops/${empty.slug}`);
    expect(entries.find((e) => e.url.endsWith(chivda.id))!.lastModified).toBeInstanceOf(Date);
  });

  it("with grocery sections on, lists the sections that have products instead of the grocery categories", async () => {
    await db.insert(featureFlags).values({ key: "grocery_sections_enabled", enabled: true }).onConflictDoUpdate({ target: featureFlags.key, set: { enabled: true } });
    const fruits = await createCategory({ department: "GROCERY_KIRANA", name: "Fruits" });
    const banana = await createProduct(fruits.id, { name: "Banana" });
    const kirana = await createShop(await owner(), { name: "Kirana", shopType: "GROCERY_KIRANA" });
    await createShopProduct(kirana.id, banana.id);

    const paths = (await buildSitemap()).map((e) => e.url.replace(siteOrigin(), ""));
    expect(paths.filter((p) => p.startsWith("/grocery"))).toEqual(["/grocery", "/grocery?section=grocery-fruits"]);
    expect(paths).not.toContain("/category/GROCERY_KIRANA");
    await db.update(featureFlags).set({ enabled: false }).where(eq(featureFlags.key, "grocery_sections_enabled"));
  });

  it("never lists pages search engines are kept out of", async () => {
    const paths = (await buildSitemap()).map((e) => new URL(e.url).pathname);
    expect(paths).toContain("/");
    for (const blocked of ["/cart", "/search", "/signin", "/api"]) expect(paths.some((p) => p.startsWith(blocked))).toBe(false);
  });
});
