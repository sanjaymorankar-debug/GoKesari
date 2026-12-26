import { cookies } from "next/headers";
import Link from "next/link";

import { ShopBrowser } from "@/components/shop-browse/shop-browser";
import { EmptyState } from "@/components/ui";
import { PUJA_FESTIVALS, PUJA_SHOP_TYPE_KEY, festivalLabel, formatIst } from "@/lib/puja";
import { BROWSE_CHUNK, browseQueryString, parseBrowseFilters, parseProductView, PRODUCT_VIEW_COOKIE } from "@/lib/shop-browse";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { liveFestivalCollections } from "@/server/puja/admin";
import { listPujaCategories } from "@/server/puja/service";
import { listPujaStorefront } from "@/server/puja/storefront";
import { getCartLineQuantities } from "@/server/services/cart";
import { favouritesOn } from "@/server/services/favourites-flag";
import { browsePuja, nearbyScope } from "@/server/services/shop-browse";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({
  path: "/puja",
  title: "Puja Samagri",
  description:
    "Buy puja samagri online from shops near you: agarbatti, dhoop, diye, camphor, kumkum, havan samagri and puja kits, for delivery or pickup.",
});
export const dynamic = "force-dynamic";

type Query = Partial<Record<string, string | string[]>>;

const T = {
  title: { en: "Puja Samagri", hi: "पूजा सामग्री", mr: "पूजा साहित्य" },
  subtitle: {
    en: "Agarbatti, diye, havan samagri, kumkum, murti, puja kits and temple supplies from shops near you.",
    hi: "अगरबत्ती, दीये, हवन सामग्री, कुमकुम, मूर्ति, पूजा किट और मंदिर सामग्री — आपके पास की दुकानों से।",
    mr: "अगरबत्ती, दिवे, हवन साहित्य, कुंकू, मूर्ती, पूजा किट आणि मंदिर साहित्य — जवळच्या दुकानांतून.",
  },
  nearby: { en: "Puja shops near me", hi: "पास की पूजा दुकानें", mr: "जवळची पूजा दुकाने" },
  search: { en: "Search kapur, agarbatti, दीया, कुंकू…", hi: "कपूर, अगरबत्ती, दीया खोजें…", mr: "कापूर, अगरबत्ती, पणती शोधा…" },
  nearYou: { en: "From shops that deliver to you", hi: "आप तक डिलीवरी करने वाली दुकानों से", mr: "तुमच्यापर्यंत डिलिव्हरी करणाऱ्या दुकानांतून" },
  everyShop: { en: "From every puja shop", hi: "हर पूजा दुकान से", mr: "प्रत्येक पूजा दुकानातून" },
  showAll: { en: "Show all shops", hi: "सभी दुकानें दिखाएँ", mr: "सर्व दुकाने दाखवा" },
  festivalFirst: { en: "Festival kits first", hi: "त्योहार किट पहले", mr: "सणाचे किट आधी" },
  none: { en: "No puja items near you yet.", hi: "आपके पास अभी कोई पूजा सामग्री नहीं है।", mr: "तुमच्या जवळ अजून पूजा साहित्य नाही." },
} as const;

function pick<K extends keyof typeof T>(key: K, lang: "en" | "hi" | "mr"): string {
  return T[key][lang];
}

/**
 * Customer storefront for the Puja Samagri shop type (docs/puja-samagri-2026-11, brief §7): every
 * puja product on one page (docs/shop-one-page-2026-12).
 */
