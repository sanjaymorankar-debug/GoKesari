/**
 * Browsing one shop's products, or /grocery and /puja (docs/shop-one-page-2026-12): every product
 * on one page, with a search inside the list, filters, sorting and an icon / list view.
 *
 * Pure — no server imports — so the shop page, its "more products" endpoint, the client toolbar
 * and the unit tests share one reading of the address (?q=…&cat=…&type=…) and one set of rules.
 */

/** Products sent with the page; the rest arrive as the customer scrolls. */
export const BROWSE_CHUNK = 48;

export const BROWSE_SORTS = ["shop", "price_asc", "price_desc", "discount", "name"] as const;
export type BrowseSort = (typeof BROWSE_SORTS)[number];

export type ProductView = "grid" | "list";
/** The customer's last choice of icons or list, read by the server so the page opens in it. */
export const PRODUCT_VIEW_COOKIE = "gk_product_view";
export const parseProductView = (value: unknown): ProductView => (value === "list" ? "list" : "grid");

export interface BrowseFilters {
  q: string | null;
  /** Category name (links made before this page was one list use ?cat=). */
  cat: string | null;
  /** A word several product names share: "Dhoop", "Agarbatti". */
  type: string | null;
  /** A pack size in the product names: "33g", "100g". */
  size: string | null;
  /** "0-50", "500-" — whole rupees, the upper end excluded. */
  price: string | null;
  /** /puja only: a festival's key, and loose or packed goods. */
  festival: string | null;
  kind: "loose" | "packed" | null;
  inStock: boolean;
  offer: boolean;
  sort: BrowseSort;
}

type RawParams = Partial<Record<string, string | string[] | undefined>>;

export function parseBrowseFilters(raw: RawParams): BrowseFilters {
  const one = (key: string, max = 120) => {
    const v = raw[key];
    const s = (Array.isArray(v) ? v[0] : v)?.trim().slice(0, max);
    return s || null;
  };
  const price = one("price", 24);
  const sort = one("sort");
  const kind = one("kind");
  return {
    q: one("q", 80),
    cat: one("cat"),
    type: one("type", 60),
    size: one("size", 24),
    price: price && parsePriceRange(price) ? price : null,
    festival: one("festival", 40),
    kind: kind === "loose" || kind === "packed" ? kind : null,
    inStock: one("stock") === "1",
    offer: one("offer") === "1",
    sort: (BROWSE_SORTS as readonly string[]).includes(sort ?? "") ? (sort as BrowseSort) : "shop",
  };
}

/** `offset` of the next-products endpoints. */
export const parseOffset = (v: unknown) => Math.min(100_000, Math.max(0, Math.floor(Number(v) || 0)));

/** The address for these filters: only what is set, in a fixed order. */
export function browseQueryString(f: BrowseFilters): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.cat) p.set("cat", f.cat);
  if (f.type) p.set("type", f.type);
  if (f.size) p.set("size", f.size);
  if (f.price) p.set("price", f.price);
  if (f.festival) p.set("festival", f.festival);
  if (f.kind) p.set("kind", f.kind);
  if (f.inStock) p.set("stock", "1");
  if (f.offer) p.set("offer", "1");
  if (f.sort !== "shop") p.set("sort", f.sort);
  return p.toString();
}

/** Filters set in the filter sheet (the search and the sorting have their own controls). */
export const activeFilterCount = (f: BrowseFilters) =>
  [f.cat, f.type, f.size, f.price, f.festival, f.kind, f.inStock, f.offer].filter(Boolean).length;

export function parsePriceRange(value: string): { min: number; max: number | null } | null {
  const m = value.match(/^(\d{1,7})-(\d{1,7})?$/);
  if (!m) return null;
  const min = Number(m[1]);
  const max = m[2] ? Number(m[2]) : null;
  return max != null && max <= min ? null : { min, max };
}

