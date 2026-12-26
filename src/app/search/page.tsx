import Link from "next/link";
import { after } from "next/server";

import { ListTabs } from "@/components/board/list-tabs";
import { ProductGrid } from "@/components/product-grid";
import { EmptyIllustration } from "@/components/empty-illustrations";
import { SearchBox } from "@/components/home/search-box";
import { SearchAreaFilter } from "@/components/search-area-filter";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { ShopGrid } from "@/components/shop-grid";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { getCustomerLocation } from "@/server/location";
import { serviceableShopIds } from "@/server/services/serviceability";
import { getCartLineQuantities } from "@/server/services/cart";
import { listStorefrontProducts } from "@/server/services/catalogue";
import { searchShops } from "@/server/services/shops";
import { nearbyOfferCounts } from "@/server/services/home-discovery";
import { recordSearch } from "@/server/services/search-suggest";
import { getPublicBrandBySlug, searchPublicBrands, type PublicBrand } from "@/server/services/brands";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { BBF } from "@/lib/brand-barcode-favourites-i18n";
import { tr } from "@/lib/board/i18n";
import { HOME } from "@/lib/home-i18n";
import { MII } from "@/lib/made-in-india-i18n";
import { shortLocationLabel } from "@/lib/location";
import { parseSearchArea, SEARCH_AREA, searchAreaQuery, widerSearchRadius } from "@/lib/search-area";
import { SHOP_TYPES, shopTypeLabel } from "@/lib/shop-types";
import { listNearbyShops } from "@/server/services/serviceability";
import { areaCentre, shopsInArea } from "@/server/services/shop-search-area";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { expandQuery, shopTypesForQuery } from "@/server/ux-audit/search-terms";

export const metadata = { title: "Search" };
export const dynamic = "force-dynamic";

