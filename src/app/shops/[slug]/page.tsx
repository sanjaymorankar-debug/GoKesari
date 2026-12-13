import { uxAuditFlags } from "@/server/ux-audit/flags";
import { Icon } from "@/components/board/icons";
import { deliveryHoursLabel, deliveryHoursSummary, isDeliveryOpenNow, shopHoursLabel } from "@/lib/shop-hours";
import { notFound } from "next/navigation";
import Link from "next/link";

import { ListTabs, Pager } from "@/components/board/list-tabs";
import { PlanCard } from "@/components/plan-cards";
import { ProductGrid } from "@/components/product-grid";
import { favouritesOn } from "@/server/services/favourites-flag";
import { RatingBadge } from "@/components/rating-badge";
import { Alert, Badge, Card, ClassificationBadge, EmptyState, PageHeader } from "@/components/ui";
import { tr } from "@/lib/board/i18n";
import { listShopReviews } from "@/server/services/ratings";
import { listPublicPlansForShop } from "@/server/services/subscription-plans";
import { shopTypeLabel } from "@/lib/shop-types";
import { expandGroceryQuery, grocerySectionForCategory, isGroceryShopType, sectionName } from "@/lib/grocery/sections";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { getCartLineQuantities } from "@/server/services/cart";
import { countStorefrontProducts, listStorefrontCategories, listStorefrontProducts } from "@/server/services/catalogue";
import { getLiveOffers, listLiveOffersForShop, priceWithOffers } from "@/server/services/shop-offers";
import { listGalleryPhotos } from "@/server/services/shop-gallery";
import { getPublicShopBySlug, getSuspendedShopNameBySlug, isShopOpenNow } from "@/server/services/shops";
import { getCustomerLocation } from "@/server/location";
import { nearbyOfferCounts } from "@/server/services/home-discovery";
import { serviceableShopIds, withWalletGate } from "@/server/services/serviceability";

export const dynamic = "force-dynamic";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Products a page, within one category. */
const PAGE_SIZE = 6;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const shop = await getPublicShopBySlug(slug);
  return { title: shop?.name ?? "Shop" };
}