/** What filtering and sorting need to know of a listing; the page loads the full cards separately. */
export interface BrowseIndexRow {
  shopProductId: string;
  name: string;
  categoryName: string;
  /** What the customer pays now, the offer taken off; null = no price yet. */
  pricePaise: number | null;
  /** Off the MRP or the shop's own price, in percent; 0 = none. */
  percentOff: number;
  buyable: boolean;
  /** /puja only: the festivals it is for, and whether it is sold loose. */
  festivals?: readonly string[];
  loose?: boolean;
  /** The sizes a pack listing sells ("500 g", "1 kg"): its name carries none, the size filter still finds it. */
  packLabels?: readonly string[];
  /** The product's Hindi / Marathi names and search words, for ranking a search. */
  searchText?: string | null;
}

export interface Facet {
  value: string;
  label: string;
  count: number;
}

export interface BrowseFacets {
  categories: Facet[];
  types: Facet[];
  sizes: Facet[];
  prices: Facet[];
  /** /puja only; empty elsewhere. The label is the key: the page knows the names. */
  festivals: Facet[];
  kinds: Facet[];
  /** Offered only when they would narrow the list. */
  inStock: number;
  offer: number;
}

export interface BrowseResult {
  /** Every matching listing, in the order shown. */
  ids: string[];
  facets: BrowseFacets;
}

const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

/**
 * Applies the filters to a shop's listings (already narrowed by the search, in the shop's own
 * order: category, then name) and says which filters can narrow them further.
 */
export function browseProducts(listed: readonly BrowseIndexRow[], f: BrowseFilters, search: string | null = f.q): BrowseResult {
  const rows = search ? rankSearch(listed, search) : listed;
  const words = rows.map((r) => {
    const t = nameTokens(r.name);
    for (const label of r.packLabels ?? []) t.sizes.set(label.replace(" ", "").toLowerCase(), label);
    return t;
  });
  const range = f.price ? parsePriceRange(f.price) : null;
  const type = f.type?.toLowerCase() ?? null;
  const size = f.size?.toLowerCase() ?? null;

  const inCategory = rows.map((r, i) => ({ r, t: words[i] })).filter(({ r }) => !f.cat || r.categoryName === f.cat);
  const tests: Record<"type" | "size" | "price" | "festival" | "kind" | "stock" | "offer", (x: { r: BrowseIndexRow; t: NameTokens }) => boolean> = {
    type: ({ t }) => !type || t.words.has(type),
    size: ({ t }) => !size || t.sizes.has(size),
    price: ({ r }) => !range || inRange(r.pricePaise, range),
    // A list whose products carry neither (a shop's own page) is not narrowed by them.
    festival: ({ r }) => !f.festival || !r.festivals || r.festivals.includes(f.festival),
    kind: ({ r }) => !f.kind || r.loose == null || r.loose === (f.kind === "loose"),
    stock: ({ r }) => !f.inStock || r.buyable,
    offer: ({ r }) => !f.offer || r.percentOff > 0,
  };
  /** Rows passing every filter but one, so that filter's other choices show what they would give. */
  const without = (skip: keyof typeof tests | null) =>
    inCategory.filter((x) => (Object.keys(tests) as (keyof typeof tests)[]).every((k) => k === skip || tests[k](x)));

  const matching = without(null).map((x) => x.r);

  const categories = new Map<string, number>();
  for (const r of rows) categories.set(r.categoryName, (categories.get(r.categoryName) ?? 0) + 1);

  return {
    ids: sortRows(matching, f.sort).map((r) => r.shopProductId),
    facets: {
      categories: [...categories].map(([value, count]) => ({ value, label: value, count })),
      types: wordFacets(without("type").map((x) => x.t), type),
      sizes: sizeFacets(without("size").map((x) => x.t), size),
      prices: priceFacets(without("price").map((x) => x.r.pricePaise), f.price),
      festivals: countFacets(without("festival").flatMap((x) => x.r.festivals ?? [])),
      kinds: countFacets(without("kind").flatMap((x) => (x.r.loose == null ? [] : x.r.loose ? "loose" : "packed"))),
      inStock: without("stock").filter((x) => x.r.buyable).length,
      offer: without("offer").filter((x) => x.r.percentOff > 0).length,
    },
  };
}

