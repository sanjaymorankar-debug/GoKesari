import { uxAuditFlags } from "@/server/ux-audit/flags";
import { Icon } from "@/components/board/icons";
import { deliveryHoursLabel, deliveryHoursSummary, formatShopTime, isDeliveryOpenNow, nextDeliveryAt, nextOpeningAt, shopHoursLabel } from "@/lib/shop-hours";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import Link from "next/link";

import { PlanCard } from "@/components/plan-cards";
import { ShopBookingCard } from "@/components/consult/shop-booking-card";
import { serviceBookingOn, shopBookingSummary } from "@/server/consult/shop-booking";
import { ShopBrowser } from "@/components/shop-browse/shop-browser";
import { favouritesOn } from "@/server/services/favourites-flag";
import { RatingBadge } from "@/components/rating-badge";
import { Alert, Badge, Card, ClassificationBadge, EmptyState } from "@/components/ui";
import { tr } from "@/lib/board/i18n";
import { listShopReviews } from "@/server/services/ratings";
import { listPublicPlansForShop } from "@/server/services/subscription-plans";
import { BROWSE_CHUNK, parseBrowseFilters, parseProductView, PRODUCT_VIEW_COOKIE } from "@/lib/shop-browse";
import { categoryGroupOf, shopTypeLabel } from "@/lib/shop-types";
import { grocerySectionForCategory, isGroceryShopType, sectionName } from "@/lib/grocery/sections";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { getCartLineQuantities } from "@/server/services/cart";
import { listStorefrontCategories } from "@/server/services/catalogue";
import { describeFeeRates } from "@/lib/delivery-fee-calc";
import { shopFeeRates } from "@/server/services/delivery-groups";
import { browseShop } from "@/server/services/shop-browse";
import { listLiveOffersForShop } from "@/server/services/shop-offers";
import { listGalleryPhotos } from "@/server/services/shop-gallery";
import { getPublicShopBySlug, getSuspendedShopNameBySlug, isShopOpenNow, shopCustomerContact } from "@/server/services/shops";
import { withWalletGate } from "@/server/services/serviceability";
import { loadShopTypeRegistry } from "@/server/services/shop-types";
import { productListPath } from "@/lib/product-list-pages";
import { placeForShop, placePath } from "@/lib/places";
import { shopMeta } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbLd, shopLd } from "@/lib/structured-data";

export const dynamic = "force-dynamic";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const shop = await getPublicShopBySlug(slug);
  if (!shop) return { title: "Shop", robots: { index: false, follow: true } };
  await loadShopTypeRegistry();
  // docs/seo-2026-12: a shop that sells goods but lists none yet stays out of search results.
  const { showOutOfStock } = await uxAuditFlags();
  const listed = categoryGroupOf(shop.shopType) !== "SHOPPING" || (await listStorefrontCategories(shop.id, { includeOutOfStock: showOutOfStock })).length > 0;
  return shopMeta(shop, shopTypeLabel(shop.shopType), { index: listed });
}

