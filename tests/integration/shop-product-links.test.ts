/** docs/seo-2026-12: the plain list pages of a large shop link every live product exactly once. */
import { beforeEach, expect, it } from "vitest";

import { LINKS_PER_PAGE } from "@/lib/product-list-pages";
import { listShopProductLinks } from "@/server/services/shop-browse";
import { createCategory, createProduct, createShop, createShopProduct, createUser, resetDatabase } from "../helpers/fixtures";

beforeEach(async () => {
  await resetDatabase();
});

it("covers every live product of the shop once, and nothing else", async () => {
  const category = await createCategory({ department: "RESTAURANT", name: "Snacks" });
  const [shop, other] = [await createShop((await createUser({ role: "SHOP_OWNER" })).id), await createShop((await createUser({ role: "SHOP_OWNER" })).id)];
  const live: string[] = [];
  for (let i = 0; i < LINKS_PER_PAGE + 3; i++) {
    const product = await createProduct(category.id, { name: `Item ${String(i).padStart(4, "0")}` });
    await createShopProduct(shop.id, product.id);
    live.push(product.id);
  }
  const [hidden, elsewhere] = [await createProduct(category.id, { name: "Hidden" }), await createProduct(category.id, { name: "Elsewhere" })];
  await createShopProduct(shop.id, hidden.id, { isActive: false });
  await createShopProduct(other.id, elsewhere.id);

  const [one, two, three] = [await listShopProductLinks(shop.id, 1), await listShopProductLinks(shop.id, 2), await listShopProductLinks(shop.id, 3)];
  expect([one.total, one.pages, one.items.length, two.items.length, three.items.length]).toEqual([live.length, 2, LINKS_PER_PAGE, 3, 0]);
  expect([...one.items, ...two.items].map((i) => i.productId)).toEqual(live);
});
