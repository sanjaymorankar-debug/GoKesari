import Link from "next/link";
import { notFound } from "next/navigation";

import { Pager } from "@/components/board/list-tabs";
import { ProductGrid } from "@/components/product-grid";
import { EmptyState } from "@/components/ui";
import { tr, type Lang, type Text } from "@/lib/board/i18n";
import {
  GROCERY_ZONES,
  expandGroceryQuery,
  grocerySectionBySlug,
  matchSections,
  sectionName,
} from "@/lib/grocery/sections";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { listGroceryProducts, listGrocerySections, type GrocerySectionRow } from "@/server/grocery/storefront";
import { getCustomerLocation } from "@/server/location";
import { getCartLineQuantities } from "@/server/services/cart";
import { favouritesOn } from "@/server/services/favourites-flag";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import type { StorefrontProduct } from "@/server/services/catalogue";
import { serviceableShopIds } from "@/server/services/serviceability";
import { uxAuditFlags } from "@/server/ux-audit/flags";

export const metadata = { title: "Grocery & Supermarket" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;
const EMPTY: { items: StorefrontProduct[]; total: number } = { items: [], total: 0 };

type Query = { section?: string; q?: string; page?: string; all?: string };

const T = {
  title: { en: "Grocery & Supermarket", hi: "किराना और सुपरमार्केट", mr: "किराणा व सुपरमार्केट" },
  subtitle: {
    en: "Everything for the home in 33 sections — from shops near you.",
    hi: "घर की हर चीज़, 33 विभागों में — आपके पास की दुकानों से।",
    mr: "घरासाठी सर्व काही, 33 विभागांत — जवळच्या दुकानांतून.",
  },
  nearby: { en: "Grocery shops near me", hi: "पास की किराना दुकानें", mr: "जवळची किराणा दुकाने" },
  search: { en: "Search atta, चावल, तांदूळ, Amul, kanda…", hi: "आटा, चावल, दाल, अमूल खोजें…", mr: "पीठ, तांदूळ, डाळ, अमूल शोधा…" },
  searchIn: { en: "Search in", hi: "इसमें खोजें", mr: "यात शोधा" },
  searchButton: { en: "Search", hi: "खोजें", mr: "शोधा" },
  allSections: { en: "All sections", hi: "सभी विभाग", mr: "सर्व विभाग" },
  items: { en: "items", hi: "सामान", mr: "वस्तू" },
  item: { en: "item", hi: "सामान", mr: "वस्तू" },
  soon: { en: "Coming soon", hi: "जल्द आ रहा है", mr: "लवकरच" },
  sections: { en: "Sections", hi: "विभाग", mr: "विभाग" },
  results: { en: "results", hi: "परिणाम", mr: "निकाल" },
  result: { en: "result", hi: "परिणाम", mr: "निकाल" },
  forQuery: { en: "for", hi: "के लिए", mr: "साठी" },
  nearYou: { en: "from shops that deliver to you", hi: "आप तक डिलीवरी करने वाली दुकानों से", mr: "तुमच्यापर्यंत डिलिव्हरी करणाऱ्या दुकानांतून" },
  everyShop: { en: "from every grocery shop", hi: "हर किराना दुकान से", mr: "प्रत्येक किराणा दुकानातून" },
  showAll: { en: "show all shops", hi: "सभी दुकानें दिखाएँ", mr: "सर्व दुकाने दाखवा" },
  searchAll: { en: "Search every section", hi: "सभी विभागों में खोजें", mr: "सर्व विभागांत शोधा" },
  noneHere: { en: "Nothing listed in this section yet.", hi: "इस विभाग में अभी कुछ नहीं है।", mr: "या विभागात अजून काही नाही." },
  noneFound: { en: "No items found.", hi: "कोई सामान नहीं मिला।", mr: "काहीही सापडले नाही." },
  tryOther: {
    en: "Try another word — English, Hindi or Marathi — or browse the sections below.",
    hi: "दूसरा शब्द आज़माएँ — अंग्रेज़ी, हिंदी या मराठी — या नीचे विभाग देखें।",
    mr: "दुसरा शब्द वापरा — इंग्रजी, हिंदी किंवा मराठी — किंवा खालील विभाग पाहा.",
  },
  otherShops: { en: "Shops near you may not list it yet.", hi: "पास की दुकानों ने शायद अभी इसे नहीं जोड़ा है।", mr: "जवळच्या दुकानांनी कदाचित अजून हे जोडलेले नाही." },
} as const satisfies Record<string, Text>;

const t = (key: keyof typeof T, lang: Lang) => tr(T[key], lang);

/** Customer storefront for grocery & supermarket shops: 33 sections in six zones, one search (docs/grocery-supermarket-2026-12). */
export default async function GroceryPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!(await isFeatureEnabled("grocery_sections_enabled"))) notFound();
  const [query, lang, user, ux] = await Promise.all([searchParams, getBoardLang(), getCurrentUser(), uxAuditFlags()]);
  const section = grocerySectionBySlug(query.section);
  const q = query.q?.trim().slice(0, 80) || null;
  const page = Math.max(1, Math.floor(Number(query.page) || 1));

  // Shops that deliver to the customer first; "all=1", no location or none nearby: every grocery shop.
  const location = await getCustomerLocation(user?.id).catch(() => null);
  const served = location && query.all !== "1" ? await serviceableShopIds(location).catch(() => null) : null;
  const shopIds = served && served.size > 0 ? [...served.keys()] : null;

  const sections = await listGrocerySections({ shopIds }).catch(() => [] as GrocerySectionRow[]);
  const active = section ? (sections.find((s) => s.slug === section.slug) ?? null) : null;
  const browsing = Boolean(active || q);

  const [{ items, total }, cartLines, favourites] = await Promise.all([
    browsing && (!active || active.categoryId)
      ? listGroceryProducts({
          shopIds,
          categoryId: active?.categoryId ?? null,
          query: q ? expandGroceryQuery(q) : null,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
          includeOutOfStock: ux.showOutOfStock,
        }).catch(() => EMPTY)
      : EMPTY,
    user ? getCartLineQuantities(user.id) : null,
    favouritesOn(),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const href = (extra: Partial<Query>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page: undefined, ...extra })) if (v) next.set(k, String(v));
    const s = next.toString();
    return s ? `/grocery?${s}` : "/grocery";
  };
  const scopeLine = shopIds ? t("nearYou", lang) : t("everyShop", lang);
  const sectionChips = q && !active ? matchSections(q) : [];

  // A search across sections is shown section by section, in catalogue order.
  const groups: { section: GrocerySectionRow | null; items: typeof items }[] = [];
  if (!active) {
    for (const item of items) {
      const sec = sections.find((s) => s.categoryId === item.categoryId) ?? null;
      const group = groups.find((g) => g.section?.slug === sec?.slug);
      if (group) group.items.push(item);
      else groups.push({ section: sec, items: [item] });
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4" data-testid="grocery-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">
            <Link href="/grocery" className="hover:underline">🛒 {t("title", lang)}</Link>
          </h1>
          <p className="text-sm text-ink-700">{t("subtitle", lang)}</p>
        </div>
        <Link
          prefetch={false}
          href="/shops/nearby?type=GROCERY_KIRANA"
          className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-kesari-600 bg-white px-3 text-sm font-semibold text-kesari-800"
          data-testid="grocery-nearby"
        >
          📍 {t("nearby", lang)}
        </Link>
      </header>

      {/* One search box: English, Hindi, Marathi, brands and Roman-letter words (chawal, kanda). */}
      <form action="/grocery" method="get" role="search" className="py-1" data-testid="grocery-search">
        {active ? <input type="hidden" name="section" value={active.slug} /> : null}
        {query.all === "1" ? <input type="hidden" name="all" value="1" /> : null}
        <label className="sr-only" htmlFor="grocery-q">
          {active ? `${t("searchIn", lang)} ${sectionName(active, lang)}` : t("search", lang)}
        </label>
        <div className="flex gap-2">
          <input
            id="grocery-q"
            name="q"
            type="search"
            defaultValue={q ?? ""}
            enterKeyHint="search"
            autoComplete="off"
            placeholder={active ? `${t("searchIn", lang)} ${active.emoji} ${sectionName(active, lang)}…` : t("search", lang)}
            className="min-h-12 w-full rounded-xl border border-cream-200 bg-white px-3 text-base shadow-sm"
          />
          <button type="submit" className="min-h-12 shrink-0 rounded-xl bg-kesari-600 px-4 text-sm font-semibold text-white">
            {t("searchButton", lang)}
          </button>
        </div>
      </form>

      {browsing ? (
        <nav aria-label={t("sections", lang)} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" data-testid="grocery-section-bar">
          <Link href={href({ section: undefined })} className={chip(!active)}>
            {t("allSections", lang)}
          </Link>
          {sections.map((s) => (
            <Link
              key={s.slug}
              href={href({ section: s.slug })}
              aria-current={active?.slug === s.slug ? "page" : undefined}
              className={chip(active?.slug === s.slug, s.count === 0)}
            >
              <span aria-hidden>{s.emoji}</span> {sectionName(s, lang)}
              {s.count ? <span className="text-xs opacity-80">{s.count}</span> : null}
            </Link>
          ))}
        </nav>
      ) : null}

      {!browsing ? (
        <SectionDirectory sections={sections} lang={lang} />
      ) : (
        <>
          {active ? (
            <div className="flex items-center gap-3" data-testid="grocery-section-head">
              <span aria-hidden className="text-4xl">{active.emoji}</span>
              <div className="min-w-0">
                <h2 className="text-xl font-bold text-ink-900">{sectionName(active, lang)}</h2>
                <p className="text-sm text-ink-700">
                  {lang === "en" ? `${active.hi} · ${active.mr}` : active.en} · {tr(active.examples, lang)}
                </p>
              </div>
            </div>
          ) : null}

          {sectionChips.length ? (
            <div className="flex flex-wrap items-center gap-2" data-testid="grocery-matching-sections">
              <span className="text-sm font-semibold text-ink-800">{t("sections", lang)}:</span>
              {sectionChips.map((s) => (
                <Link key={s.slug} href={href({ section: s.slug, q: undefined })} className={chip(false)}>
                  <span aria-hidden>{s.emoji}</span> {sectionName(s, lang)}
                </Link>
              ))}
            </div>
          ) : null}

          <p className="text-sm text-ink-700" data-testid="grocery-result-count">
            {total} {t(q ? (total === 1 ? "result" : "results") : total === 1 ? "item" : "items", lang)}
            {q ? ` ${t("forQuery", lang)} “${q}”` : ""} {scopeLine}
            {shopIds ? (
              <>
                {" · "}
                <Link href={href({ all: "1" })} className="font-semibold text-kesari-800 underline">
                  {t("showAll", lang)}
                </Link>
              </>
            ) : null}
            {active && q ? (
              <>
                {" · "}
                <Link href={href({ section: undefined })} className="font-semibold text-kesari-800 underline">
                  {t("searchAll", lang)}
                </Link>
              </>
            ) : null}
          </p>

          {items.length === 0 ? (
            <EmptyState
              title={q ? t("noneFound", lang) : t("noneHere", lang)}
              description={`${q ? t("tryOther", lang) : ""} ${t("otherShops", lang)}`.trim()}
            />
          ) : active ? (
            <ProductGrid lang={lang} products={items} signedIn={Boolean(user)} cartLines={cartLines} favourites={favourites} />
          ) : (
            groups.map((g) => (
              <section key={g.section?.slug ?? "other"} aria-label={g.section ? sectionName(g.section, lang) : "Other"} className="space-y-2" data-testid="grocery-result-group">
                <h2 className="flex items-center gap-2 text-lg font-bold text-ink-900">
                  {g.section ? (
                    <Link href={href({ section: g.section.slug, q: undefined })} className="hover:underline">
                      <span aria-hidden>{g.section.emoji}</span> {sectionName(g.section, lang)}
                    </Link>
                  ) : (
                    <span>🛍️ {lang === "hi" ? "अन्य" : lang === "mr" ? "इतर" : "Other"}</span>
                  )}
                  <span className="text-sm font-normal text-ink-600">{g.items.length}</span>
                </h2>
                <ProductGrid lang={lang} products={g.items} signedIn={Boolean(user)} cartLines={cartLines} favourites={favourites} />
              </section>
            ))
          )}
          {pageCount > 1 ? (
            <Pager lang={lang} page={page} pageCount={pageCount} hrefFor={(n) => `${href({})}${href({}).includes("?") ? "&" : "?"}page=${n}`} />
          ) : null}
          {q && items.length === 0 ? <SectionDirectory sections={sections} lang={lang} /> : null}
        </>
      )}
    </div>
  );
}

