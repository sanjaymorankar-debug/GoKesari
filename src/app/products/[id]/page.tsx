import { cache } from "react";
import Link from "next/link";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { notFound } from "next/navigation";

import { MrpDisputeForm } from "@/components/mrp-dispute-form";
import { ProductPhotos } from "@/components/product-photos";
import { ProductGrid } from "@/components/product-grid";
import { FavouriteHeart } from "@/components/favourites/favourite-heart";
import { getBoardLang } from "@/server/board-lang";
import { favouritesOn } from "@/server/services/favourites-flag";
import { Badge, Card, EmptyState, Money, PageHeader, Section } from "@/components/ui";
import { formatQuantity, lineTotalPaise } from "@/lib/money";
import { productMeta } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";
import { breadcrumbLd, productLd } from "@/lib/structured-data";
import { isGroceryShopType } from "@/lib/grocery/sections";
import { shopTypeLabel } from "@/lib/shop-types";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { loadShopTypeRegistry } from "@/server/services/shop-types";
import { getCurrentUser } from "@/server/authz/guards";
import { getCustomerLocation } from "@/server/location";
import { getCartLineQuantities } from "@/server/services/cart";
import { listStorefrontProducts } from "@/server/services/catalogue";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { db } from "@/server/db";
import { products, shopProducts } from "@/server/db/schema";
import { listReferencesForProduct } from "@/server/services/price-references";
import { PRICE_REFERENCES_DROPPED } from "@/lib/price-references-drop"; // batch-2026-10 WS-A
import { galleryFor } from "@/server/services/product-images";
import { localNamesLabel } from "@/lib/local-names";
import { effectiveDescriptions } from "@/lib/product-text";
import { listNearbyShops, serviceableShopIds } from "@/server/services/serviceability";
import { isLocalPriceComparisonEnabled } from "@/server/services/price-comparison";
import { listShopsForOwner } from "@/server/services/shops";
import { eq } from "drizzle-orm";
import { priceUnitLabel } from "@/lib/board/product-look";
import { L, tr } from "@/lib/board/i18n";

export const dynamic = "force-dynamic";

const PRODUCT_ID = /^[0-9a-f-]{36}$/i;

/** One read for the title and the page. */
const offersOf = cache((productId: string) => listStorefrontProducts({ productId, limit: 100 }));

/** docs/seo-2026-12: the product's own title, and one address for it whichever shop (?shop=) it was opened from. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const offers = PRODUCT_ID.test(id) ? await offersOf(id) : [];
  return offers.length > 0 ? productMeta(id, offers, localNamesLabel(offers[0]), (await galleryFor(id))[0]?.url ?? offers.find((o) => o.imageUrl)?.imageUrl) : { title: "Product" };
}

/** Module 6 (docs/hindi-marathi-2026-11): the product page's wording. Product and shop names stay as entered. */
const T = {
  soldBy: L("{category} · sold by {n} shop", "{category} · {n} दुकान बेचती है", "{category} · {n} दुकान विकते"),
  soldByMany: L("{category} · sold by {n} shops", "{category} · {n} दुकानें बेचती हैं", "{category} · {n} दुकाने विकतात"),
  about: L("About this product", "इस उत्पाद के बारे में", "या उत्पादनाबद्दल"),
  fromShop: L(" — from {shop}", " — {shop} से", " — {shop} कडून"),
  notVerified: L(" (not yet verified)", " (अभी सत्यापित नहीं)", " (अजून पडताळलेले नाही)"),
  compare: L("Compare prices", "दाम मिलाएँ", "दर तुलना करा"),
  // docs/price-comparison-off-2026-11: the same list, nearest-first, while comparison is off.
  shopsSelling: L("Shops selling this", "यह बेचने वाली दुकानें", "ही वस्तू विकणारी दुकाने"),
  kmAway: L("{km} km away · ", "{km} किमी दूर · ", "{km} किमी दूर · "),
  noDelivery: L("Does not deliver to your location", "आपकी लोकेशन पर डिलीवरी नहीं करती", "तुमच्या ठिकाणी डिलिव्हरी करत नाही"),
  delivers: L("Delivers to you", "आप तक डिलीवरी करती है", "तुमच्यापर्यंत डिलिव्हरी करते"),
  chooseLocation: L("Choose a location to check delivery", "डिलीवरी जाँचने के लिए लोकेशन चुनें", "डिलिव्हरी तपासण्यासाठी ठिकाण निवडा"),
  lowest: L("Lowest price", "सबसे कम दाम", "सर्वात कमी दर"),
  notOnline: L("Not available online", "ऑनलाइन उपलब्ध नहीं", "ऑनलाइन उपलब्ध नाही"),
  per: L("per", "प्रति", "प्रति"),
  inShopOnly: L("In-shop price only", "सिर्फ़ दुकान का दाम", "फक्त दुकानातील किंमत"),
  priceOnRequest: L("Price on request", "दाम पूछने पर", "किंमत विचारल्यावर"),
  buyFrom: L("Buy from", "यहाँ से खरीदें", "येथून खरेदी करा"),
  noShopTitle: L(
    "No shop can deliver this to you online right now",
    "अभी कोई दुकान यह आपको ऑनलाइन नहीं पहुँचा सकती",
    "सध्या कोणतेही दुकान हे तुम्हाला ऑनलाइन पोहोचवू शकत नाही",
  ),
  noShopText: L(
    "Try another location, or visit one of the shops above.",
    "दूसरी लोकेशन आज़माएँ, या ऊपर की किसी दुकान पर जाएँ।",
    "दुसरे ठिकाण वापरून पहा, किंवा वरील एखाद्या दुकानात जा.",
  ),
} as const;

