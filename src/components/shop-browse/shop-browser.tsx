"use client";

/**
 * Every product of a shop, of /grocery or of /puja on one page (docs/shop-one-page-2026-12): a search inside it,
 * quick filters, a filter sheet, sorting and icons / list. The address holds the filters, so a
 * filtered list can be shared and Back returns to it; more products arrive as the customer scrolls.
 */
import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Icon } from "@/components/board/icons";
import { ProductGrid } from "@/components/product-grid";
import { L, tr, type Lang } from "@/lib/board/i18n";
import {
  activeFilterCount,
  browseQueryString,
  priceLabel,
  parsePriceRange,
  PRODUCT_VIEW_COOKIE,
  type BrowseFacets,
  type BrowseFilters,
  type BrowseSort,
  type Facet,
  type ProductView,
} from "@/lib/shop-browse";
import type { CartLineQuantity } from "@/server/services/cart";
import type { ShopBrowseItem } from "@/server/services/shop-browse";

const T = {
  search: L("Search in this shop", "इस दुकान में खोजें", "या दुकानात शोधा"),
  clearSearch: L("Clear search", "खोज हटाएँ", "शोध काढा"),
  filters: L("Filters", "फ़िल्टर", "फिल्टर"),
  all: L("All", "सभी", "सर्व"),
  product: L("product", "उत्पाद", "उत्पादन"),
  products: L("products", "उत्पाद", "उत्पादने"),
  ofAll: L("of {n} products", "{n} उत्पादों में से", "{n} उत्पादनांपैकी"),
  sort: L("Sort", "क्रम", "क्रम"),
  icons: L("Icon view", "आइकन में देखें", "आयकॉन स्वरूपात पाहा"),
  list: L("List view", "सूची में देखें", "यादी स्वरूपात पाहा"),
  category: L("Category", "श्रेणी", "प्रकार"),
  type: L("Product", "उत्पाद", "उत्पादन"),
  size: L("Pack size", "पैक साइज़", "पॅक साइज"),
  price: L("Price", "कीमत", "किंमत"),
  more: L("More", "और", "आणखी"),
  festival: L("Festival", "त्योहार", "सण"),
  kind: L("Loose or packed", "खुला या पैक", "सुटे की पॅक"),
  loose: L("Loose", "खुला", "सुटे"),
  packed: L("Packed", "पैक", "पॅक"),
  byCategory: L("By category", "श्रेणी से", "प्रकारानुसार"),
  inStock: L("In stock only", "सिर्फ़ स्टॉक में", "फक्त स्टॉकमधील"),
  offer: L("On offer", "छूट वाले", "सवलतीतील"),
  clearAll: L("Clear all", "सब हटाएँ", "सर्व काढा"),
  remove: L("Remove filter", "फ़िल्टर हटाएँ", "फिल्टर काढा"),
  show: L("Show", "दिखाएँ", "दाखवा"),
  close: L("Close", "बंद करें", "बंद करा"),
  noneTitle: L("No products match", "कोई उत्पाद नहीं मिला", "एकही उत्पादन सापडले नाही"),
  noneText: L("Try another word or remove a filter.", "दूसरा शब्द आज़माएँ या कोई फ़िल्टर हटाएँ।", "दुसरा शब्द वापरा किंवा एखादा फिल्टर काढा."),
  otherShops: L("Search all shops for", "सभी दुकानों में खोजें:", "सर्व दुकानांत शोधा:"),
  loadMore: L("Show more products", "और उत्पाद दिखाएँ", "आणखी उत्पादने दाखवा"),
  loading: L("Loading more products…", "और उत्पाद आ रहे हैं…", "आणखी उत्पादने येत आहेत…"),
  failed: L("Could not load more products. Try again", "और उत्पाद नहीं आ सके। फिर कोशिश करें", "आणखी उत्पादने आली नाहीत. पुन्हा प्रयत्न करा"),
  end: L("That is everything in this list.", "इस सूची में इतने ही उत्पाद हैं।", "या यादीत एवढीच उत्पादने आहेत."),
  top: L("Back to top", "ऊपर जाएँ", "वर जा"),
} as const;