/**
 * Unified search across products, shops, area and PIN code (§6). With a
 * delivery location chosen, results are limited to shops that deliver there
 * and sorted nearest first (GS-019/020); `?all=1` shows every shop inside the
 * area filter — 10 km by default, `?km=` / `?pin=` change it
 * (docs/shop-search-area-2026-12) — with the Shops tab first.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; all?: string; view?: string; page?: string; brand?: string; deliver?: string; india?: string; km?: string; pin?: string }>;
}) {
  const { q, all, view, page: pageParam, brand: brandParam, deliver, india: indiaParam, km, pin } = await searchParams;
  const query = (q ?? "").trim();
  // docs/made-in-india-filter-2026-11: ?india=1 keeps only products made in India; with no words it lists all of them.
  const india = indiaParam === "1";
  const iq = india ? "&india=1" : "";
  const user = await getCurrentUser();
  const [location, ux] = await Promise.all([getCustomerLocation(user?.id), uxAuditFlags()]);
  // docs/ux-audit-2026-11 (A5): every shop near me by default; "Delivers to me" (?deliver=1) is a filter.
  const wide = ux.searchAllShops;
  const deliverOnly = wide ? deliver === "1" : true;
  const nearOnly = Boolean(location) && all !== "1";
  // docs/shop-search-area-2026-12: "All shops" (and a guest with no location) searches within an area.
  const area = wide && !nearOnly ? parseSearchArea({ km, pin }) : null;
  const areaQ = area ? searchAreaQuery(area) : "";

  const lang = await getBoardLang();
  // docs/search-brand-barcode-favourites-2026-11: brand names match, ?brand=<slug> filters, hearts, scan.
  const bbf = await isFeatureEnabled("brand_barcode_favourites_enabled").catch(() => false);
  if (!query && !india) {
    return (
      <>
        <PageHeader title={tr(HOME.submitSearch, lang)} />
        {/* docs/homepage-uiux-2026-10 (F2): the phone header's search icon lands here — the search with suggestions, recent and trending. */}
        <SearchBox lang={lang} signedIn={Boolean(user)} size="lg" autoFocus className="mb-4" barcodeScan={bbf} />
        <EmptyState
          illustration={<EmptyIllustration name="search" />}
          title={tr(HOME.searchStartTitle, lang)}
          description={tr(HOME.searchStartText, lang)}
          testId="search-start"
        />
        <p className="mt-4 text-center">
          <LinkButton href="/search?q=&india=1" variant="secondary">
            {tr(MII.browse, lang)}
          </LinkButton>
        </p>
      </>
    );
  }

  // Recent searches and trending (signed-in customers' only; a guest's search is not kept): the first page of a search only.
  if (query && !pageParam && !view) after(() => recordSearch(user?.id ?? null, query));

  const [served, centre] = await Promise.all([location ? serviceableShopIds(location) : undefined, area ? areaCentre(area, location) : null]);
  const inArea = area && centre ? await shopsInArea(centre, area.radiusKm) : null;
  // In the area view distances are measured from its centre, which may be a typed PIN code.
  const distances = inArea ?? served;
  const nearbyAll = wide && location && !deliverOnly ? await listNearbyShops(location).catch(() => []) : null;
  if (nearbyAll && distances) for (const s of nearbyAll) if (!distances.has(s.id) && s.distanceKm != null) distances.set(s.id, s.distanceKm);
  const shopIds = nearOnly && distances ? (nearbyAll ? nearbyAll.map((s) => s.id) : [...distances.keys()]) : inArea ? [...inArea.keys()] : undefined;
  const variants = !query ? [""] : wide ? expandQuery(query) : [query];
  const matchedTypes = wide && query && !india ? shopTypesForQuery(query, SHOP_TYPES) : [];
  const [activeBrand, matchingBrands]: [PublicBrand | null, PublicBrand[]] = bbf && query
    ? await Promise.all([
        brandParam ? getPublicBrandBySlug(brandParam).catch(() => null) : Promise.resolve(null),
        searchPublicBrands(query, 4).catch(() => []),
      ])
    : [null, []];
  // With a brand chosen, the query may be the brand's own name: "amul" + brand Amul = every Amul product.
  const brandOwnsQuery = activeBrand != null && activeBrand.name.toLowerCase().includes(query.toLowerCase());
  const [productLists, shopLists, typeShops, cartLines] = await Promise.all([
    Promise.all(
      (brandOwnsQuery ? [query] : variants).map((v) =>
        listStorefrontProducts({
          query: brandOwnsQuery || !v ? undefined : v,
          shopIds,
          limit: 100,
          madeInIndia: india,
          ...(bbf ? { matchBrands: true } : {}),
          ...(activeBrand ? { brandId: activeBrand.id } : {}),
        }),
      ),
    ),
    // With the Made in India filter on, the results are goods only.
    india ? [] : Promise.all(variants.map((v) => searchShops({ query: v, ids: shopIds, limit: area ? 100 : 12 }))),
    // A word that names a kind of shop ("milk") also finds the shops of that type.
    Promise.all(matchedTypes.slice(0, 4).map((t) => searchShops({ shopType: t as never, ids: shopIds, limit: area ? 100 : 12 }))),
    user ? getCartLineQuantities(user.id) : null,
  ]);
  const uniqueBy = <T,>(rows: T[], key: (r: T) => string) => [...new Map(rows.map((r) => [key(r), r])).values()];
  const products = uniqueBy(productLists.flat(), (p) => p.shopProductId).slice(0, 100);
  const foundShops = uniqueBy([...shopLists.flat(), ...typeShops.flat()], (s) => s.id);
  const byDistance = (a: string, b: string) =>
    (distances?.get(a) ?? Number.POSITIVE_INFINITY) - (distances?.get(b) ?? Number.POSITIVE_INFINITY);
  const shops = foundShops
    .map((shop) => ({ ...shop, distanceKm: distances?.get(shop.id) ?? null }))
    .sort((a, b) => byDistance(a.id, b.id))
    .slice(0, area ? 100 : 24);
  if (nearOnly || inArea) products.sort((a, b) => byDistance(a.shopId, b.shopId));
  const tab = view === "shops" && shops.length > 0 ? "shops" : products.length > 0 ? "products" : "shops";
  const base = `/search?q=${encodeURIComponent(query)}${all === "1" ? "&all=1" : ""}${wide && deliver === "1" ? "&deliver=1" : ""}${activeBrand ? `&brand=${encodeURIComponent(activeBrand.slug)}` : ""}${areaQ}`;
  const unfiltered = `/search?q=${encodeURIComponent(query)}${all === "1" ? "&all=1" : ""}${iq}${areaQ}`;
  const indiaToggle = india ? base : `${base}&india=1`;
  const pageBase = `${base}${iq}`;
  // "Compare N prices" on cards sold by two or more shops near the customer (F4).
  const compareCounts = served ? await nearbyOfferCounts(products.map((p) => p.productId), [...served.keys()]) : undefined;
  // The search without its area, for the filter's own links; the tab being looked at stays.
  const areaBase = `/search?q=${encodeURIComponent(query)}${all === "1" ? "&all=1" : ""}${activeBrand ? `&brand=${encodeURIComponent(activeBrand.slug)}` : ""}${iq}${view === "shops" || view === "products" ? `&view=${view}` : ""}`;
  const areaFields = Object.fromEntries(new URLSearchParams(areaBase.slice(areaBase.indexOf("?") + 1)));
  const tabs = [
    ...(products.length > 0 ? [{ key: "products", label: "Products", href: `${pageBase}&view=products`, count: products.length }] : []),
    ...(shops.length > 0 ? [{ key: "shops", label: "Shops", href: `${pageBase}&view=shops`, count: shops.length }] : []),
  ];
  if (all === "1") tabs.reverse(); // "All shops": the shops come first.
  const wider = area?.radiusKm != null ? widerSearchRadius(area.radiusKm) : null;
  // Nothing within the chosen distance: offer the next one instead of "nothing called that".
  const areaEmpty = products.length === 0 && shops.length === 0 && inArea !== null && area?.radiusKm != null;

  return (
    <>
      <PageHeader
        title={query ? `Results for "${query}"` : tr(MII.title, lang)}
        description={`${products.length} product${products.length === 1 ? "" : "s"}${india ? "" : ` · ${shops.length} shop${shops.length === 1 ? "" : "s"}`}`}
      />

      {location && wide ? (
        <nav aria-label="Filters" className="mb-4 flex gap-2 overflow-x-auto pb-1" data-testid="search-chips">
          {[
            { key: "all", label: "All near me", href: `/search?q=${encodeURIComponent(query)}${iq}`, on: nearOnly && !deliverOnly },
            { key: "deliver", label: "Delivers to me", href: `/search?q=${encodeURIComponent(query)}&deliver=1${iq}`, on: nearOnly && deliverOnly },
            { key: "everywhere", label: "All shops", href: `/search?q=${encodeURIComponent(query)}&all=1${iq}&view=shops`, on: !nearOnly },
          ].map((c) => (
            <Link
              key={c.key}
              prefetch={false}
              href={c.href}
              aria-current={c.on ? "true" : undefined}
              className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${c.on ? "border-[#C2410C] bg-[#C2410C] text-white" : "border-[#F1E4D6] bg-white text-[#1C1917]"}`}
            >
              {c.label}
            </Link>
          ))}
        </nav>
      ) : location ? (
        <p className="mb-6 text-xs text-ink-500">
          {nearOnly ? "Showing only shops that deliver to you. " : "Showing all shops. "}
          <Link prefetch={false}
            href={`/search?q=${encodeURIComponent(query)}${nearOnly ? "&all=1" : ""}${iq}`}
            className="font-medium text-kesari-600 hover:underline"
          >
            {nearOnly ? "Show all shops" : "Only shops that deliver to me"}
          </Link>
        </p>
      ) : null}

      {area ? (
        <SearchAreaFilter
          lang={lang}
          area={area}
          hasCentre={centre !== null}
          placed={centre?.point != null}
          locationLabel={location ? shortLocationLabel(location) : null}
          base={areaBase}
          fields={areaFields}
        />
      ) : null}

      <div className="mb-4" data-testid="search-made-in-india">
        <Link
          prefetch={false}
          href={indiaToggle}
          aria-pressed={india}
          className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold ${india ? "border-[#15803D] bg-[#15803D] text-white" : "border-[#F1E4D6] bg-white text-[#1C1917] hover:bg-cream-100"}`}
          data-testid="search-made-in-india-chip"
        >
          {tr(india ? MII.chipOn : MII.chip, lang)}
        </Link>
        {india ? <p className="mt-2 text-xs text-ink-500">{tr(MII.hint, lang)}</p> : null}
      </div>

      {bbf && (activeBrand || matchingBrands.length > 0) ? (
        <nav aria-label={tr(BBF.brands, lang)} className="mb-4 flex flex-wrap items-center gap-2" data-testid="search-brand-chips">
          <span className="text-xs font-bold uppercase tracking-wide text-ink-600">{tr(BBF.brands, lang)}</span>
          {activeBrand ? (
            <>
              <span className="inline-flex min-h-9 items-center rounded-full bg-kesari-700 px-3 text-sm font-semibold text-white" data-testid="search-brand-active">
                {tr(BBF.onlyBrand, lang)} {activeBrand.name}
              </span>
              <Link prefetch={false} href={unfiltered} className="inline-flex min-h-9 items-center rounded-full border border-cream-200 bg-white px-3 text-sm font-semibold text-ink-800 hover:bg-cream-100">
                {tr(BBF.allBrands, lang)}
              </Link>
              <Link prefetch={false} href={`/brand/${encodeURIComponent(activeBrand.slug)}`} className="inline-flex min-h-9 items-center text-sm font-semibold text-kesari-700 hover:underline">
                {tr(BBF.brandPage, lang)}
              </Link>
            </>
          ) : (
            matchingBrands.map((b) => (
              <Link
                key={b.id}
                prefetch={false}
                href={`${unfiltered}&brand=${encodeURIComponent(b.slug)}`}
                className="inline-flex min-h-9 items-center rounded-full border border-cream-200 bg-white px-3 text-sm font-semibold text-ink-800 hover:bg-cream-100"
                data-testid="search-brand-chip"
              >
                {b.name}
              </Link>
            ))
          )}
        </nav>
      ) : null}

      {products.length > 0 || shops.length > 0 ? (
        <>
          {/* Products or shops, each one list to scroll (owner, 16-Dec-2026: no pages). */}
          <h2 className="sr-only">{tab === "products" ? "Products" : "Shops"}</h2>
          <ListTabs
            label="Results"
            active={tab}
            tabs={tabs}
          />
          {tab === "products" ? (
            <ProductGrid lang={lang} products={products} signedIn={Boolean(user)} cartLines={cartLines} distances={distances} compareCounts={compareCounts} favourites={bbf} />
          ) : (
            <ShopGrid shops={shops} />
          )}
        </>
      ) : null}

      {areaEmpty ? (
        <EmptyState
          title={tr(SEARCH_AREA.nothingHere, lang)}
          description={tr(SEARCH_AREA.nothingHint, lang)}
          action={
            <LinkButton href={`${areaBase}${searchAreaQuery({ radiusKm: wider, pin: area?.pin ?? null })}`}>
              {wider === null ? tr(SEARCH_AREA.anyDistance, lang) : `${tr(SEARCH_AREA.within, lang)} ${wider} km`}
            </LinkButton>
          }
          testId="search-area-empty"
        />
      ) : null}
      {products.length === 0 && shops.length === 0 && wide && !areaEmpty ? (
        <ZeroResults query={query} location={Boolean(location)} types={matchedTypes} nearby={location ? await listNearbyShops(location).catch(() => []) : []} />
      ) : null}
      {products.length === 0 && shops.length === 0 && !wide ? (
        <EmptyState
          illustration={<EmptyIllustration name="search" />}
          title={query ? `${tr(HOME.searchEmptyTitle, lang)} “${query}”` : tr(MII.title, lang)}
          description={tr(india ? MII.empty : HOME.searchEmptyText, lang)}
          action={<LinkButton href="/categories">{tr(HOME.browseCategories, lang)}</LinkButton>}
          secondaryAction={
            <LinkButton href="/shops" variant="secondary">
              {tr(HOME.seeShopsNearYou, lang)}
            </LinkButton>
          }
          testId="search-no-results"
        />
      ) : null}
    </>
  );
}

/**
 * docs/ux-audit-2026-11 (A5): no result is never a dead end — suggestions, then the nearest shops
 * of the matching kind within 8 km (or every kind when the words name none).
 */
function ZeroResults({ query, location, types, nearby }: { query: string; location: boolean; types: string[]; nearby: Awaited<ReturnType<typeof listNearbyShops>> }) {
  const close = nearby
    .filter((s) => !s.comingSoon && (s.distanceKm == null || s.distanceKm <= 8) && (types.length === 0 || types.includes(s.shopType)))
    .slice(0, 5);
  const suggestions = ["milk", "bread", "toor dal", "rice", "sweets", "medicine"].filter((w) => w !== query.toLowerCase()).slice(0, 5);
  return (
    <section className="rounded-[14px] border border-[#F1E4D6] bg-white p-4" data-testid="search-no-results">
      <h2 className="text-lg font-extrabold text-[#1C1917]">Nothing called “{query}” yet</h2>
      <p className="mt-1 text-sm text-[#57534E]">Try another word, or ask one of these shops — they may have it.</p>
      <div className="mt-3 flex flex-wrap gap-2" data-testid="search-suggestions">
        {suggestions.map((w) => (
          <Link key={w} prefetch={false} href={`/search?q=${encodeURIComponent(w)}`} className="inline-flex min-h-11 items-center rounded-full border border-[#F1E4D6] px-4 text-sm font-semibold text-[#1C1917] hover:bg-[#FFF8F1]">
            {w}
          </Link>
        ))}
      </div>
      {close.length > 0 ? (
        <>
          <h3 className="mt-4 text-sm font-bold text-[#1C1917]">{types.length > 0 ? `${shopTypeLabel(types[0])} shops near you` : "Shops near you"}</h3>
          <ul className="mt-1 divide-y divide-[#F1E4D6]" data-testid="search-nearest-shops">
            {close.map((s) => (
              <li key={s.id}>
                <Link prefetch={false} href={`/shops/${s.slug}`} className="flex min-h-14 items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-[#1C1917]">{s.name}</span>
                    <span className="block text-xs text-[#57534E]">{shopTypeLabel(s.shopType)}{s.distanceKm != null ? ` · ${s.distanceKm.toFixed(1)} km` : ""}</span>
                  </span>
                  <span className="text-sm font-bold text-[#C2410C]">Open</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <LinkButton href="/categories">Browse categories</LinkButton>
          <LinkButton href={location ? "/shops" : "/shops?all=1"} variant="secondary">See shops</LinkButton>
        </div>
      )}
    </section>
  );
}
