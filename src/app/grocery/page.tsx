import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Icon } from "@/components/board/icons";
import { ShopBrowser } from "@/components/shop-browse/shop-browser";
import { EmptyState } from "@/components/ui";
import { tr, type Lang, type Text } from "@/lib/board/i18n";
import { GROCERY_ZONES, sectionName } from "@/lib/grocery/sections";
import { BROWSE_CHUNK, browseQueryString, parseBrowseFilters, parseProductView, PRODUCT_VIEW_COOKIE } from "@/lib/shop-browse";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { countGroceryProducts, listGrocerySections, type GrocerySectionRow } from "@/server/grocery/storefront";
import { getCartLineQuantities } from "@/server/services/cart";
import { favouritesOn } from "@/server/services/favourites-flag";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { browseGrocery, nearbyScope } from "@/server/services/shop-browse";
import { uxAuditFlags } from "@/server/ux-audit/flags";

export const metadata = { title: "Grocery & Supermarket" };
export const dynamic = "force-dynamic";

type Query = { section?: string; all?: string; [filter: string]: string | string[] | undefined };

const T = {
  title: { en: "Grocery & Supermarket", hi: "किराना और सुपरमार्केट", mr: "किराणा व सुपरमार्केट" },
  subtitle: {
    en: "Everything for the home in 33 sections — from shops near you.",
    hi: "घर की हर चीज़, 33 विभागों में — आपके पास की दुकानों से।",
    mr: "घरासाठी सर्व काही, 33 विभागांत — जवळच्या दुकानांतून.",
  },
  nearby: { en: "Grocery shops near me", hi: "पास की किराना दुकानें", mr: "जवळची किराणा दुकाने" },
  search: { en: "Search atta, चावल, तांदूळ, Amul, kanda…", hi: "आटा, चावल, दाल, अमूल खोजें…", mr: "पीठ, तांदूळ, डाळ, अमूल शोधा…" },
  items: { en: "items", hi: "सामान", mr: "वस्तू" },
  item: { en: "item", hi: "सामान", mr: "वस्तू" },
  soon: { en: "Coming soon", hi: "जल्द आ रहा है", mr: "लवकरच" },
  sections: { en: "All 33 sections", hi: "सभी 33 विभाग", mr: "सर्व 33 विभाग" },
  nearYou: { en: "From shops that deliver to you", hi: "आप तक डिलीवरी करने वाली दुकानों से", mr: "तुमच्यापर्यंत डिलिव्हरी करणाऱ्या दुकानांतून" },
  everyShop: { en: "From every grocery shop", hi: "हर किराना दुकान से", mr: "प्रत्येक किराणा दुकानातून" },
  showAll: { en: "Show all shops", hi: "सभी दुकानें दिखाएँ", mr: "सर्व दुकाने दाखवा" },
  noneYet: { en: "No grocery products near you yet.", hi: "आपके पास अभी कोई किराना सामान नहीं है।", mr: "तुमच्या जवळ अजून किराणा सामान नाही." },
} as const satisfies Record<string, Text>;

const t = (key: keyof typeof T, lang: Lang) => tr(T[key], lang);

/**
 * Customer storefront for grocery & supermarket shops: every product on one page, grouped by the
 * 33 sections, with one search (docs/grocery-supermarket-2026-12, docs/shop-one-page-2026-12).
 */
export default async function GroceryPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!(await isFeatureEnabled("grocery_sections_enabled"))) notFound();
  const [query, lang, user, ux, cookieStore] = await Promise.all([searchParams, getBoardLang(), getCurrentUser(), uxAuditFlags(), cookies()]);

  // Shops that deliver to the customer first; "all=1", no location or none nearby: every grocery shop.
  const shopIds = await nearbyScope(user?.id, query.all === "1");
  const sections = await listGrocerySections({ shopIds, includeOutOfStock: ux.showOutOfStock }).catch(() => [] as GrocerySectionRow[]);

  // A section tile (?section=…) is the category filter of that section.
  const section = typeof query.section === "string" ? sections.find((s) => s.slug === query.section) : undefined;
  const parsed = parseBrowseFilters(query);
  const filters = section ? { ...parsed, cat: section.categoryName ?? section.en } : parsed;

  const [browse, cartLines, favourites] = await Promise.all([
    browseGrocery(shopIds, filters, { userId: user?.id }),
    user ? getCartLineQuantities(user.id) : null,
    favouritesOn(),
  ]);
  const everything = filters.q ? await countGroceryProducts({ shopIds, includeOutOfStock: ux.showOutOfStock }) : browse.searched;
  const qs = browseQueryString(filters);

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

      {/* Open only while there is no product at all; a new choice closes it again, so the products are in view. */}
      <details key={qs} open={everything === 0} className="group rounded-2xl border border-[var(--gk-line)] bg-white" data-testid="grocery-sections">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-4 text-base font-bold text-ink-900 [&::-webkit-details-marker]:hidden">
          <span>🗂️ {t("sections", lang)}</span>
          <Icon name="chevron-down" size={20} className="text-ink-600 transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-cream-200 p-3">
          <SectionDirectory sections={sections} lang={lang} all={query.all === "1"} />
        </div>
      </details>

      {everything === 0 ? (
        <EmptyState title={t("noneYet", lang)} action={shopIds ? <ShowAll lang={lang} href="/grocery?all=1" /> : undefined} />
      ) : (
        <ShopBrowser
          lang={lang}
          path="/grocery"
          api="/api/grocery/browse"
          keep={query.all === "1" ? "all=1" : ""}
          searchLabel={t("search", lang)}
          note={
            <>
              {t(shopIds ? "nearYou" : "everyShop", lang)}
              {shopIds ? (
                <>
                  {" · "}
                  <ShowAll lang={lang} href={`/grocery?all=1${qs ? `&${qs}` : ""}`} />
                </>
              ) : null}
            </>
          }
          filters={filters}
          first={browse.items}
          firstSize={BROWSE_CHUNK}
          total={browse.total}
          shopTotal={everything}
          facets={browse.facets}
          categoryLabels={Object.fromEntries(sections.map((s) => [s.categoryName ?? s.en, `${s.emoji} ${sectionName(s, lang)}`]))}
          signedIn={Boolean(user)}
          cartLines={cartLines}
          favourites={favourites}
          initialView={parseProductView(cookieStore.get(PRODUCT_VIEW_COOKIE)?.value)}
        />
      )}
    </div>
  );
}

const ShowAll = ({ lang, href }: { lang: Lang; href: string }) => (
  <Link href={href} className="font-semibold text-kesari-800 underline">
    {t("showAll", lang)}
  </Link>
);

/** The six zones and their section tiles: emoji, name in the chosen language, examples and a count. */
function SectionDirectory({ sections, lang, all }: { sections: GrocerySectionRow[]; lang: Lang; all: boolean }) {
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
                    href={`/grocery?${all ? "all=1&" : ""}section=${s.slug}`}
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