/** Public shop profile (§16). Only APPROVED shops resolve — others 404. */
export default async function ShopPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ cat?: string; page?: string; q?: string }>;
}) {
  const [{ slug }, query, lang] = await Promise.all([params, searchParams, getBoardLang()]);
  const shop = await getPublicShopBySlug(slug);
  if (!shop) {
    const suspended = await getSuspendedShopNameBySlug(slug);
    if (!suspended) notFound();
    return (
      <div className="mx-auto max-w-xl px-4 py-12" data-testid="shop-suspended">
        <Alert tone="danger" title={suspended}>
          {tr({ en: "This shop is suspended and is not taking orders.", hi: "यह दुकान निलंबित है और ऑर्डर नहीं ले रही है।", mr: "हे दुकान निलंबित आहे आणि ऑर्डर घेत नाही." }, lang)}
        </Alert>
      </div>
    );
  }
  // Paused by the owner, below its wallet minimum or missing a legal document: still shown, with a notice.
  const [{ ordersPaused: paused }] = await withWalletGate([shop]);

  const ux = await uxAuditFlags();
  const [user, categories, galleryPhotos] = await Promise.all([
    getCurrentUser(),
    listStorefrontCategories(shop.id, { includeOutOfStock: ux.showOutOfStock }),
    listGalleryPhotos(shop.id),
  ]);
  // One category at a time, one page at a time, straight from the database: the
  // page used to load the first 100 products only, so a big shop's later
  // categories never appeared (TC-CAT-050).
  // docs/grocery-supermarket-2026-12 (flag grocery_sections_enabled): a grocery / supermarket shop shows
  // its sections with emoji and names in the chosen language, and a search inside the shop.
  const grocery = isGroceryShopType(shop.shopType) && (await isFeatureEnabled("grocery_sections_enabled"));
  const shopQuery = grocery ? query.q?.trim().slice(0, 80) || null : null;
  const activeEntry = categories.find((c) => c.categoryName === query.cat) ?? categories[0] ?? null;
  const searchTotal = shopQuery
    ? await countStorefrontProducts({ shopId: shop.id, query: expandGroceryQuery(shopQuery), includeOutOfStock: ux.showOutOfStock })
    : 0;
  const pageCount = Math.max(1, Math.ceil((shopQuery ? searchTotal : (activeEntry?.count ?? 0)) / PAGE_SIZE));
  // A page number out of range shows the nearest page.
  const page = Math.min(pageCount, Math.max(1, Math.floor(Number(query.page) || 1)));
  const [listed, reviews, liveOffers, offerRows, cartLines, plans] = await Promise.all([
    shopQuery
      ? listStorefrontProducts({ shopId: shop.id, query: expandGroceryQuery(shopQuery), limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, includeOutOfStock: ux.showOutOfStock })
      : activeEntry
        ? listStorefrontProducts({ shopId: shop.id, categoryId: activeEntry.categoryId, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, includeOutOfStock: ux.showOutOfStock })
        : [],
    listShopReviews(shop.id, 5),
    listLiveOffersForShop(shop.id),
    getLiveOffers([shop.id]),
    user ? getCartLineQuantities(user.id) : null,
    // docs/subscription-plans-2026-11: the shop's subscription plans.
    listPublicPlansForShop(shop.id).catch(() => []),
  ]);
  // F8: live shop offers lower the online price shown (and charged in the cart).
  const products = listed.map((p) => {
    const priced = priceWithOffers(
      p.onlinePricePaise,
      { shopId: shop.id, shopProductId: p.shopProductId, categoryId: p.categoryId ?? "" },
      offerRows,
    );
    return priced.offer ? { ...p, offerPricePaise: priced.unitPricePaise, offerTitle: priced.offer.title } : p;
  });

  const open = isShopOpenNow(shop);
  // Owner 08-Dec-2026: delivery time, separate from shop time (null = delivers whenever open).
  const deliveryHours = shop.deliveryAvailable ? deliveryHoursSummary(shop) : null;
  const deliveringNow = isDeliveryOpenNow(shop);
  // Products are grouped by category, per §16 — generic across all 44 shop
  // types rather than assuming dairy/bakery.
  const activeCategory = shopQuery ? "" : (activeEntry?.categoryName ?? "");
  const tabLabel = (name: string) => {
    const section = grocery ? grocerySectionForCategory({ name }) : null;
    return section ? `${section.emoji} ${sectionName(section, lang)}` : name;
  };
  // docs/homepage-uiux-2026-10 (F4): "Compare N prices" when other nearby shops sell the same product.
  const location = await getCustomerLocation(user?.id).catch(() => null);
  const nearby = location ? await serviceableShopIds(location).catch(() => null) : null;
  const compareCounts = nearby ? await nearbyOfferCounts(products.map((p) => p.productId), [...nearby.keys()]) : undefined;

  return (
    <>
      <Card className="mb-6 overflow-hidden">
        <div className="h-28 bg-gradient-to-br from-kesari-100 via-cream-100 to-leaf-100" />
        <div className="p-6">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {ux.hideInternalLabels ? null : <ClassificationBadge value={shop.classification} />}
            <Badge>{shopTypeLabel(shop.shopType)}</Badge>
            {ux.hoursNotSet && shop.openingHours.length === 0 ? (
              <Badge>Hours not set</Badge>
            ) : open ? (
              <Badge tone="success">Open now</Badge>
            ) : (
              <Badge tone="danger">Closed</Badge>
            )}
            {shop.deliveryAvailable ? (
              deliveringNow ? <Badge tone="info">Delivery</Badge> : <Badge>Pickup only now</Badge>
            ) : null}
          </div>

          <h1 className="text-2xl font-semibold text-ink-900">{shop.name}</h1>
          <div className="mt-1">
            <RatingBadge avgX100={shop.ratingAvgX100} count={shop.ratingCount} />
          </div>
          {paused ? (
            <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" data-testid="shop-paused-banner">
              This shop is not taking orders online right now. You can still look through its products.
            </p>
          ) : null}
          <p className="mt-2 text-sm font-medium text-ink-700" data-testid="shop-delivery-line">
            {shop.deliveryAvailable
              ? `Delivery ₹${(shop.deliveryFeePaise / 100).toFixed(0)}${
                  shop.freeDeliveryAbovePaise ? `, free above ₹${(shop.freeDeliveryAbovePaise / 100).toFixed(0)}` : ""
                }`
              : "Pickup only"}
            {deliveryHours ? ` · Delivery hours ${deliveryHours}` : null}
            {/* Shown before the cart refuses a smaller order (TC-DISC-013). */}
            {shop.minOrderPaise > 0 ? ` · Minimum order ₹${(shop.minOrderPaise / 100).toFixed(0)}` : null}
          </p>
          {/* docs/ux-audit-2026-11 (C3): three info tiles and the contact buttons (rule uxAudit2026.shopPageActions). */}
          {ux.shopPageActions ? (
            <div className="mt-3 space-y-3" data-testid="shop-actions">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-[14px] border border-[#F1E4D6] bg-white p-2">
                  <p className="text-xs text-[#57534E]">Hours</p>
                  <p className="text-sm font-bold text-[#1C1917]">{shopHoursLabel(shop)}</p>
                </div>
                <div className="rounded-[14px] border border-[#F1E4D6] bg-white p-2">
                  <p className="text-xs text-[#57534E]">{shop.deliveryAvailable ? "Delivery" : "Pickup"}</p>
                  <p className="text-sm font-bold text-[#1C1917]">
                    {deliveryHours
                      ? deliveryHoursLabel(shop)
                      : shop.preparationTimeMinutes
                        ? `Ready in ~${shop.preparationTimeMinutes} min`
                        : shop.deliveryAvailable
                          ? "Same day"
                          : "At the shop"}
                  </p>
                </div>
                <div className="rounded-[14px] border border-[#F1E4D6] bg-white p-2">
                  <p className="text-xs text-[#57534E]">Pay</p>
                  <p className="text-sm font-bold text-[#1C1917]">UPI · Card{shop.codEnabled && shop.deliveryAvailable ? " · Cash" : ""}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <a href={shop.contactPhone ? `tel:${shop.contactPhone}` : `/shops/${shop.slug}/contact`} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#F1E4D6] bg-white text-sm font-bold text-[#1C1917]" data-testid="shop-call">
                  <Icon name="phone" size={20} /> Call
                </a>
                {shop.whatsappNumber ? (
                  <a href={`https://wa.me/${shop.whatsappNumber.replace(/[^0-9]/g, "")}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#F1E4D6] bg-white text-sm font-bold text-[#166534]" data-testid="shop-whatsapp">
                    <Icon name="message-circle" size={20} /> WhatsApp
                  </a>
                ) : (
                  <a href={`/shops/${shop.slug}/contact`} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#F1E4D6] bg-white text-sm font-bold text-[#1C1917]">
                    <Icon name="message-circle" size={20} /> Message
                  </a>
                )}
                <a
                  href={shop.latitude && shop.longitude ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${shop.latitude},${shop.longitude}`)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([shop.name, shop.addressLine1, shop.city, shop.pincode].filter(Boolean).join(", "))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#C2410C] text-sm font-bold text-white"
                  data-testid="shop-directions"
                >
                  <Icon name="navigation" size={20} /> Directions
                </a>
              </div>
            </div>
          ) : null}
          {/* Products first: address, hours, owner and reviews open on request (they used to fill the first screen). */}
          <details className="mt-2" data-testid="shop-info">
            <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-semibold text-kesari-800">
              Shop info, opening hours and reviews
            </summary>
          {reviews.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm text-ink-600" data-testid="shop-reviews">
              {reviews.slice(0, 5).map((review) => (
                <li key={review.id}>
                  <span className="text-kesari-500">{"★".repeat(review.score)}</span>
                  {review.comment ? <> &ldquo;{review.comment}&rdquo;</> : null}
                  <span className="text-xs text-ink-500"> — verified customer</span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-1 text-sm text-ink-500">
            Owner / Proprietor: <span className="font-medium text-ink-700">{shop.ownerName}</span>
          </p>
          {shop.description ? (
            // The owner's line breaks are kept (TC-FLD-055); React still escapes the text.
            <p className="mt-1 whitespace-pre-line text-sm text-ink-600" data-testid="shop-description">{shop.description}</p>
          ) : null}

          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="font-medium text-ink-700">Address</dt>
              <dd className="text-ink-500">
                {shop.addressLine1}
                {shop.addressLine2 ? `, ${shop.addressLine2}` : ""}
                <br />
                {[shop.area, shop.city].filter(Boolean).join(", ")} —{" "}
                {shop.pincode}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-ink-700">Opening hours</dt>
              <dd className="text-ink-500">
                {shop.openingHours.length === 0 ? (
                  "Not specified"
                ) : (
                  <ul>
                    {[0, 1, 2, 3, 4, 5, 6]
                      .map((day) => shop.openingHours.filter((h) => h.day === day))
                      .filter((entries) => entries.length > 0)
                      .map((entries) => (
                        <li key={entries[0].day}>
                          {DAY_NAMES[entries[0].day]}:{" "}
                          {entries.every((h) => h.closed)
                            ? "Closed"
                            : entries
                                .filter((h) => !h.closed)
                                .sort((a, b) => a.open.localeCompare(b.open))
                                .map((h) => `${h.open}–${h.close}`)
                                .join(", ")}
                        </li>
                      ))}
                  </ul>
                )}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-ink-700">Delivery</dt>
              <dd className="text-ink-500">
                {shop.deliveryAvailable
                  ? `₹${(shop.deliveryFeePaise / 100).toFixed(0)} delivery fee${
                      shop.freeDeliveryAbovePaise
                        ? `, free above ₹${(shop.freeDeliveryAbovePaise / 100).toFixed(0)}`
                        : ""
                    }`
                  : "Pickup only"}
                {deliveryHours ? `; delivery hours ${deliveryHours}` : null}
                {shop.minOrderPaise > 0 ? `; minimum order ₹${(shop.minOrderPaise / 100).toFixed(0)}` : null}
              </dd>
            </div>
          </dl>
          </details>
        </div>
      </Card>

      {galleryPhotos.length > 0 ? (
        <section className="mb-6" data-testid="shop-gallery" aria-label={tr({ en: "Photos", hi: "फ़ोटो", mr: "फोटो" }, lang)}>
          <h2 className="mb-3 text-lg font-semibold">{tr({ en: "Photos", hi: "फ़ोटो", mr: "फोटो" }, lang)}</h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {galleryPhotos.map((p) => (
              <li key={p.id} className="overflow-hidden rounded-xl border border-gray-200 bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.caption ?? shop.name} className="aspect-square w-full object-cover" loading="lazy" />
                {p.caption ? <p className="px-2 py-1 text-xs text-gray-700">{p.caption}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/*
        Full seller/contact disclosure (Consumer Protection (E-Commerce)
        Rules 2020, Rule 5) lives on its own page so this one stays focused
        on browsing and ordering — still one click away before purchase.
      */}
      {liveOffers.length > 0 ? (
        <Card className="mb-6 border-leaf-200 bg-leaf-50 p-4" data-testid="shop-offers">
          <h2 className="mb-2 font-semibold text-ink-900">Offers</h2>
          <ul className="space-y-1 text-sm text-ink-700">
            {liveOffers.map((o) => (
              <li key={o.id}>
                <span className="font-medium">{o.title}</span> — {o.label} on {o.appliesTo}
                <span className="text-xs text-ink-500">
                  {" "}
                  · until {o.endsAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {plans.length > 0 ? (
        <section className="mb-8" data-testid="shop-plans-public" aria-labelledby="shop-plans-heading">
          <h2 id="shop-plans-heading" className="mb-3 text-lg font-semibold text-ink-900">
            Subscription plans
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((p) => (
              <PlanCard key={p.id} plan={p} />
            ))}
          </div>
        </section>
      ) : null}

      <div className="mb-6">
        <Link prefetch={false}
          href={`/shops/${shop.slug}/contact`}
          className="text-sm font-medium text-kesari-600 hover:underline"
        >
          Seller &amp; contact information →
        </Link>
      </div>

      {categories.length > 0 ? (
        <section className="mb-8" data-testid="shop-products">
          {grocery ? (
            <form action={`/shops/${shop.slug}`} method="get" role="search" className="mb-3 flex gap-2" data-testid="shop-grocery-search">
              <label className="sr-only" htmlFor="shop-q">
                {tr({ en: "Search this shop", hi: "इस दुकान में खोजें", mr: "या दुकानात शोधा" }, lang)}
              </label>
              <input
                id="shop-q"
                name="q"
                type="search"
                defaultValue={shopQuery ?? ""}
                enterKeyHint="search"
                placeholder={tr({ en: "Search this shop: atta, दाल, तांदूळ…", hi: "इस दुकान में खोजें: आटा, दाल…", mr: "या दुकानात शोधा: पीठ, डाळ…" }, lang)}
                className="min-h-11 w-full rounded-xl border border-cream-200 bg-white px-3 text-base"
              />
              <button type="submit" className="min-h-11 shrink-0 rounded-xl bg-kesari-600 px-4 text-sm font-semibold text-white">
                {tr({ en: "Search", hi: "खोजें", mr: "शोधा" }, lang)}
              </button>
            </form>
          ) : null}
          {shopQuery ? (
            <p className="mb-3 text-sm text-ink-700" data-testid="shop-search-count">
              {searchTotal} {tr({ en: "results for", hi: "परिणाम —", mr: "निकाल —" }, lang)} “{shopQuery}” ·{" "}
              <Link href={`/shops/${shop.slug}`} className="font-semibold text-kesari-800 underline">
                {tr({ en: "show all sections", hi: "सभी विभाग दिखाएँ", mr: "सर्व विभाग दाखवा" }, lang)}
              </Link>
            </p>
          ) : null}
          {/* One category at a time, six products a page: the shop page used to list every product. */}
          {shopQuery ? null : categories.length > 1 ? (
            <ListTabs
              label="Product categories"
              active={activeCategory}
              tabs={categories.map((c) => ({
                key: c.categoryName,
                label: tabLabel(c.categoryName),
                href: `/shops/${shop.slug}?cat=${encodeURIComponent(c.categoryName)}`,
                count: c.count,
              }))}
            />
          ) : (
            <PageHeader title={tabLabel(activeCategory)} />
          )}
          <ProductGrid lang={lang} products={products} signedIn={Boolean(user)} cartLines={cartLines} compareCounts={compareCounts} favourites={await favouritesOn()} />
          <Pager
            lang={lang}
            page={page}
            pageCount={pageCount}
            hrefFor={(n) =>
              shopQuery
                ? `/shops/${shop.slug}?q=${encodeURIComponent(shopQuery)}&page=${n}`
                : `/shops/${shop.slug}?cat=${encodeURIComponent(activeCategory)}&page=${n}`
            }
          />
        </section>
      ) : null}

      {categories.length === 0 ? (
        <EmptyState
          title="This shop has not listed any products yet."
          description="Check back soon."
        />
      ) : null}
    </>
  );
}