const SORTS: Record<BrowseSort, ReturnType<typeof L>> = {
  shop: L("Shop's order", "दुकान का क्रम", "दुकानाचा क्रम"),
  price_asc: L("Price: low to high", "कीमत: कम से ज़्यादा", "किंमत: कमी ते जास्त"),
  price_desc: L("Price: high to low", "कीमत: ज़्यादा से कम", "किंमत: जास्त ते कमी"),
  discount: L("Biggest discount", "सबसे ज़्यादा छूट", "सर्वाधिक सवलत"),
  name: L("Name: A to Z", "नाम: A से Z", "नाव: A ते Z"),
};

const NO_FILTERS = { cat: null, type: null, size: null, price: null, festival: null, kind: null, inStock: false, offer: false } as const;

/** Kept in a cookie, so the server opens every shop in the view the customer last chose. */
function rememberView(view: ProductView) {
  document.cookie = `${PRODUCT_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax`;
}

/** "/grocery" + "all=1" + "q=atta" → "/grocery?all=1&q=atta". */
function address(path: string, ...parts: string[]) {
  const query = parts.filter(Boolean).join("&");
  return query ? `${path}?${query}` : path;
}

/** Products already scrolled to, per list, so Back from a product returns to the same place. */
interface More {
  key: string;
  items: ShopBrowseItem[];
  /** Listings asked for so far, after the first screenful. */
  loaded: number;
}
const scrolled = new Map<string, More & { at: number }>();
const KEEP_MS = 10 * 60 * 1000;
const recall = (key: string): More => {
  const kept = scrolled.get(key);
  return kept && Date.now() - kept.at < KEEP_MS ? kept : { key, items: [], loaded: 0 };
};

