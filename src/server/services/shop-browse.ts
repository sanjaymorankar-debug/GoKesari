/**
 * One shop's products for its page, and the products of /grocery and /puja (docs/shop-one-page-2026-12):
 * everything in one list, searched, filtered and sorted here, sent a screenful at a time as the
 * customer scrolls.
 */
import { expandGroceryQuery, GROCERY_SHOP_TYPES } from "@/lib/grocery/sections";
import { LINKS_PER_PAGE } from "@/lib/product-list-pages";
import { discountPercent } from "@/lib/price-rules";
import { normalisePacks, packBuyable } from "@/lib/pack-options";
import { BROWSE_CHUNK, browseProducts, type BrowseFacets, type BrowseFilters, type BrowseIndexRow } from "@/lib/shop-browse";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { getCustomerLocation } from "@/server/location";
import { listPujaCards, listPujaIndex } from "@/server/puja/storefront";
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
  /** /puja: no price yet, the shop confirms it on request; and the product's local names. */
  priceOnConfirmation?: boolean;
  nameHi?: string | null;
  nameMr?: string | null;
};

export interface ShopBrowsePage {
  items: ShopBrowseItem[];
  /** Products matching the search and filters. */
  total: number;
  /** Products the search alone left; without a search, everything there is. */
  searched: number;
  facets: BrowseFacets;
}

interface BrowseOptions {
  offset?: number;
  userId?: string | null;
}

/** A list over many shops reads at most this many listings; past it, the search and "near you" narrow it. */
const MAX_INDEX = 5000;

export async function browseShop(shopId: string, filters: BrowseFilters, { grocery = false, ...options }: BrowseOptions & { grocery?: boolean } = {}): Promise<ShopBrowsePage> {
  const [ux, matchBrands] = await Promise.all([uxAuditFlags(), favouritesOn()]);
  const index = await listStorefrontIndex({
    shopId,
    query: filters.q ? (grocery ? expandGroceryQuery(filters.q) : filters.q) : undefined,
    matchBrands,
    includeOutOfStock: ux.showOutOfStock,
    // Not the shop's own name: "agarbatti" in "Sarvottam Agarbatti" would match everything.
    productWordsOnly: true,
  });
  return browseIndex(index, (ids) => listStorefrontProducts({ shopId, shopProductIds: ids, limit: BROWSE_CHUNK, includeOutOfStock: ux.showOutOfStock }), filters, options, filters.q && grocery ? expandGroceryQuery(filters.q) : filters.q);
}

/** docs/seo-2026-12: one page of the names and links of everything the shop page lists, in the same order. */
export async function listShopProductLinks(shopId: string, page: number) {
  const { showOutOfStock } = await uxAuditFlags();
  const index = await listStorefrontIndex({ shopId, includeOutOfStock: showOutOfStock });
  return {
    total: index.length,
    pages: Math.ceil(index.length / LINKS_PER_PAGE),
    items: index
      .slice((page - 1) * LINKS_PER_PAGE, page * LINKS_PER_PAGE)
      .map(({ shopProductId, productId, name, categoryName }) => ({ shopProductId, productId, name, categoryName })),
  };
}

/** /grocery: what grocery and supermarket shops list — all of them, or only `shopIds`. */
export async function browseGrocery(shopIds: readonly string[] | null, filters: BrowseFilters, options: BrowseOptions = {}): Promise<ShopBrowsePage> {
  const [ux, matchBrands] = await Promise.all([uxAuditFlags(), favouritesOn()]);
  const scope = { shopTypes: GROCERY_SHOP_TYPES, ...(shopIds ? { shopIds } : {}), includeOutOfStock: ux.showOutOfStock };
  const index = await listStorefrontIndex({ ...scope, query: filters.q ? expandGroceryQuery(filters.q) : undefined, matchBrands, limit: MAX_INDEX });
  return browseIndex(index, (ids) => listStorefrontProducts({ ...scope, shopProductIds: ids, limit: BROWSE_CHUNK }), filters, options, filters.q && expandGroceryQuery(filters.q));
}

