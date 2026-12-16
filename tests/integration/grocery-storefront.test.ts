/**
 * docs/grocery-supermarket-2026-12: the /grocery storefront counts and lists only grocery and
 * supermarket shops (own type or added type), resolves a section to a reused same-name category,
 * and finds items by their Marathi name and by Roman-letter words.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { parseBrowseFilters } from "@/lib/shop-browse";
import { db } from "@/server/db";
import { productLocalNames, shopAddedTypes } from "@/server/db/schema";
import { countGroceryProducts, listGrocerySections } from "@/server/grocery/storefront";
import { browseGrocery } from "@/server/services/shop-browse";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

beforeEach(async () => {
  await resetDatabase();
});

async function world() {
  // An older "Fruits" category (no grocery- slug): 0247 reuses it, and so must the storefront.
  const fruits = await createCategory({ name: "Fruits" });
  const banana = await createProduct(fruits.id, { name: "Banana", unit: "dozen" });
  await db.insert(productLocalNames).values({ productId: banana.id, nameHi: "केला", nameMr: "केळी", searchText: "banana | केला | केळी" });
  const kirana = await createShop((await createUser({ role: "SHOP_OWNER" })).id, { name: "Kirana One", shopType: "GROCERY_KIRANA" });
  const chemist = await createShop((await createUser({ role: "SHOP_OWNER" })).id, { name: "Chemist", shopType: "PHARMACY" });
  const supermart = await createShop((await createUser({ role: "SHOP_OWNER" })).id, { name: "Medi Mart", shopType: "PHARMACY" });
  await db.insert(shopAddedTypes).values({ shopId: supermart.id, shopTypeKey: "SUPERMARKET" });
  for (const shop of [kirana, chemist, supermart]) await createShopProduct(shop.id, banana.id);
  return { fruits, kirana, chemist, supermart };
}

describe("grocery storefront", () => {
  it("counts a section's listings from grocery and supermarket shops only", async () => {
    const { fruits } = await world();
    const sections = await listGrocerySections({ shopIds: null });
    expect(sections).toHaveLength(33);
    const fruit = sections.find((s) => s.slug === "grocery-fruits")!;
    expect(fruit.categoryId).toBe(fruits.id);
    expect(fruit.count).toBe(2); // Kirana One + Medi Mart (added SUPERMARKET), not Chemist
    const grains = sections.find((s) => s.slug === "grocery-grains-and-cereals")!;
    expect([grains.categoryId, grains.count]).toEqual([null, 0]);
  });

  it("limits to the shops that deliver to the customer", async () => {
    const { kirana } = await world();
    const sections = await listGrocerySections({ shopIds: [kirana.id] });
    expect(sections.find((s) => s.slug === "grocery-fruits")!.count).toBe(1);
  });

  it("lists a section and finds items by Marathi name and by Roman-letter word", async () => {
    const { fruits, kirana } = await world();
    const browse = (raw: Record<string, string>, shopIds: string[] | null = null) => browseGrocery(shopIds, parseBrowseFilters(raw));
    const section = await browse({ cat: fruits.name });
    expect(section.total).toBe(2);
    expect(section.items.map((i) => i.shopName).sort()).toEqual(["Kirana One", "Medi Mart"]);
    expect((await browse({}, [kirana.id])).items.map((i) => i.shopName)).toEqual(["Kirana One"]);
    expect(await countGroceryProducts({ shopIds: null })).toBe(2);

    expect((await browse({ q: "केळी" })).total).toBe(2);
    expect((await browse({ q: "kela" })).items.map((i) => i.productName)).toEqual(["Banana", "Banana"]);
    expect((await browse({ q: "atta" })).total).toBe(0);
  });

  it("lists everything in one run of screenfuls, each product once, sections in order", async () => {
    const { kirana } = await world();
    const rice = await createCategory({ name: "Rice" });
    for (let i = 0; i < 60; i++) {
      const p = await createProduct(rice.id, { name: `Rice ${String(i).padStart(2, "0")} ${i % 2 ? "1kg" : "5 kg"}` });
      await createShopProduct(kirana.id, p.id);
    }
    const none = parseBrowseFilters({});
    const first = await browseGrocery(null, none);
    const next = await browseGrocery(null, none, { offset: first.items.length });
    expect([first.total, first.searched, first.items.length, next.items.length]).toEqual([62, 62, 48, 14]);
    const all = [...first.items, ...next.items];
    expect(new Set(all.map((i) => i.shopProductId)).size).toBe(62);
    expect(new Set(all.map((i, n) => (all[n - 1]?.categoryName === i.categoryName ? "" : i.categoryName)).filter(Boolean)).size).toBe(2);
    expect(first.facets.categories.map((c) => [c.value, c.count]).sort()).toEqual([["Fruits", 2], ["Rice", 60]]);
    expect((await browseGrocery(null, { ...none, size: "5kg" })).total).toBe(30);
  });
});