/**
 * The search also matches a product's category, so "sugar" found all of "Sugar, Salt & Sweeteners" —
 * and showed salt first (owner, 24 Dec 2026). Products named for the search now come first. One found
 * only by its category stays, after them, unless its own name says it is another of the goods that
 * category lists: "Salt Tata" is not sugar; "Red Label" in "Tea & Coffee" may well be tea.
 * Before all of them, products whose name (or one of their other names) begins with a searched word:
 * sugar comes before "Muesli, no added sugar". The page's category sections follow this order.
 */
export function rankSearch(rows: readonly BrowseIndexRow[], search: string): BrowseIndexRow[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const begins: BrowseIndexRow[] = [];
  const named: BrowseIndexRow[] = [];
  const byCategory: BrowseIndexRow[] = [];
  for (const r of rows) {
    const own = `${r.name} ${r.searchText ?? ""}`.toLowerCase();
    const category = r.categoryName.toLowerCase();
    // A word found in neither (the brand's or the shop's name) says nothing about the category.
    const only = words.filter((w) => !own.includes(w) && category.includes(w));
    if (only.length === 0) {
      const names = [r.name, ...(r.searchText ?? "").split("|")].map((n) => n.trim().toLowerCase());
      (names.some((n) => words.some((w) => n.startsWith(w))) ? begins : named).push(r);
      continue;
    }
    const goods = category.split(/[,&/]|\band\b/).map((g) => g.trim()).filter(Boolean);
    const others = goods.filter((g) => !only.some((w) => g.includes(w))).flatMap((g) => g.match(/[\p{L}\p{M}]{3,}/gu) ?? []);
    const ownWords = new Set(own.match(/[\p{L}\p{M}]+/gu) ?? []);
    if (!others.some((g) => ownWords.has(g) || ownWords.has(g.replace(/s$/, "")))) byCategory.push(r);
  }
  return [...begins, ...named, ...byCategory];
}

const countFacets = (values: string[]): Facet[] =>
  [...new Set(values)].map((value) => ({ value, label: value, count: values.filter((v) => v === value).length }));

function sortRows(rows: BrowseIndexRow[], sort: BrowseSort): BrowseIndexRow[] {
  if (sort === "shop") {
    // The shop's own category order, what can be bought now first within each category.
    const order = new Map<string, number>();
    for (const r of rows) if (!order.has(r.categoryName)) order.set(r.categoryName, order.size);
    return [...rows].sort(
      (a, b) => order.get(a.categoryName)! - order.get(b.categoryName)! || Number(b.buyable) - Number(a.buyable),
    );
  }
  // What cannot be bought, then what has no price, goes last whatever the order.
  const byPrice = (a: BrowseIndexRow, b: BrowseIndexRow, dir: 1 | -1) =>
    Number(a.pricePaise == null) - Number(b.pricePaise == null) || dir * ((a.pricePaise ?? 0) - (b.pricePaise ?? 0));
  return [...rows].sort((a, b) => {
    const first = Number(b.buyable) - Number(a.buyable);
    if (first) return first;
    const then =
      sort === "price_asc" ? byPrice(a, b, 1) : sort === "price_desc" ? byPrice(a, b, -1) : sort === "discount" ? b.percentOff - a.percentOff : 0;
    return then || collator.compare(a.name, b.name);
  });
}

const inRange = (paise: number | null, r: { min: number; max: number | null }) =>
  paise != null && paise >= r.min * 100 && (r.max == null || paise < r.max * 100);

/* ------------------------------------------------ filters read from the product names */

interface NameTokens {
  /** Lower-case word → as the shop wrote it. */
  words: Map<string, string>;
  /** "33g" → "33 g". */
  sizes: Map<string, string>;
}

const SIZE = /(\d+(?:\.\d+)?)\s?(kgs?|gms?|grams?|g|ml|ltrs?|litres?|liters?|l|pcs|pieces?)(?![\p{L}\p{M}\p{N}])/giu;
/** Words that say nothing about what a product is. */
const PLAIN_WORDS = new Set(
  "and the for with from per pack packs packet packets box boxes pouch bottle jar piece pieces pcs set new best special premium super extra fresh pure quality small medium large big mini size rs mrp free combo loose packed".split(" "),
);