/**
 * "All shops selling this product" + local price comparison (GS-021/022).
 *
 * Every offer is the same catalogue product (one canonical product id), so
 * pack size is identical across shops and prices compare like-for-like;
 * the per-unit price (per L, per kg…) is what shops set, and the pack price
 * is derived for display. External e-commerce prices are deliberately not
 * shown here (GS-023, Phase 2 — needs a lawful source, decision D7).
 */
export default async function ProductComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** Module 1: `shop` = a shop's slug — show that shop's own photos and description. */
  searchParams: Promise<{ shop?: string }>;
}) {
  const { id } = await params;
  if (!PRODUCT_ID.test(id)) notFound();
  const { shop: shopSlug } = await searchParams;

  const [user] = await Promise.all([getCurrentUser(), loadShopTypeRegistry()]);
  const location = await getCustomerLocation(user?.id);
  const [offers, distances, cartLines, favourites, lang] = await Promise.all([
    offersOf(id),
    location ? serviceableShopIds(location) : Promise.resolve(undefined),
    user ? getCartLineQuantities(user.id) : null,
    // docs/search-brand-barcode-favourites-2026-11: the heart (flag brand_barcode_favourites_enabled).
    favouritesOn(),
    getBoardLang(),
  ]);
  if (offers.length === 0) notFound();
  // docs/ux-audit-2026-11 (A4): shops near the customer that only offer pickup can still be ordered from.
  const ux = await uxAuditFlags();
  const pickupNear = ux.checkoutPayments && location ? await listNearbyShops(location).catch(() => []) : [];
  const pickupDistance = new Map(pickupNear.filter((s) => !s.deliversHere).map((s) => [s.id, s.distanceKm]));
  if (distances) for (const [id2, km] of pickupDistance) if (!distances.has(id2)) distances.set(id2, km);

  const product = offers[0];
  const localNames = localNamesLabel(product);
  const packMilli = product.unitSizeMilli;

  // Three different numbers, kept apart: the printed MRP, each shop's price (compared below),
  // and external reference prices (shown only where the settings allow).
  const [master] = await db
    .select({
      kind: products.kind,
      mrpPaise: products.mrpPaise,
      verification: products.mrpVerificationStatus,
      description: products.description,
      gtin: products.gtin,
    })
    .from(products)
    .where(eq(products.id, id));
  const viewer = !user
    ? "CUSTOMER"
    : can(user.role, PERMISSIONS.PRICE_REFERENCE_MANAGE)
      ? "STAFF"
      : can(user.role, PERMISSIONS.SHOP_PRODUCT_MANAGE_OWN)
        ? "SHOP"
        : "CUSTOMER";
  // batch-2026-10 WS-A: F1.4.3 dropped — the "Reference prices" section is never rendered.
  const references = PRICE_REFERENCES_DROPPED ? [] : await listReferencesForProduct(id, viewer);
  // Module 1: opened from a shop, the shop's own photos and description win;
  // whatever it has not set falls back to the master product's.
  const fromShop = shopSlug ? offers.find((o) => o.shopSlug === shopSlug) : undefined;
  const gallery = await galleryFor(id, fromShop?.shopProductId ?? null);
  const [listingText] = fromShop
    ? await db
        .select({ shortDescription: shopProducts.shortDescription, longDescription: shopProducts.longDescription })
        .from(shopProducts)
        .where(eq(shopProducts.id, fromShop.shopProductId))
    : [];
  const about = effectiveDescriptions(listingText ?? { shortDescription: null, longDescription: null }, master?.description ?? null);
  const ownShop =
    user && can(user.role, PERMISSIONS.PRODUCT_MRP_DISPUTE) ? (await listShopsForOwner(user.id))[0] : undefined;
  const mapped = offers.map((offer) => {
      const outOfStock = offer.trackInventory && offer.onlineStock <= 0;
      const buyable =
        offer.onlineSaleEnabled && offer.onlinePricePaise != null && offer.isAvailable && !outOfStock;
      return {
        offer,
        buyable,
        deliversHere: distances ? distances.has(offer.shopId) : null,
        distanceKm: distances?.get(offer.shopId) ?? null,
      };
    });
  type Row = (typeof mapped)[number];
  // docs/price-comparison-off-2026-11 (owner decision 24-Nov-2026): with flag
  // local_price_comparison_enabled off, shops are listed nearest-first with no price
  // ranking and no "Lowest price" tag.
  const priceComparison = await isLocalPriceComparisonEnabled();
  const rows = mapped.sort((a, b) => {
      // Buyable and delivering to the customer first, then (comparison on) cheapest, then nearest.
      const rank = (r: Row) => (r.buyable ? 0 : 2) + (r.deliversHere === false ? 1 : 0);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      if (priceComparison) {
        const price = (r: Row) => r.offer.onlinePricePaise ?? Number.POSITIVE_INFINITY;
        if (price(a) !== price(b)) return price(a) - price(b);
      }
      const near = (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY);
      return near !== 0 ? near : a.offer.shopName.localeCompare(b.offer.shopName);
    });
  const lowest = priceComparison ? (rows.find((r) => r.buyable && r.deliversHere !== false)?.offer.onlinePricePaise ?? null) : null;
  const purchasable = rows
    .filter((r) => r.buyable && r.deliversHere !== false)
    .map((r) => r.offer);

  // docs/seo-2026-12: the same photos and prices as below, for search engines.
  const categoryPath = isGroceryShopType(product.department) && (await isFeatureEnabled("grocery_sections_enabled")) ? "/grocery" : `/category/${product.department}`;
  const photoUrls = gallery.length > 0 ? gallery.map((image) => image.url) : [fromShop?.imageUrl ?? product.imageUrl];
  const structured = [
    productLd({ id, name: product.productName, description: about.longDescription, categoryName: product.categoryName, gtin: master?.gtin, images: photoUrls, offers }),
    breadcrumbLd([
      { name: categoryPath === "/grocery" ? "Grocery & Supermarket" : shopTypeLabel(product.department), path: categoryPath },
      { name: product.productName, path: `/products/${id.toLowerCase()}` },
    ]),
  ];

  return (
    <>
      <JsonLd nodes={structured} />
      <PageHeader
        title={product.productName}
        description={
          <>
            {localNames ? (
              <span className="mb-1 block text-base text-ink-700" lang="mr" data-testid="product-local-names">
                {localNames}
              </span>
            ) : null}
            {tr(offers.length === 1 ? T.soldBy : T.soldByMany, lang)
              .replace("{category}", product.categoryName)
              .replace("{n}", String(offers.length))}
          </>
        }
        action={favourites ? <FavouriteHeart productId={id} productName={product.productName} signedIn={Boolean(user)} lang={lang} size="md" /> : undefined}
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-[28rem_minmax(0,1fr)] lg:gap-8">
      <ProductPhotos
        lang={lang}
        photos={
          gallery.length > 0
            ? gallery.map((image) => ({ id: image.id, url: image.url, alt: image.altText ?? product.productName }))
            : [{ id: "only", url: fromShop?.imageUrl ?? product.imageUrl, alt: product.productName }]
        }
      />
      <div className="min-w-0">
      {about.longDescription ? (
        <Card className="mb-4 p-4" data-testid="product-description">
          <h2 className="text-sm font-semibold text-ink-900">
            {tr(T.about, lang)}
            {fromShop && about.longSource === "SHOP" ? tr(T.fromShop, lang).replace("{shop}", fromShop.shopName) : ""}
          </h2>
          <p className="mt-2 whitespace-pre-line text-sm text-ink-700">{about.longDescription}</p>
        </Card>
      ) : null}

      {master?.kind === "PACKAGED" && master.mrpPaise != null ? (
        <p className="mb-4 text-sm text-ink-600" data-testid="product-mrp">
          MRP <Money paise={master.mrpPaise} />
          {master.verification === "VERIFIED" ? null : <span className="text-ink-500">{tr(T.notVerified, lang)}</span>}
          {ownShop ? (
            <span className="ml-3">
              <MrpDisputeForm productId={id} shopId={ownShop.id} />
            </span>
          ) : null}
        </p>
      ) : null}
      </div>
      </div>

      <Section title={tr(priceComparison ? T.compare : T.shopsSelling, lang)}>
        <Card className="divide-y divide-cream-200" data-testid="price-comparison" data-mode={priceComparison ? "price" : "nearest"}>
          {rows.map(({ offer, buyable, deliversHere, distanceKm }) => (
            <div key={offer.shopProductId} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <Link
                  href={`/shops/${offer.shopSlug}`}
                  className="text-sm font-semibold text-ink-900 hover:text-kesari-700"
                >
                  {offer.shopName}
                </Link>
                <p className="text-xs text-ink-500">
                  {distanceKm != null ? tr(T.kmAway, lang).replace("{km}", String(distanceKm)) : null}
                  {deliversHere === false
                    ? tr(T.noDelivery, lang)
                    : deliversHere
                      ? tr(T.delivers, lang)
                      : tr(T.chooseLocation, lang)}
                </p>
              </div>
              <div className="flex items-center gap-3 text-right">
                {buyable && lowest != null && offer.onlinePricePaise === lowest ? (
                  <Badge tone="success">{tr(T.lowest, lang)}</Badge>
                ) : null}
                {!buyable ? <Badge tone="warning">{tr(T.notOnline, lang)}</Badge> : null}
                {offer.onlinePricePaise != null ? (
                  <div>
                    <p className="text-sm font-semibold text-ink-900">
                      <Money paise={offer.onlinePricePaise} />
                      <span className="text-sm font-normal text-ink-600"> {priceUnitLabel(offer.unit)}</span>
                    </p>
                    {packMilli !== 1000 ? (
                      <p className="text-xs text-ink-500">
                        <Money paise={lineTotalPaise(offer.onlinePricePaise, packMilli)} /> {tr(T.per, lang)}{" "}
                        {formatQuantity(packMilli, offer.unit)}
                      </p>
                    ) : null}
                  </div>
                ) : offer.offlinePricePaise != null ? (
                  <p className="text-xs text-ink-500">{tr(T.inShopOnly, lang)}</p>
                ) : (
                  <p className="text-sm font-medium text-ink-700">{tr(T.priceOnRequest, lang)}</p>
                )}
              </div>
            </div>
          ))}
        </Card>
      </Section>

      {!PRICE_REFERENCES_DROPPED && references.length > 0 ? (
        <Section title="Reference prices">
          <Card className="divide-y divide-cream-200" data-testid="reference-prices">
            <p className="p-4 text-xs text-ink-500">
              Seen outside Gokesari. These are not the MRP and not any shop&apos;s selling price.
            </p>
            {references.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
                <span className="text-ink-700">
                  {r.sourceName}
                  {r.marketLocation ? ` · ${r.marketLocation}` : ""}
                  <span className="text-xs text-ink-500">
                    {" "}
                    · {new Date(r.referencedAt).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}
                    {r.verificationStatus !== "VERIFIED" ? ` · ${r.verificationStatus.toLowerCase()}` : ""}
                  </span>
                </span>
                <span className="font-semibold text-ink-900">
                  <Money paise={r.pricePaise} />
                  {r.unitBasis ? <span className="text-xs font-normal text-ink-500"> {r.unitBasis}</span> : null}
                </span>
              </div>
            ))}
          </Card>
        </Section>
      ) : null}

      {purchasable.length > 0 ? (
        <Section title={tr(T.buyFrom, lang)}>
          <ProductGrid lang={lang} products={purchasable} signedIn={Boolean(user)} cartLines={cartLines} distances={distances} compare={false} />
        </Section>
      ) : (
        <EmptyState
          title={tr(T.noShopTitle, lang)}
          description={tr(T.noShopText, lang)}
        />
      )}
    </>
  );
}
