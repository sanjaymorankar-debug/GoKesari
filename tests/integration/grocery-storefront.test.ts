/**
 * docs/grocery-supermarket-2026-12: the /grocery storefront counts and lists only grocery and
 * supermarket shops (own type or added type), resolves a section to a reused same-name category,
 * and finds items by their Marathi name and by Roman-letter words.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { expandGroceryQuery } from "@/lib/grocery/sections";
import { db } from "@/server/db";
import { productLocalNames, shopAddedTypes } from "@/server/db/schema";
import { listGroceryProducts, listGrocerySections } from "@/server/grocery/storefront";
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
    const { fruits } = await world();
    const section = await listGroceryProducts({ shopIds: null, categoryId: fruits.id, limit: 24, offset: 0 });
    expect(section.total).toBe(2);
    expect(section.items.map((i) => i.shopName).sort()).toEqual(["Kirana One", "Medi Mart"]);

    const marathi = await listGroceryProducts({ shopIds: null, query: "केळी", limit: 24, offset: 0 });
    expect(marathi.total).toBe(2);
    const roman = await listGroceryProducts({ shopIds: null, query: expandGroceryQuery("kela"), limit: 24, offset: 0 });
    expect(roman.items.map((i) => i.productName)).toEqual(["Banana", "Banana"]);
    expect((await listGroceryProducts({ shopIds: null, query: "atta", limit: 24, offset: 0 })).total).toBe(0);
  });
});