const unitOf = (u: string) => {
  const s = u.toLowerCase();
  if (s.startsWith("kg")) return "kg";
  if (s.startsWith("g")) return "g";
  if (s === "ml") return "ml";
  if (s.startsWith("l")) return "L";
  return "pcs";
};

export function nameTokens(name: string): NameTokens {
  const sizes = new Map<string, string>();
  const rest = name.replace(SIZE, (_, n: string, u: string) => {
    const label = `${Number(n)} ${unitOf(u)}`;
    sizes.set(label.replace(" ", "").toLowerCase(), label);
    return " ";
  });
  const words = new Map<string, string>();
  for (const w of rest.match(/[\p{L}\p{M}]+/gu) ?? []) {
    const key = w.toLowerCase();
    if ([...key].length >= 3 && !PLAIN_WORDS.has(key) && !words.has(key)) words.set(key, w);
  }
  return { words, sizes };
}

const MAX_TYPES = 10;
const MAX_SIZES = 10;

/**
 * "Filter by product" for shops whose products all sit in one category: the words several products
 * share and the others do not. A word on nearly every product (the maker's name) is no filter.
 */
function wordFacets(rows: NameTokens[], selected: string | null): Facet[] {
  const seen = new Map<string, { label: string; at: number[] }>();
  rows.forEach((t, i) => {
    for (const [key, label] of t.words) {
      const entry = seen.get(key) ?? { label, at: [] };
      entry.at.push(i);
      seen.set(key, entry);
    }
  });
  const least = Math.max(2, Math.ceil(rows.length * 0.04));
  const most = rows.length * 0.9;
  const groups = new Set<string>();
  const out: Facet[] = [];
  const ranked = [...seen].sort((a, b) => b[1].at.length - a[1].at.length || collator.compare(a[0], b[0]));
  for (const [value, { label, at }] of ranked) {
    const chosen = value === selected;
    if (!chosen && (rows.length < 6 || at.length < least || at.length > most)) continue;
    // Two words always used together ("Dhoop Stick") are one choice.
    const group = at.join();
    if (!chosen && groups.has(group)) continue;
    groups.add(group);
    if (chosen || out.length < MAX_TYPES) out.push({ value, label: titled(label), count: at.length });
  }
  return out;
}

const titled = (w: string) => w.charAt(0).toUpperCase() + (w === w.toUpperCase() ? w.slice(1).toLowerCase() : w.slice(1));

function sizeFacets(rows: NameTokens[], selected: string | null): Facet[] {
  const seen = new Map<string, Facet>();
  for (const t of rows)
    for (const [value, label] of t.sizes) {
      const f = seen.get(value) ?? { value, label, count: 0 };
      f.count += 1;
      seen.set(value, f);
    }
  if (seen.size < 2 && !(selected && seen.has(selected))) return [];
  const top = [...seen.values()].sort((a, b) => b.count - a.count);
  const kept = top.filter((f, i) => i < MAX_SIZES || f.value === selected);
  return kept.sort((a, b) => sizeRank(a.label) - sizeRank(b.label));
}

/** Weights, then volumes, then counts, each smallest first. */
function sizeRank(label: string): number {
  const [n, unit] = label.split(" ");
  const amount = Number(n) * (unit === "kg" || unit === "L" ? 1000 : 1);
  return amount + (unit === "ml" || unit === "L" ? 1e9 : unit === "pcs" ? 2e9 : 0);
}

const PRICE_STEPS = [0, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 50000];

/** Price bands that hold products; none when every price falls in one band. */
function priceFacets(prices: (number | null)[], selected: string | null): Facet[] {
  const bands = PRICE_STEPS.map((min, i) => ({ min, max: PRICE_STEPS[i + 1] ?? null }))
    .map((b) => ({ ...b, value: `${b.min}-${b.max ?? ""}`, count: prices.filter((p) => inRange(p, b)).length }))
    .filter((b) => b.count > 0 || b.value === selected);
  if (bands.length < 2 && !bands.some((b) => b.value === selected)) return [];
  return bands.map((b) => ({ value: b.value, label: priceLabel(b.min, b.max), count: b.count }));
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export function priceLabel(min: number, max: number | null): string {
  return max == null ? `${rupees(min)}+` : `${rupees(min)} – ${rupees(max)}`;
}
