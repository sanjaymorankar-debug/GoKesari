import { notFound, redirect } from "next/navigation";

import { isGroceryShopType } from "@/lib/grocery/sections";
import { categoryMeta } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbLd } from "@/lib/structured-data";
import { isFeatureEnabled } from "@/server/services/feature-flags";

import { EventAdvert } from "@/components/event-management/event-advert";
import { ProductGrid } from "@/components/product-grid";
import { favouritesOn } from "@/server/services/favourites-flag";
import { EmptyState, PageHeader } from "@/components/ui";
import { listShopTypes } from "@/server/services/shop-types";
import { getCurrentUser } from "@/server/authz/guards";
import { getCartLineQuantities } from "@/server/services/cart";
import { getBoardLang } from "@/server/board-lang";
import { countStorefrontProducts, listStorefrontProducts } from "@/server/services/catalogue";
import { getCustomerLocation } from "@/server/location";
import { nearbyOfferCounts } from "@/server/services/home-discovery";
import { serviceableShopIds } from "@/server/services/serviceability";

export const dynamic = "force-dynamic";

async function findShopType(type: string) {
  return (await listShopTypes()).find((t) => t.key === type);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ type: string }>;
}) {
  const { type } = await params;
  const shopType = await findShopType(type);
  if (!shopType) return { title: "Category" };
  // docs/seo-2026-12: a category with nothing listed yet stays out of search results (Event Management shows its advertisement).
  return categoryMeta(shopType, { index: type === "EVENT_MANAGEMENT" || (await countStorefrontProducts({ department: type })) > 0 });
}

/** Generic product browsing for any of the 44 shop types (requirement §6, §7). */
export default async function CategoryPage({
  params,
}: {
  params: Promise<{ type: string }>;
}) {
  const [{ type }, lang] = await Promise.all([params, getBoardLang()]);
  // docs/grocery-supermarket-2026-12: grocery and supermarket browsing lives on /grocery (33 sections).
  if (isGroceryShopType(type) && (await isFeatureEnabled("grocery_sections_enabled"))) redirect("/grocery");
  const shopType = await findShopType(type);
  if (!shopType) notFound();

  const user = await getCurrentUser();
  const [products, cartLines] = await Promise.all([
    listStorefrontProducts({
      department: type,
      limit: 100,
    }),
    user ? getCartLineQuantities(user.id) : null,
  ]);

  // docs/homepage-uiux-2026-10 (F4): "Compare N prices" on products two or more nearby shops sell.
  const location = await getCustomerLocation(user?.id).catch(() => null);
  const nearby = location ? await serviceableShopIds(location).catch(() => null) : null;
  const compareCounts = nearby ? await nearbyOfferCounts(products.map((p) => p.productId), [...nearby.keys()]) : undefined;

  return (
    <>
      <JsonLd nodes={[breadcrumbLd([{ name: "Categories", path: "/categories" }, { name: shopType.label, path: `/category/${type}` }])]} />
      <PageHeader
        title={shopType.label}
        description={shopType.standardGoods.slice(0, 8).join(", ")}
      />
      {/* Owner, 13-Dec-2026: Event Management shows the event manager's advertisement (occasions, photos, contact the owner). */}
      {type === "EVENT_MANAGEMENT" ? (
        <EventAdvert lang={lang} />
      ) : products.length === 0 ? (
        <EmptyState title={`No ${shopType.label.toLowerCase()} products listed yet.`} />
      ) : (
        <>
          {/* docs/shop-one-page-2026-12 (owner, 16-Dec-2026): one list to scroll, no pages. */}
          <ProductGrid lang={lang} products={products} signedIn={Boolean(user)} cartLines={cartLines} compareCounts={compareCounts} favourites={await favouritesOn()} />
        </>
      )}
    </>
  );
}