function chip(on: boolean, dim = false): string {
  return `inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full border px-3 text-sm font-semibold ${
    on
      ? "border-kesari-600 bg-kesari-600 text-white"
      : `border-[var(--gk-line)] bg-white hover:border-kesari-400 ${dim ? "text-ink-500" : "text-ink-800"}`
  }`;
}

/** The six zones and their section tiles: emoji, name in the chosen language, examples and a count. */
function SectionDirectory({ sections, lang }: { sections: GrocerySectionRow[]; lang: Lang }) {
  return (
    <div className="space-y-6" data-testid="grocery-zones">
      {GROCERY_ZONES.map((zone) => {
        const inZone = sections.filter((s) => s.zone === zone.key);
        if (!inZone.length) return null;
        return (
          <section key={zone.key} aria-labelledby={`zone-${zone.key}`} className="space-y-2">
            <h2 id={`zone-${zone.key}`} className="text-lg font-bold text-ink-900">
              <span aria-hidden>{zone.emoji}</span> {tr(zone.name, lang)}
            </h2>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {inZone.map((s) => (
                <li key={s.slug}>
                  <Link
                    href={`/grocery?section=${s.slug}`}
                    className="flex h-full min-h-24 items-start gap-3 rounded-2xl border border-[var(--gk-line)] bg-white p-3 shadow-sm transition hover:border-kesari-400 hover:shadow"
                    data-testid="grocery-section-tile"
                    data-section={s.slug}
                  >
                    <span aria-hidden className="text-3xl leading-none">{s.emoji}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-bold leading-tight text-ink-900">{sectionName(s, lang)}</span>
                      {lang !== "en" ? <span className="block text-xs text-ink-600">{s.en}</span> : null}
                      <span className="mt-0.5 line-clamp-2 block text-xs text-ink-600">{tr(s.examples, lang)}</span>
                      <span className={`mt-1 block text-xs font-semibold ${s.count ? "text-leaf-700" : "text-ink-500"}`}>
                        {s.count ? `${s.count} ${tr(s.count === 1 ? T.item : T.items, lang)}` : tr(T.soon, lang)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