export function ShopBrowser({
  lang,
  path,
  api,
  keep = "",
  inShop = false,
  searchLabel,
  note,
  quickTestId = "shop-quick-filters",
  filters,
  first,
  firstSize,
  total,
  shopTotal,
  facets,
  categoryLabels,
  festivalLabels = {},
  signedIn,
  cartLines,
  favourites,
  initialView,
}: {
  lang: Lang;
  /** The page's address without its filters, and where its next products come from. */
  path: string;
  api: string;
  /** A query the address and the endpoint keep whatever the filters: "all=1". */
  keep?: string;
  /** One shop's own page: the cards leave out the shop, and the order is the shop's. */
  inShop?: boolean;
  searchLabel?: string;
  /** Under the count: which shops the products come from. */
  note?: ReactNode;
  /** The row of categories (or kinds of product) under the search. */
  quickTestId?: string;
  /** As the address says. */
  filters: BrowseFilters;
  first: ShopBrowseItem[];
  /** How many listings the first screenful asked for. */
  firstSize: number;
  total: number;
  shopTotal: number;
  facets: BrowseFacets;
  /** Category name → what to show (a grocery section's emoji and name in the chosen language). */
  categoryLabels: Record<string, string>;
  festivalLabels?: Record<string, string>;
  signedIn: boolean;
  cartLines: ReadonlyMap<string, CartLineQuantity> | null;
  favourites: boolean;
  initialView: ProductView;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const sectionRef = useRef<HTMLElement>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [view, setView] = useState<ProductView>(initialView);
  const headerHeight = useHeaderHeight();

  // The choice shows at once; the products follow when the server answers.
  const qs = browseQueryString(filters);
  const [wanted, setWanted] = useState(filters);
  const [text, setText] = useState(filters.q ?? "");
  const [seen, setSeen] = useState({ qs, q: filters.q });
  if (seen.qs !== qs) {
    setSeen({ qs, q: filters.q });
    // The address changed under us (Back, a link): follow it, unless it is only catching up with the typing.
    if (filters.q !== wanted.q) setText(filters.q ?? "");
    setWanted(filters);
  }

  const toTop = useCallback(() => {
    const el = sectionRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top - headerHeight;
    if (top < 0) window.scrollTo({ top: window.scrollY + top });
  }, [headerHeight]);

  const go = useCallback(
    (next: BrowseFilters) => {
      setWanted(next);
      toTop();
      startTransition(() => router.replace(address(path, keep, browseQueryString(next)), { scroll: false }));
    },
    [router, path, keep, toTop],
  );
  const set = (change: Partial<BrowseFilters>) => go({ ...wanted, ...change });

  // Search as they type. A new word looks through the whole shop, so it lets go of the filters.
  const typed = text.trim().slice(0, 80) || null;
  const search = useCallback(
    (q: string | null) => {
      if (q !== wanted.q) go(q ? { ...wanted, ...NO_FILTERS, q } : { ...wanted, q });
    },
    [go, wanted],
  );
  useEffect(() => {
    if (typed === wanted.q) return;
    const t = setTimeout(() => search(typed), 350);
    return () => clearTimeout(t);
  }, [typed, wanted.q, search]);

  /* ------------------------------------------------ more as they scroll */
  const listKey = address(api, keep, qs);
  const [more, setMore] = useState<More>(() => recall(listKey));
  const [loadState, setLoadState] = useState<{ key: string; state: "idle" | "loading" | "failed" }>({ key: listKey, state: "idle" });
  if (more.key !== listKey) setMore(recall(listKey));
  const state = loadState.key === listKey ? loadState.state : "idle";
  const offset = firstSize + more.loaded;
  const hasMore = offset < total;

  const loadMore = useCallback(async () => {
    setLoadState({ key: listKey, state: "loading" });
    try {
      const response = await fetch(address(api, keep, qs, `offset=${offset}`));
      if (!response.ok) throw new Error(String(response.status));
      const page = (await response.json()) as { items: ShopBrowseItem[] };
      setMore((m) => {
        if (m.key !== listKey || firstSize + m.loaded !== offset) return m;
        const next = { key: listKey, items: [...m.items, ...page.items], loaded: m.loaded + firstSize };
        scrolled.set(listKey, { ...next, at: Date.now() });
        return next;
      });
      setLoadState({ key: listKey, state: "idle" });
    } catch {
      setLoadState({ key: listKey, state: "failed" });
    }
  }, [api, firstSize, keep, listKey, offset, qs]);

  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || state !== "idle" || typeof IntersectionObserver === "undefined") return;
    // Well before the end comes into view, so the list simply goes on.
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void loadMore(), { rootMargin: "1200px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadMore, state]);

  /* ------------------------------------------------ what is shown */
  const items = [...new Map([...first, ...more.items].map((p) => [p.shopProductId, p])).values()];
  const compareCounts = new Map(items.map((p) => [p.productId, p.compareCount]));
  const categoryLabel = (name: string) => categoryLabels[name] ?? name;
  const groups: { name: string; items: ShopBrowseItem[] }[] = [];
  // Headings while the shop's own order is kept and there is more than one category to tell apart.
  const grouped = filters.sort === "shop" && !filters.cat && facets.categories.length > 1;
  for (const p of items) {
    const last = groups.at(-1);
    if (last && (!grouped || last.name === p.categoryName)) last.items.push(p);
    else groups.push({ name: p.categoryName, items: [p] });
  }
  const groupCount = new Map(facets.categories.map((c) => [c.value, c.count]));
  const filterCount = activeFilterCount(wanted);
  const searchText = searchLabel ?? tr(T.search, lang);
  const festivalLabel = (key: string) => festivalLabels[key] ?? key;

  const changeView = (next: ProductView) => {
    setView(next);
    rememberView(next);
  };

  // One row of quick choices: the categories, or — a shop with one category — the kinds of product in it.
  const byCategory = facets.categories.length > 1 || Boolean(wanted.cat);
  const quick: Facet[] = byCategory ? facets.categories : facets.types;
  const quickKey = byCategory ? "cat" : "type";

  const priceText = (value: string) => {
    const r = parsePriceRange(value);
    return r ? priceLabel(r.min, r.max) : value;
  };
  const applied: { key: string; label: string; off: Partial<BrowseFilters> }[] = [
    ...(wanted.cat ? [{ key: "cat", label: categoryLabel(wanted.cat), off: { cat: null, type: null, size: null } }] : []),
    ...(wanted.type ? [{ key: "type", label: facets.types.find((f) => f.value === wanted.type)?.label ?? wanted.type, off: { type: null } }] : []),
    ...(wanted.size ? [{ key: "size", label: facets.sizes.find((f) => f.value === wanted.size)?.label ?? wanted.size, off: { size: null } }] : []),
    ...(wanted.price ? [{ key: "price", label: priceText(wanted.price), off: { price: null } }] : []),
    ...(wanted.festival ? [{ key: "festival", label: festivalLabel(wanted.festival), off: { festival: null } }] : []),
    ...(wanted.kind ? [{ key: "kind", label: tr(T[wanted.kind], lang), off: { kind: null } }] : []),
    ...(wanted.inStock ? [{ key: "stock", label: tr(T.inStock, lang), off: { inStock: false } }] : []),
    ...(wanted.offer ? [{ key: "offer", label: tr(T.offer, lang), off: { offer: false } }] : []),
  ];

  return (
    <section ref={sectionRef} className="mb-8" data-testid="shop-products" aria-label={tr(T.products, lang)}>
      {/* Stays in reach under the site header however far the customer has scrolled. */}
      <div
        className="sticky z-30 -mx-4 border-b border-[var(--gk-line)] bg-cream-50/95 px-4 py-2 backdrop-blur sm:mx-0 sm:rounded-b-xl sm:px-3"
        style={{ top: headerHeight }}
        data-testid="shop-toolbar"
      >
        <div className="flex gap-2">
          <form
            role="search"
            action={path}
            method="get"
            className="min-w-0 flex-1"
            data-testid="shop-search"
            onSubmit={(e) => {
              e.preventDefault();
              search(typed);
              // Puts the phone's keyboard away so the results can be seen.
              (document.activeElement as HTMLElement | null)?.blur();
            }}
          >
            {[...new URLSearchParams(keep)].map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <label className="flex h-11 items-center gap-2 rounded-xl border-2 border-[#f2c9a5] bg-white pl-3 pr-1 focus-within:border-kesari-600">
              <Icon name="search" size={20} className="shrink-0 text-ink-600" />
              <input
                type="search"
                name="q"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={searchText}
                aria-label={searchText}
                autoComplete="off"
                enterKeyHint="search"
                className="h-full min-w-0 flex-1 bg-transparent text-base text-ink-900 placeholder:text-ink-600 focus-visible:outline-none! [&::-webkit-search-cancel-button]:hidden"
              />
              {text ? (
                <button
                  type="button"
                  onClick={() => {
                    setText("");
                    search(null);
                  }}
                  aria-label={tr(T.clearSearch, lang)}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-ink-600"
                >
                  <Icon name="x" size={20} />
                </button>
              ) : null}
            </label>
          </form>
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            aria-haspopup="dialog"
            aria-label={filterCount ? `${tr(T.filters, lang)} (${filterCount})` : tr(T.filters, lang)}
            data-testid="shop-filters-open"
            className={clsx(
              "relative flex h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm font-bold",
              filterCount ? "border-kesari-700 bg-kesari-50 text-kesari-800" : "border-[var(--gk-line)] bg-white text-ink-900",
            )}
          >
            <Icon name="sliders-horizontal" size={20} />
            <span className="max-[359px]:sr-only">{tr(T.filters, lang)}</span>
            {filterCount ? <span className="grid h-5 min-w-5 place-items-center rounded-full bg-kesari-700 px-1 text-xs text-white">{filterCount}</span> : null}
          </button>
        </div>
        {quick.length > 1 || wanted[quickKey] ? (
          <div
            role="group"
            aria-label={tr(byCategory ? T.category : T.type, lang)}
            className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            data-testid={quickTestId}
          >
            <Chip on={!wanted[quickKey]} label={tr(T.all, lang)} onClick={() => set(byCategory ? { cat: null, type: null, size: null } : { type: null })} />
            {quick.map((f) => (
              <Chip
                key={f.value}
                on={wanted[quickKey] === f.value}
                label={byCategory ? categoryLabel(f.value) : f.label}
                count={f.count}
                onClick={() => {
                  const value = wanted[quickKey] === f.value ? null : f.value;
                  set(byCategory ? { cat: value, type: null, size: null } : { type: value });
                }}
              />
            ))}
          </div>
        ) : null}
      </div>

      <div className="my-3 flex items-center justify-between gap-2">
        <p className="min-w-0 text-sm text-ink-700" role="status" data-testid="shop-product-count">
          <span className="font-bold text-ink-900">{total}</span>{" "}
          {total === shopTotal ? tr(total === 1 ? T.product : T.products, lang) : tr(T.ofAll, lang).replace("{n}", String(shopTotal))}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <label className="relative flex items-center">
            <span className="sr-only">{tr(T.sort, lang)}</span>
            <select
              value={wanted.sort}
              onChange={(e) => set({ sort: e.target.value as BrowseSort })}
              data-testid="shop-sort"
              className="h-11 max-w-36 appearance-none truncate rounded-xl border border-[var(--gk-line)] bg-white pl-3 pr-8 text-sm font-semibold text-ink-900 sm:max-w-none"
            >
              {(Object.keys(SORTS) as BrowseSort[]).map((s) => (
                <option key={s} value={s}>
                  {tr(s === "shop" && !inShop ? T.byCategory : SORTS[s], lang)}
                </option>
              ))}
            </select>
            <Icon name="chevron-down" size={16} className="pointer-events-none absolute right-2.5 text-ink-600" />
          </label>
          <div className="flex overflow-hidden rounded-xl border border-[var(--gk-line)] bg-white" role="group" data-testid="shop-view">
            {(["grid", "list"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                aria-label={tr(v === "grid" ? T.icons : T.list, lang)}
                title={tr(v === "grid" ? T.icons : T.list, lang)}
                onClick={() => changeView(v)}
                className={clsx("grid h-11 w-11 place-items-center focus-visible:-outline-offset-2", view === v ? "bg-kesari-700 text-white" : "text-ink-700 hover:bg-kesari-50")}
              >
                <Icon name={v === "grid" ? "layout-grid" : "list"} size={20} />
              </button>
            ))}
          </div>
        </div>
      </div>

      {note ? <div className="-mt-2 mb-3 space-y-2 text-sm text-ink-700" data-testid="shop-list-note">{note}</div> : null}

      {applied.length ? (
        <ul className="mb-3 flex flex-wrap gap-2" data-testid="shop-applied-filters">
          {applied.map((a) => (
            <li key={a.key}>
              <button
                type="button"
                onClick={() => set(a.off)}
                aria-label={`${tr(T.remove, lang)}: ${a.label}`}
                className="flex min-h-9 items-center gap-1.5 rounded-full bg-kesari-100 pl-3 pr-2 text-sm font-semibold text-kesari-800"
              >
                {a.label} <Icon name="x" size={16} />
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => set(NO_FILTERS)} className="min-h-9 px-2 text-sm font-semibold text-kesari-800 underline">
              {tr(T.clearAll, lang)}
            </button>
          </li>
        </ul>
      ) : null}

      <div aria-busy={pending} className={clsx("transition-opacity", pending && "opacity-50")}>
        {items.length === 0 ? (
          <div className="rounded-2xl border border-[var(--gk-line)] bg-white p-6 text-center" data-testid="shop-no-match">
            <p className="text-base font-bold text-ink-900">{tr(T.noneTitle, lang)}</p>
            <p className="mt-1 text-sm text-ink-600">{tr(T.noneText, lang)}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setText("");
                  go({ ...NO_FILTERS, q: null, sort: wanted.sort });
                }}
                className="min-h-11 rounded-xl bg-kesari-700 px-4 text-sm font-bold text-white"
              >
                {tr(T.clearAll, lang)}
              </button>
              {filters.q ? (
                <Link prefetch={false} href={`/search?q=${encodeURIComponent(filters.q)}`} className="inline-flex min-h-11 items-center rounded-xl border border-[var(--gk-line)] px-4 text-sm font-bold text-ink-900">
                  {tr(T.otherShops, lang)} “{filters.q}”
                </Link>
              ) : null}
            </div>
          </div>
        ) : (
          groups.map((g) => (
            <div key={grouped ? g.name : "all"} className="mb-5" data-testid="shop-product-group">
              {grouped ? (
                <h2 className="mb-2 flex items-baseline gap-2 text-lg font-bold text-ink-900">
                  {categoryLabel(g.name)}
                  {filterCount === 0 ? <span className="text-sm font-normal text-ink-600">{groupCount.get(g.name)}</span> : null}
                </h2>
              ) : null}
              <ProductGrid lang={lang} products={g.items} signedIn={signedIn} cartLines={cartLines} compareCounts={compareCounts} favourites={favourites} view={view} inShop={inShop} />
            </div>
          ))
        )}
      </div>

      {hasMore ? (
        <div ref={sentinelRef} className="py-3 text-center" data-testid="shop-more">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={state === "loading"}
            className="min-h-11 rounded-xl border border-[var(--gk-line)] bg-white px-5 text-sm font-bold text-ink-900 disabled:text-ink-600"
          >
            {tr(state === "loading" ? T.loading : state === "failed" ? T.failed : T.loadMore, lang)}
          </button>
        </div>
      ) : items.length > 12 ? (
        <p className="py-3 text-center text-sm text-ink-600" data-testid="shop-list-end">
          {tr(T.end, lang)}{" "}
          <button type="button" onClick={toTop} className="min-h-11 font-semibold text-kesari-800 underline">
            {tr(T.top, lang)}
          </button>
        </p>
      ) : null}

      {sheetOpen ? (
        <FilterSheet lang={lang} wanted={wanted} facets={facets} total={total} pending={pending} categoryLabel={categoryLabel} festivalLabel={festivalLabel} set={set} onClose={() => setSheetOpen(false)} />
      ) : null}
    </section>
  );
}

function Chip({ on, label, count, onClick }: { on: boolean; label: string; count?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={clsx(
        "flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold focus-visible:-outline-offset-2",
        on ? "border-kesari-700 bg-kesari-700 text-white" : "border-[var(--gk-line)] bg-white text-ink-900 hover:bg-kesari-50",
      )}
    >
      {label}
      {count != null ? <span className={clsx("text-xs tabular-nums", on ? "text-white" : "text-ink-600")}>{count}</span> : null}
    </button>
  );
}

/** Every filter in one place: a sheet from the bottom on phones, a dialog on wide screens. Choices apply at once. */
function FilterSheet({
  lang,
  wanted,
  facets,
  total,
  pending,
  categoryLabel,
  festivalLabel,
  set,
  onClose,
}: {
  lang: Lang;
  wanted: BrowseFilters;
  facets: BrowseFacets;
  total: number;
  pending: boolean;
  categoryLabel: (name: string) => string;
  festivalLabel: (key: string) => string;
  set: (change: Partial<BrowseFilters>) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // A modal <dialog>: focus stays inside, Escape closes, and focus returns to the Filters button.
    const dialog = ref.current;
    dialog?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
      dialog?.close();
    };
  }, []);

  /** A switch is offered only when it would leave some products out, and some in. */
  const narrows = (key: "inStock" | "offer") => wanted[key] || (facets[key] > 0 && facets[key] < total);

  const group = (title: string, key: "cat" | "type" | "size" | "price" | "festival" | "kind", options: Facet[], label: (f: Facet) => string = (f) => f.label) =>
    options.length > 1 || wanted[key] ? (
      <fieldset className="border-t border-cream-200 py-4 first:border-t-0">
        <legend className="float-left mb-2 w-full text-sm font-bold text-ink-900">{title}</legend>
        <div className="clear-both flex flex-wrap gap-2">
          {options.map((f) => {
            const on = wanted[key] === f.value;
            return (
              <Chip
                key={f.value}
                on={on}
                label={label(f)}
                count={f.count}
                onClick={() => set({ [key]: on ? null : f.value, ...(key === "cat" ? { type: null, size: null } : {}) })}
              />
            );
          })}
        </div>
      </fieldset>
    ) : null;

  return createPortal(
    <dialog
      ref={ref}
      aria-label={tr(T.filters, lang)}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="shop-filter-sheet"
      className="m-0 mt-auto max-h-[85dvh] w-full max-w-none flex-col overflow-hidden rounded-t-2xl bg-white p-0 text-ink-900 shadow-xl backdrop:bg-black/40 open:flex sm:m-auto sm:max-w-lg sm:rounded-2xl"
    >
      <div className="flex items-center justify-between border-b border-cream-200 py-2 pl-4 pr-2">
        <h2 className="text-lg font-bold">{tr(T.filters, lang)}</h2>
        <button type="button" onClick={onClose} aria-label={tr(T.close, lang)} className="grid h-11 w-11 place-items-center rounded-lg text-ink-700">
          <Icon name="x" size={20} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        {group(tr(T.category, lang), "cat", facets.categories, (f) => categoryLabel(f.value))}
        {group(tr(T.type, lang), "type", facets.types)}
        {group(tr(T.size, lang), "size", facets.sizes)}
        {group(tr(T.price, lang), "price", facets.prices)}
        {group(tr(T.festival, lang), "festival", facets.festivals, (f) => festivalLabel(f.value))}
        {group(tr(T.kind, lang), "kind", facets.kinds, (f) => tr(f.value === "loose" ? T.loose : T.packed, lang))}
        {narrows("inStock") || narrows("offer") ? (
          <fieldset className="border-t border-cream-200 py-4">
            <legend className="sr-only">{tr(T.more, lang)}</legend>
            {(
              [
                ["inStock", T.inStock, facets.inStock],
                ["offer", T.offer, facets.offer],
              ] as const
            ).map(([key, label, count]) =>
              narrows(key) ? (
                <label key={key} className="flex min-h-11 items-center gap-3 text-sm font-semibold">
                  <input type="checkbox" checked={wanted[key]} onChange={(e) => set({ [key]: e.target.checked })} className="h-5 w-5" />
                  {tr(label, lang)} <span className="font-normal text-ink-600">{count}</span>
                </label>
              ) : null,
            )}
          </fieldset>
        ) : null}
      </div>
      <div className="flex gap-2 border-t border-cream-200 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <button type="button" onClick={() => set(NO_FILTERS)} disabled={!activeFilterCount(wanted)} className="min-h-11 rounded-xl border border-[var(--gk-line)] px-4 text-sm font-bold disabled:opacity-50">
          {tr(T.clearAll, lang)}
        </button>
        <button type="button" onClick={onClose} className={clsx("min-h-11 flex-1 rounded-xl bg-kesari-700 px-4 text-sm font-bold text-white", pending && "opacity-70")} data-testid="shop-filters-apply">
          {tr(T.show, lang)} {total} {tr(total === 1 ? T.product : T.products, lang)}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}

/** The sticky site header's height (it differs by page, screen and sign-in), so the toolbar sits right under it. */
function useHeaderHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("header.sticky");
    if (!header) return;
    const measure = () => setHeight(Math.round(header.getBoundingClientRect().height));
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return height;
}
