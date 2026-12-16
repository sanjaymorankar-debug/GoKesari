/**
 * The shop page (/shops/[slug]) from the QA run of 24 Oct 2026: the real server
 * component runs against the real database and its output is rendered to HTML.
 *
 * TC-CAT-050 — a shop with more than 100 products shows every category, and a
 *   later category's products on ?cat=…; the rest arrives as the customer scrolls.
 * TC-FLD-055 — the shop description keeps its line breaks (text still escaped).
 * TC-CAT-008 — a card shows the MRP struck through and "x% off".
 */
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("next/link", async () => {
  const React = await import("react");
  return { default: ({ href, children }: { href: string; children?: React.ReactNode }) => React.createElement("a", { href }, children) };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("@/server/auth", () => ({
  auth: async () => null,
  handlers: {},
  signIn: async () => {},
  signOut: async () => {},
}));
vi.mock("@/server/authz/guards", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/authz/guards")>()),
  getCurrentUser: async () => null,
}));

import { GET as browseRoute } from "@/app/api/shops/[id]/browse/route";
import ShopPage from "@/app/shops/[slug]/page";
import { db } from "@/server/db";
import { productCategories, products, shopProducts, shops } from "@/server/db/schema";
import { createCategory, createShop, createUser, linkShopCategory, resetDatabase } from "../helpers/fixtures";

const render = async (slug: string, query: Record<string, string> = {}) =>
  renderToStaticMarkup(await ShopPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(query) }));

const call = (id: string, query: string) =>
  browseRoute(new Request(`http://localhost/api/shops/${id}/browse?${query}`) as never, { params: Promise.resolve({ id }) });
const browse = async (id: string, query: string) =>
  (await (await call(id, query)).json()) as { items: { productName: string; onlineStock: number }[]; total: number };

beforeEach(resetDatabase);

async function bigShop() {
  const owner = await createUser({ role: "SHOP_OWNER" });
  const shop = await createShop(owner.id, { name: "Big Shop C" });
  const big = await createCategory({ name: "Bulk Goods" });
  const late = await createCategory({ name: "Late Category" });
  await db.update(productCategories).set({ sortOrder: 0 }).where(eq(productCategories.id, big.id));
  await db.update(productCategories).set({ sortOrder: 99 }).where(eq(productCategories.id, late.id));
  const rows = await db
    .insert(products)
    .values([
      ...Array.from({ length: 110 }, (_, i) => ({ categoryId: big.id, name: `Bulk ${String(i).padStart(3, "0")}`, slug: `bulk-${i}-${Date.now()}`, unit: "kg" })),
      { categoryId: late.id, name: "Late Only Product", slug: `late-${Date.now()}`, unit: "piece", mrpPaise: 6000 },
    ])
    .returning({ id: products.id, categoryId: products.categoryId });
  await linkShopCategory(shop.id, big.id);
  await linkShopCategory(shop.id, late.id);
  await db.insert(shopProducts).values(
    rows.map((p) => ({ shopId: shop.id, productId: p.id, onlineSaleEnabled: true, onlinePricePaise: p.categoryId === late.id ? 5800 : 1000, onlineStock: 5 })),
  );
  return shop;
}

describe("TC-CAT-050: every category of a big shop is reachable", () => {
  it("lists the later category as a tab and shows its products on ?cat=", async () => {
    const shop = await bigShop();
    const first = await render(shop.slug);
    expect(first).toContain("Late Category");
    expect(first).toContain("Bulk 000");
    expect(first).not.toContain("Late Only Product");

    const late = await render(shop.slug, { cat: "Late Category" });
    expect(late).toContain("Late Only Product");
    expect(late).not.toContain("Bulk 000");

    // The big category scrolls on through all 110 (docs/shop-one-page-2026-12): the third request holds the last.
    const lastChunk = await browse(shop.id, "cat=Bulk+Goods&offset=96");
    expect(lastChunk.total).toBe(110);
    expect(lastChunk.items.map((p) => p.productName)).toContain("Bulk 109");
    expect(lastChunk.items).toHaveLength(14);
  });

  it("every product of the shop arrives once while scrolling, and no stock count is sent", async () => {
    const shop = await bigShop();
    const seen: string[] = [];
    for (let offset = 0; offset < 111; offset += 48) {
      const { items } = await browse(shop.id, `offset=${offset}`);
      seen.push(...items.map((p) => p.productName));
    }
    expect(seen).toHaveLength(111);
    expect(new Set(seen).size).toBe(111);
    await db.update(shopProducts).set({ onlineStock: 5000 }).where(eq(shopProducts.shopId, shop.id));
    expect(Math.max(...(await browse(shop.id, "")).items.map((p) => p.onlineStock))).toBe(99);
  });

  it("searches this shop's products only, never by the shop's own name", async () => {
    const shop = await bigShop();
    await db.update(shops).set({ name: "Sarvottam Late Agarbatti" }).where(eq(shops.id, shop.id));
    const found = await browse(shop.id, "q=late");
    expect(found.items.map((p) => p.productName)).toEqual(["Late Only Product"]);
    expect((await browse(shop.id, "q=sarvottam")).total).toBe(0);
    const html = await render(shop.slug, { q: "nothinglikethis" });
    expect(html).toContain('data-testid="shop-no-match"');
  });

  it("a shop that is not live, or a bad id, is a 404", async () => {
    const shop = await bigShop();
    await db.update(shops).set({ status: "SUSPENDED" }).where(eq(shops.id, shop.id));
    expect((await call(shop.id, "")).status).toBe(404);
    expect((await call("nope", "")).status).toBe(404);
  });

  it("TC-CAT-008: a card shows the MRP struck through and the discount", async () => {
    const shop = await bigShop();
    const html = await render(shop.slug, { cat: "Late Category" });
    expect(html).toMatch(/data-testid="card-mrp">MRP <span class="line-through">(<[^>]+>)*₹60</);
    expect(html).toContain("3% off");
  });
});

describe("TC-FLD-055: the shop description keeps its line breaks", () => {
  it("renders with whitespace-pre-line and escapes markup", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const shop = await createShop(owner.id, { name: "Lines Dairy" });
    await db.update(shops).set({ description: "Fresh milk daily\nOpen on Sundays\n<b>bold</b>" }).where(eq(shops.id, shop.id));
    const html = await render(shop.slug);
    expect(html).toMatch(/class="[^"]*whitespace-pre-line[^"]*"[^>]*>Fresh milk daily\nOpen on Sundays\n&lt;b&gt;bold&lt;\/b&gt;/);
  });
});

describe("TC-DISC-002: a shop not taking orders stays listed, with a notice (owner, 24 Oct 2026)", () => {
  it("shows the not-taking-orders banner on a paused shop's page, and none on an open one", async () => {
    const owner = await createUser({ role: "SHOP_OWNER" });
    const paused = await createShop(owner.id, { name: "Paused Dairy" });
    await db.update(shops).set({ ordersPaused: true }).where(eq(shops.id, paused.id));
    expect(await render(paused.slug)).toContain("This shop is not taking orders online right now.");
    const open = await createShop((await createUser({ role: "SHOP_OWNER" })).id, { name: "Open Dairy" });
    expect(await render(open.slug)).not.toContain('data-testid="shop-paused-banner"');
  });
});