/** /puja: the puja catalogue's listings, the live festivals' kits and items first. */
export async function browsePuja(
  shopIds: readonly string[] | null,
  filters: BrowseFilters,
  { liveFestivals = [], ...options }: BrowseOptions & { liveFestivals?: readonly string[] } = {},
): Promise<ShopBrowsePage> {
  const index = await listPujaIndex({ q: filters.q, shopIds, liveFestivals, limit: MAX_INDEX });
  // /puja's own search already ranks and has its own words: its order is kept.
  return browseIndex(index, listPujaCards, filters, options, null);
}

/**
 * The shops /grocery and /puja list: those that deliver to the customer; every shop when they ask
 * for all, have set no place, or nobody delivers there (null).
 */
export async function nearbyScope(userId: string | null | undefined, all: boolean): Promise<string[] | null> {
  if (all) return null;
  const location = await getCustomerLocation(userId).catch(() => null);
  const served = location ? await serviceableShopIds(location).catch(() => null) : null;
  return served && served.size > 0 ? [...served.keys()] : null;
}

type IndexRow = Omit<Awaited<ReturnType<typeof listStorefrontIndex>>[number], "searchText"> & { searchText?: string | null } & Pick<BrowseIndexRow, "festivals" | "loose">;


async function browseIndex(
  index: IndexRow[],
  cards: (shopProductIds: string[]) => Promise<(StorefrontProduct & Pick<ShopBrowseItem, "priceOnConfirmation" | "nameHi" | "nameMr">)[]>,
  filters: BrowseFilters,
  { offset = 0, userId }: BrowseOptions,
  /** The words the listings were searched by, as the search read them. */
  search: string | null,
): Promise<ShopBrowsePage> {
  const offers = await getLiveOffers(index.map((r) => r.shopId));
  const rows: BrowseIndexRow[] = index.map((r) => {
    const packs = normalisePacks(r.packOptions);
    if (packs) {
      // A pack listing costs "from" its cheapest pack on sale; shop offers are applied in the cart.
      const prices = (packs.some(packBuyable) ? packs.filter(packBuyable) : packs).flatMap((p) => p.pricePaise ?? []);
      return { ...base(r), pricePaise: prices.length ? Math.min(...prices) : null, percentOff: Math.max(0, ...packs.filter(packBuyable).map((p) => discountPercent(p.mrpPaise, p.pricePaise) ?? 0)), buyable: packs.some(packBuyable), packLabels: packs.map((p) => p.label) };
    }
    const { unitPricePaise } = priceWithOffers(r.onlinePricePaise, r, offers);
    return {
      ...base(r),
      pricePaise: unitPricePaise ?? r.offlinePricePaise,
      percentOff: Math.max(discountPercent(r.mrpPaise, unitPricePaise) ?? 0, discountPercent(r.onlinePricePaise, unitPricePaise) ?? 0),
      buyable: r.buyable,
    };
  });

  const { ids, facets } = browseProducts(rows, filters, search);
  const pageIds = ids.slice(offset, offset + BROWSE_CHUNK);
  const listed = pageIds.length ? await cards(pageIds) : [];

  const location = await getCustomerLocation(userId).catch(() => null);
  const nearby = location ? await serviceableShopIds(location).catch(() => null) : null;
  const compare = nearby ? await nearbyOfferCounts(listed.map((p) => p.productId), [...nearby.keys()]) : null;

  const byId = new Map(listed.map((p) => [p.shopProductId, p]));
  const items = pageIds.flatMap((id): ShopBrowseItem[] => {
    const p = byId.get(id);
    if (!p) return [];
    const priced = priceWithOffers(p.onlinePricePaise, { shopId: p.shopId, shopProductId: id, categoryId: p.categoryId ?? "" }, offers);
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
  return { items, total: ids.length, searched: index.length, facets };
}

const base = (r: IndexRow) => ({
  shopProductId: r.shopProductId,
  name: r.name,
  categoryName: r.categoryName,
  festivals: r.festivals,
  loose: r.loose,
  searchText: r.searchText,
});
