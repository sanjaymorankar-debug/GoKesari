/**
 * One shop's products for its page (docs/shop-one-page-2026-12): the whole shop in one list,
 * searched, filtered and sorted here, sent a screenful at a time as the customer scrolls.
 */
import { expandGroceryQuery } from "@/lib/grocery/sections";
import { discountPercent } from "@/lib/price-rules";
import { normalisePacks, packBuyable } from "@/lib/pack-options";
import { BROWSE_CHUNK, browseProducts, type BrowseFacets, type BrowseFilters, type BrowseIndexRow } from "@/lib/shop-browse";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { getCustomerLocation } from "@/server/location";
import { listStorefrontIndex, listStorefrontProducts, type StorefrontProduct } from "./catalogue";
import { favouritesOn } from "./favourites-flag";
import { nearbyOfferCounts } from "./home-discovery";
import { serviceableShopIds } from "./serviceability";
import { getLiveOffers, priceWithOffers } from "./shop-offers";

export type ShopBrowseItem = StorefrontProduct & {
  /** F8: a live shop offer's price and title. */
  offerPricePaise: number | null;
  offerTitle: string | null;
  /** docs/homepage-uiux-2026-10 (F4): nearby shops selling it. */
  compareCount: number;
};

export interface ShopBrowsePage {
  items: ShopBrowseItem[];
  /** Products matching the search and filters. */
  total: number;
  facets: BrowseFacets;
}

export async function browseShop(
  shopId: string,
  filters: BrowseFilters,
  { offset = 0, userId, grocery = false }: { offset?: number; userId?: string | null; grocery?: boolean } = {},
): Promise<ShopBrowsePage> {
  const [ux, matchBrands, offers] = await Promise.all([uxAuditFlags(), favouritesOn(), getLiveOffers([shopId])]);
  const index = await listStorefrontIndex({
    shopId,
    query: filters.q ? (grocery ? expandGroceryQuery(filters.q) : filters.q) : undefined,
    matchBrands,
    includeOutOfStock: ux.showOutOfStock,
  });

  const rows: BrowseIndexRow[] = index.map((r) => {
    const packs = normalisePacks(r.packOptions);
    if (packs) {
      // A pack listing costs "from" its cheapest pack on sale; shop offers are applied in the cart.
      const prices = (packs.some(packBuyable) ? packs.filter(packBuyable) : packs).flatMap((p) => p.pricePaise ?? []);
      return { ...base(r), pricePaise: prices.length ? Math.min(...prices) : null, percentOff: 0, buyable: packs.some(packBuyable) };
    }
    const { unitPricePaise } = priceWithOffers(r.onlinePricePaise, { shopId, shopProductId: r.shopProductId, categoryId: r.categoryId }, offers);
    return {
      ...base(r),
      pricePaise: unitPricePaise ?? r.offlinePricePaise,
      percentOff: Math.max(discountPercent(r.mrpPaise, unitPricePaise) ?? 0, discountPercent(r.onlinePricePaise, unitPricePaise) ?? 0),
      buyable: r.buyable,
    };
  });

  const { ids, facets } = browseProducts(rows, filters);
  const pageIds = ids.slice(offset, offset + BROWSE_CHUNK);
  const listed = pageIds.length
    ? await listStorefrontProducts({ shopId, shopProductIds: pageIds, limit: BROWSE_CHUNK, includeOutOfStock: ux.showOutOfStock })
    : [];

  const location = await getCustomerLocation(userId).catch(() => null);
  const nearby = location ? await serviceableShopIds(location).catch(() => null) : null;
  const compare = nearby ? await nearbyOfferCounts(listed.map((p) => p.productId), [...nearby.keys()]) : null;

  const byId = new Map(listed.map((p) => [p.shopProductId, p]));
  const items = pageIds.flatMap((id): ShopBrowseItem[] => {
    const p = byId.get(id);
    if (!p) return [];
    const priced = priceWithOffers(p.onlinePricePaise, { shopId, shopProductId: id, categoryId: p.categoryId ?? "" }, offers);
    return [
      {
        ...p,
        // The browser learns "is there any" and the stepper's limit, not the shop's count (TC-SPI-027).
        onlineStock: p.trackInventory ? Math.min(p.onlineStock, 99) : 0,
        offerPricePaise: priced.offer ? priced.unitPricePaise : null,
        offerTitle: priced.offer?.title ?? null,
        compareCount: compare?.get(p.productId) ?? 0,
      },
    ];
  });
  return { items, total: ids.length, facets };
}

const base = (r: { shopProductId: string; name: string; categoryName: string }) => ({
  shopProductId: r.shopProductId,
  name: r.name,
  categoryName: r.categoryName,
});