export default async function PujaPage({ searchParams }: { searchParams: Promise<Query> }) {
  const [query, lang, user, cookieStore] = await Promise.all([searchParams, getBoardLang(), getCurrentUser(), cookies()]);
  // Shops that deliver to the customer first; "all=1" (or no location / none nearby) shows every puja shop.
  const all = query.all === "1";
  const [categories, live, shopIds] = await Promise.all([
    listPujaCategories().catch(() => []),
    liveFestivalCollections(),
    nearbyScope(user?.id, all),
  ]);
  const parsed = parseBrowseFilters(query);
  const filters = {
    ...parsed,
    // Links made before this page was one list name the category by its slug, and the price as min / max.
    cat: categories.find((c) => c.slug === parsed.cat)?.name ?? parsed.cat,
    price: parsed.price ?? parseBrowseFilters({ price: query.min || query.max ? `${query.min || 0}-${query.max || ""}` : undefined }).price,
    festival: PUJA_FESTIVALS.some((f) => f.key === parsed.festival) ? parsed.festival : null,
  };
  const [browse, cartLines, favourites] = await Promise.all([
    browsePuja(shopIds, filters, { userId: user?.id, liveFestivals: live.map((l) => l.festivalKey) }),
    user ? getCartLineQuantities(user.id) : null,
    favouritesOn(),
  ]);
  const everything = filters.q ? (await listPujaStorefront({ shopIds, limit: 1 })).total : browse.searched;
  const keep = all ? "all=1" : "";
  const qs = browseQueryString(filters);
  const festivalHref = (key: string) => `/puja?${keep ? `${keep}&` : ""}festival=${key}`;
  const showAll = (href: string) => (
    <Link href={href} className="font-semibold text-kesari-800 underline">
      {pick("showAll", lang)}
    </Link>
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4" data-testid="puja-page">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">🪔 {pick("title", lang)}</h1>
          <p className="text-sm text-ink-700">{pick("subtitle", lang)}</p>
        </div>
        <Link prefetch={false} href={`/shops/nearby?type=${PUJA_SHOP_TYPE_KEY}`} className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-kesari-600 bg-white px-3 text-sm font-semibold text-kesari-800" data-testid="puja-nearby">
          📍 {pick("nearby", lang)}
        </Link>
      </header>

      {live.length ? (
        <section aria-label="Festival collections" className="grid gap-2 sm:grid-cols-2" data-testid="puja-festival-banners">
          {live.map((c) => (
            <Link
              key={c.id}
              href={festivalHref(c.festivalKey)}
              className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-kesari-600 to-orange-500 p-4 text-white shadow-sm"
            >
              <span aria-hidden className="text-3xl">🎉</span>
              <span className="min-w-0">
                <span className="block text-lg font-bold">{(lang === "hi" ? c.titleHi : lang === "mr" ? c.titleMr : null) || c.title}</span>
                <span className="block text-sm text-white/90">
                  {c.subtitle ?? `${festivalLabel(c.festivalKey, lang)} kits and items`} · till {formatIst(c.endsAt).replace(/ \d\d\.\d\d IST$/, "")}
                </span>
              </span>
            </Link>
          ))}
        </section>
      ) : null}

      {everything === 0 ? (
        <EmptyState title={pick("none", lang)} action={shopIds ? showAll("/puja?all=1") : undefined} />
      ) : (
        <ShopBrowser
          lang={lang}
          path="/puja"
          api="/api/puja/browse"
          keep={keep}
          searchLabel={pick("search", lang)}
          note={
            <>
              {pick(shopIds ? "nearYou" : "everyShop", lang)}
              {shopIds ? <> · {showAll(`/puja?all=1${qs ? `&${qs}` : ""}`)}</> : null}
              {live.length && !filters.festival && filters.sort === "shop" ? ` · ${pick("festivalFirst", lang)}` : ""}
            </>
          }
          filters={filters}
          first={browse.items}
          firstSize={BROWSE_CHUNK}
          total={browse.total}
          shopTotal={everything}
          facets={browse.facets}
          categoryLabels={Object.fromEntries(categories.map((c) => [c.name, `${c.emoji ?? ""} ${(lang === "hi" ? c.nameHi : lang === "mr" ? c.nameMr : null) ?? c.name}`.trim()]))}
          festivalLabels={Object.fromEntries(PUJA_FESTIVALS.map((f) => [f.key, f[lang]]))}
          signedIn={Boolean(user)}
          cartLines={cartLines}
          favourites={favourites}
          initialView={parseProductView(cookieStore.get(PRODUCT_VIEW_COOKIE)?.value)}
        />
      )}
    </div>
  );
}