/** Public shop profile (§16). Only APPROVED shops resolve — others 404. */
export default async function ShopPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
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

  // docs/delivery-groups-2026-12: the fee by order value while the rule is on; null = the shop's own fee.
  const feeRates = await shopFeeRates(shop.id);
  const ux = await uxAuditFlags();
  const [user, categories, galleryPhotos] = await Promise.all([
    getCurrentUser(),
    listStorefrontCategories(shop.id, { includeOutOfStock: ux.showOutOfStock }),
    listGalleryPhotos(shop.id),
  ]);
  // docs/shop-one-page-2026-12: every product on one page — the first screenfuls here, the rest as the
  // customer scrolls — searched, filtered and sorted over the whole shop (a later category is never cut off, TC-CAT-050).
  // docs/grocery-supermarket-2026-12 (flag grocery_sections_enabled): a grocery / supermarket shop shows
  // its sections with emoji and names in the chosen language, and its search knows their Hindi / Marathi words.
  const grocery = isGroceryShopType(shop.shopType) && (await isFeatureEnabled("grocery_sections_enabled"));
  // docs/shop-order-choice-2026-12 (flag shop_order_choice_enabled): shops that sell goods get a one-line header so
  // the products start on the first screen; services and consultants keep the full card.
  const compact = categoryGroupOf(shop.shopType) === "SHOPPING" && (await isFeatureEnabled("shop_order_choice_enabled"));
  // docs/service-booking-2026-12 (flag service_booking_enabled): service and consultant shops are booked by
  // appointment — "Book an appointment" sits right under the shop's card.
  const booking = (await serviceBookingOn(shop.shopType)) ? await shopBookingSummary(shop.id, shop.status === "APPROVED") : null;
  const parsed = parseBrowseFilters(query);
  // An old link to a category the shop no longer has shows the whole shop, not an empty page.
  const filters = parsed.cat && !categories.some((c) => c.categoryName === parsed.cat) ? { ...parsed, cat: null } : parsed;
  const [browse, reviews, liveOffers, cartLines, plans, favourites, cookieStore] = await Promise.all([
    browseShop(shop.id, filters, { userId: user?.id, grocery }),
    listShopReviews(shop.id, 5),
    listLiveOffersForShop(shop.id),
    user ? getCartLineQuantities(user.id) : null,
    // docs/subscription-plans-2026-11: the shop's subscription plans.
    listPublicPlansForShop(shop.id).catch(() => []),
    favouritesOn(),
    cookies(),
  ]);

  // Rule shopContact decides which mobile customers may see (the same one everywhere on this page).
  const contact = await shopCustomerContact(shop);
  const open = isShopOpenNow(shop);
  // Owner 08-Dec-2026: delivery time, separate from shop time (null = delivers whenever open).
  const deliveryHours = shop.deliveryAvailable ? deliveryHoursSummary(shop) : null;
  const deliveringNow = isDeliveryOpenNow(shop);
  // Products are grouped by category, per §16 — generic across all 44 shop
  // types rather than assuming dairy/bakery.
  const tabLabel = (name: string) => {
    const section = grocery ? grocerySectionForCategory({ name }) : null;
    return section ? `${section.emoji} ${sectionName(section, lang)}` : name;
  };

  const infoBody = (
    <>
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

          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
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
            <div data-testid="shop-info-contact">
              <dt className="font-medium text-ink-700">{tr({ en: "Contact", hi: "संपर्क", mr: "संपर्क" }, lang)}</dt>
              <dd className="break-words text-ink-500">
                {contact.phone ? (
                  <>
                    <a href={`tel:+91${contact.phone}`} className="text-kesari-700 hover:underline">{contact.phone}</a>
                    <br />
                  </>
                ) : null}
                {shop.email ? (
                  <>
                    <a href={`mailto:${shop.email}`} className="text-kesari-700 hover:underline">{shop.email}</a>
                    <br />
                  </>
                ) : null}
                <Link prefetch={false} href={`/shops/${shop.slug}/contact`} className="text-kesari-700 underline">
                  {tr({ en: "Seller information", hi: "विक्रेता की जानकारी", mr: "विक्रेत्याची माहिती" }, lang)}
                </Link>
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
                  ? feeRates ? describeFeeRates(feeRates) : `₹${(shop.deliveryFeePaise / 100).toFixed(0)} delivery fee${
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
    </>
  );
  const directionsUrl = shop.latitude && shop.longitude ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${shop.latitude},${shop.longitude}`)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([shop.name, shop.addressLine1, shop.city, shop.pincode].filter(Boolean).join(", "))}`;
  const deliveryFeeText = shop.deliveryAvailable
    ? feeRates ? `Delivery ${describeFeeRates(feeRates)}` : `Delivery ₹${(shop.deliveryFeePaise / 100).toFixed(0)}${
        shop.freeDeliveryAbovePaise ? `, free above ₹${(shop.freeDeliveryAbovePaise / 100).toFixed(0)}` : ""
      }`
    : "Pickup only";
  const nextDelivery = shop.deliveryAvailable && !deliveringNow ? nextDeliveryAt(shop) : null;
  const nextOpen = open ? null : nextOpeningAt(shop);
  const minOrder = shop.minOrderPaise > 0 ? `Min. order ₹${(shop.minOrderPaise / 100).toFixed(0)}` : null;
  const L3 = (en: string, hi: string, mr: string) => tr({ en, hi, mr }, lang);
  // docs/seo-2026-12: the page of the area this shop is in or near.
  const place = placeForShop(shop);

  const compactHeader = (
    <Card className="mb-3 p-3 sm:mb-4 sm:p-4" data-testid="shop-header-compact">
      <div className="flex items-center gap-3">
        {shop.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shop.logoUrl} alt="" className="h-12 w-12 shrink-0 rounded-xl border border-cream-200 object-cover" />
        ) : (
          <div aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-kesari-50 text-base font-semibold text-kesari-800">
            {shop.name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold text-ink-900 sm:text-xl">{shop.name}</h1>
          <p className="text-sm text-ink-600" data-testid="shop-status-line">
            {ux.hoursNotSet && shop.openingHours.length === 0 ? (
              <span>{L3("Hours not set", "समय तय नहीं", "वेळ ठरलेली नाही")}</span>
            ) : open ? (
              <span className="font-medium text-leaf-700">{L3("Open", "खुला", "उघडे")}</span>
            ) : (
              <span className="font-medium text-red-700">{L3("Closed", "बंद", "बंद")}</span>
            )}
            {" · "}
            {shop.deliveryAvailable
              ? deliveringNow
                ? L3("Delivery within 1 hour", "1 घंटे में डिलीवरी", "1 तासात डिलिव्हरी")
                : nextDelivery
                  ? `${L3("Delivery from", "डिलीवरी", "डिलिव्हरी")} ${formatShopTime(nextDelivery)}`
                  : L3("Pickup now", "अभी पिकअप", "आता पिकअप")
              : L3("Pickup only", "केवल पिकअप", "फक्त पिकअप")}
            {/* Shown before the cart refuses a smaller order (TC-DISC-013). */}
            {minOrder ? ` · ${minOrder}` : null}
            {shop.ratingCount > 0 ? (
              <span className="ml-1 inline-block align-middle">
                <RatingBadge avgX100={shop.ratingAvgX100} count={shop.ratingCount} />
              </span>
            ) : null}
          </p>
        </div>
        <a
          href={contact.phone ? `tel:${contact.phone}` : `/shops/${shop.slug}/contact`}
          aria-label={L3("Call the shop", "दुकान को कॉल करें", "दुकानाला कॉल करा")}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cream-200 bg-white text-ink-800"
          data-testid="shop-call"
        >
          <Icon name="phone" size={20} />
        </a>
      </div>
      {paused ? (
        <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" data-testid="shop-paused-banner">
          This shop is not taking orders online right now. You can still look through its products.
        </p>
      ) : !open && !(ux.hoursNotSet && shop.openingHours.length === 0) ? (
        <p role="status" className="mt-2 rounded-lg bg-kesari-50 px-3 py-2 text-sm text-kesari-900" data-testid="shop-closed-banner">
          {L3("Closed now", "अभी बंद है", "आता बंद आहे")}
          {nextOpen ? ` — ${L3("opens", "खुलेगा", "उघडेल")} ${formatShopTime(nextOpen)}` : ""}.{" "}
          {L3("You can still order and choose a time.", "आप अभी ऑर्डर करके समय चुन सकते हैं।", "तुम्ही आता ऑर्डर करून वेळ निवडू शकता.")}
        </p>
      ) : null}
      {/* Everything else opens on request: the first screen is for products. */}
      <details className="mt-1" data-testid="shop-info">
        <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-sm font-semibold text-kesari-800">
          <Icon name="chevron-down" size={16} /> {L3("Shop info, hours, contact and reviews", "दुकान की जानकारी, समय, संपर्क और रिव्यू", "दुकानाची माहिती, वेळ, संपर्क आणि रिव्ह्यू")}
        </summary>
        <div className="mt-2 grid grid-cols-2 gap-2" data-testid="shop-actions">
          {contact.whatsapp ? (
            <a href={`https://wa.me/91${contact.whatsapp}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-cream-200 bg-white text-sm font-semibold text-leaf-800" data-testid="shop-whatsapp">
              <Icon name="message-circle" size={20} /> WhatsApp
            </a>
          ) : (
            <a href={`/shops/${shop.slug}/contact`} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-cream-200 bg-white text-sm font-semibold text-ink-800">
              <Icon name="message-circle" size={20} /> {L3("Message", "मैसेज", "मेसेज")}
            </a>
          )}
          <a href={directionsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-cream-200 bg-white text-sm font-semibold text-ink-800" data-testid="shop-directions">
            <Icon name="navigation" size={20} /> {L3("Directions", "रास्ता", "दिशा")}
          </a>
        </div>
        <p className="mt-3 text-sm text-ink-600" data-testid="shop-delivery-line">
          {deliveryFeeText}
          {deliveryHours ? ` · Delivery hours ${deliveryHours}` : null}
          {` · Pay by UPI, card${shop.codEnabled && shop.deliveryAvailable ? " or cash" : ""}`}
        </p>
        {infoBody}
      </details>
    </Card>
  );

  return (
    <>
      <JsonLd
        nodes={[
          shopLd(shop, { phone: contact.phone, photos: galleryPhotos.map((p) => p.url) }),
          breadcrumbLd([{ name: "Shops", path: "/shops" }, { name: shop.name, path: `/shops/${shop.slug}` }]),
        ]}
      />
      {compact ? compactHeader : (
      <Card className="mb-3 overflow-hidden sm:mb-6">
        <div className="h-3 bg-gradient-to-br sm:h-20 from-kesari-100 via-cream-100 to-leaf-100" />
        <div className="p-4 sm:p-6">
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
              ? feeRates ? `Delivery ${describeFeeRates(feeRates)}` : `Delivery ₹${(shop.deliveryFeePaise / 100).toFixed(0)}${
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
                <a href={contact.phone ? `tel:${contact.phone}` : `/shops/${shop.slug}/contact`} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#F1E4D6] bg-white text-sm font-bold text-[#1C1917]" data-testid="shop-call">
                  <Icon name="phone" size={20} /> Call
                </a>
                {contact.whatsapp ? (
                  <a href={`https://wa.me/91${contact.whatsapp}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#F1E4D6] bg-white text-sm font-bold text-[#166534]" data-testid="shop-whatsapp">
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
          {infoBody}
          </details>
        </div>
      </Card>
      )}

      {booking ? <ShopBookingCard summary={booking} slug={shop.slug} phone={contact.phone} whatsapp={contact.whatsapp} lang={lang} /> : null}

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

      <div className="mb-2 sm:mb-4">
        <Link prefetch={false}
          href={`/shops/${shop.slug}/contact`}
          className="text-sm font-medium text-kesari-600 hover:underline"
        >
          Seller &amp; contact information →
        </Link>
      </div>

      {categories.length > 0 ? (
        <ShopBrowser
          lang={lang}
          path={`/shops/${shop.slug}`}
          api={`/api/shops/${shop.id}/browse`}
          inShop
          filters={filters}
          first={browse.items}
          firstSize={BROWSE_CHUNK}
          total={browse.total}
          shopTotal={categories.reduce((n, c) => n + c.count, 0)}
          facets={browse.facets}
          categoryLabels={Object.fromEntries(categories.map((c) => [c.categoryName, tabLabel(c.categoryName)]))}
          signedIn={Boolean(user)}
          cartLines={cartLines}
          favourites={favourites}
          initialView={parseProductView(cookieStore.get(PRODUCT_VIEW_COOKIE)?.value)}
        />
      ) : null}

      {/* docs/seo-2026-12: search engines do not scroll; this leads them to every product. */}
      {categories.reduce((n, c) => n + c.count, 0) > BROWSE_CHUNK ? (
        <p className="mb-8 text-center">
          <Link prefetch={false} href={productListPath(shop.slug)} className="inline-flex min-h-11 items-center text-sm font-medium text-kesari-700 hover:underline" data-testid="shop-all-products-link">
            {L3("All products as a simple list", "सभी उत्पाद एक सरल सूची में", "सर्व उत्पादने साध्या यादीत")} →
          </Link>
        </p>
      ) : null}

      {place ? (
        <p className="mb-8 text-center">
          <Link prefetch={false} href={placePath(place)} className="inline-flex min-h-11 items-center text-sm font-medium text-kesari-700 hover:underline" data-testid="shop-place-link">
            {L3(`More shops in and near ${place.name.en}, ${place.city.en}`, `${place.name.hi}, ${place.city.hi} और आसपास की दुकानें`, `${place.name.mr}, ${place.city.mr} आणि जवळची दुकाने`)} →
          </Link>
        </p>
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
