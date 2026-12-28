/**
 * Structured data (schema.org JSON-LD) for search engines (docs/seo-2026-12).
 *
 * Only what the page itself shows a visitor goes in: Google ignores, or
 * penalises, markup that says more than the page. Rendered by <JsonLd>.
 */
import { LEGAL_ENTITY } from "@/lib/legal-docs";
import { normalisePacks } from "@/lib/pack-options";
import { categoryGroupOf } from "@/lib/shop-types";
import { siteOrigin } from "@/lib/seo";
import { sizedImageUrl } from "@/lib/image-size";

export type JsonLdNode = { "@type": string } & Record<string, unknown>;

/** A photo's full address, or null for none and for data: pictures. */
function imageUrl(src: string | null | undefined): string | null {
  const url = sizedImageUrl(src, "large");
  if (!url) return null;
  if (url.startsWith("/")) return `${siteOrigin()}${url}`;
  return /^https?:\/\//i.test(url) ? url : null;
}

const rupees = (paise: number) => (paise / 100).toFixed(2);

export function organizationLd(): JsonLdNode {
  const origin = siteOrigin();
  return {
    "@type": "Organization",
    "@id": `${origin}/#organization`,
    name: "GoKesari",
    legalName: LEGAL_ENTITY.legalName,
    url: origin,
    logo: `${origin}/pwa/icon-512.png`,
    email: LEGAL_ENTITY.supportEmail,
    contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: LEGAL_ENTITY.supportEmail, areaServed: "IN", availableLanguage: ["en", "hi", "mr"] },
  };
}

/** Gives search results the name "GoKesari" for the site. No SearchAction: Google retired the search box in 2024. */
export function websiteLd(): JsonLdNode {
  const origin = siteOrigin();
  return { "@type": "WebSite", "@id": `${origin}/#website`, name: "GoKesari", url: `${origin}/`, publisher: { "@id": `${origin}/#organization` } };
}

/** Home first, then each step; the last one is the page itself. */
export function breadcrumbLd(steps: readonly { name: string; path: string }[]): JsonLdNode {
  const origin = siteOrigin();
  return {
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "/" }, ...steps].map((step, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: step.name,
      item: `${origin}${step.path}`,
    })),
  };
}

export interface OfferForLd {
  shopName: string;
  shopSlug: string;
  onlinePricePaise: number | null;
  onlineSaleEnabled: boolean;
  isAvailable: boolean;
  trackInventory: boolean;
  onlineStock: number;
  packOptions?: unknown;
}

/** Each shop's own price (each pack's, for a listing sold in packs). No "lowest price": shops are not ranked. */
function offersLd(productPath: string, offers: readonly OfferForLd[]): JsonLdNode[] {
  const origin = siteOrigin();
  return offers.flatMap((o) => {
    const packs = normalisePacks(o.packOptions);
    const stocked = o.isAvailable && (!o.trackInventory || o.onlineStock > 0);
    const lines = packs
      ? packs.map((p) => ({ name: p.label as string | undefined, paise: p.pricePaise, inStock: o.isAvailable && p.inStock }))
      : [{ name: undefined, paise: o.onlinePricePaise, inStock: stocked }];
    return lines
      .filter((line) => line.paise != null && line.paise > 0)
      .map((line) => ({
        "@type": "Offer",
        ...(line.name ? { name: line.name } : {}),
        url: `${origin}${productPath}?shop=${encodeURIComponent(o.shopSlug)}`,
        price: rupees(line.paise!),
        priceCurrency: "INR",
        itemCondition: "https://schema.org/NewCondition",
        availability: `https://schema.org/${!line.inStock ? "OutOfStock" : o.onlineSaleEnabled ? "InStock" : "InStoreOnly"}`,
        seller: { "@type": "Organization", name: o.shopName, url: `${origin}/shops/${o.shopSlug}` },
      }));
  });
}

/** Null when no shop shows a price: Google rejects a product without an offer. */
export function productLd(product: {
  id: string;
  name: string;
  description?: string | null;
  categoryName: string;
  gtin?: string | null;
  images: readonly (string | null | undefined)[];
  offers: readonly OfferForLd[];
}): JsonLdNode | null {
  const path = `/products/${product.id.toLowerCase()}`;
  const offers = offersLd(path, product.offers);
  if (offers.length === 0) return null;
  const images = [...new Set(product.images.map(imageUrl).filter((u): u is string => u !== null))];
  const gtin = product.gtin && /^(\d{8}|\d{12,14})$/.test(product.gtin) ? product.gtin : null;
  return {
    "@type": "Product",
    "@id": `${siteOrigin()}${path}#product`,
    name: product.name,
    url: `${siteOrigin()}${path}`,
    category: product.categoryName,
    ...(images.length ? { image: images } : {}),
    ...(product.description?.trim() ? { description: product.description.trim().slice(0, 5000) } : {}),
    ...(gtin ? { gtin } : {}),
    offers,
  };
}

/** The closest schema.org kind of shop; anything not listed is a Store, or a LocalBusiness for services and consultants. */
const SHOP_KIND: Record<string, string> = {
  GROCERY_KIRANA: "GroceryStore",
  SUPERMARKET: "GroceryStore",
  CONVENIENCE_STORE: "ConvenienceStore",
  FRUIT_VEGETABLE: "GroceryStore",
  DAIRY: "GroceryStore",
  BAKERY: "Bakery",
  PHARMACY: "Pharmacy",
  OPTICAL_STORE: "Optician",
  CLOTHING_STORE: "ClothingStore",
  FOOTWEAR_STORE: "ShoeStore",
  JEWELLERY_STORE: "JewelryStore",
  MOBILE_PHONE_STORE: "MobilePhoneStore",
  ELECTRONICS_STORE: "ElectronicsStore",
  COMPUTER_STORE: "ComputerStore",
  FURNITURE_STORE: "FurnitureStore",
  HARDWARE_STORE: "HardwareStore",
  STATIONERY_STORE: "OfficeEquipmentStore",
  BOOKSTORE: "BookStore",
  TOY_STORE: "ToyStore",
  SPORTS_STORE: "SportingGoodsStore",
  PET_STORE: "PetStore",
  AUTO_SPARE_PARTS: "AutoPartsStore",
  FLOWER_SHOP: "Florist",
  RESTAURANT: "Restaurant",
  FAST_FOOD: "FastFoodRestaurant",
  CAFE: "CafeOrCoffeeShop",
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function shopLd(
  shop: {
    slug: string;
    name: string;
    shopType: string;
    description?: string | null;
    addressLine1: string;
    addressLine2?: string | null;
    area?: string | null;
    city: string;
    state?: string | null;
    pincode: string;
    latitude?: string | null;
    longitude?: string | null;
    logoUrl?: string | null;
    openingHours: readonly { day: number; open: string; close: string; closed?: boolean }[];
    ratingAvgX100: number;
    ratingCount: number;
  },
  extra: { phone: string | null; photos: readonly string[] },
): JsonLdNode {
  const url = `${siteOrigin()}/shops/${shop.slug}`;
  const images = [...new Set([shop.logoUrl, ...extra.photos].map(imageUrl).filter((u): u is string => u !== null))].slice(0, 6);
  const hours = shop.openingHours.filter((h) => !h.closed && DAYS[h.day]);
  const [lat, lng] = [Number(shop.latitude), Number(shop.longitude)];
  return {
    "@type": SHOP_KIND[shop.shopType] ?? (categoryGroupOf(shop.shopType) === "SHOPPING" ? "Store" : "LocalBusiness"),
    "@id": `${url}#shop`,
    name: shop.name,
    url,
    ...(shop.description?.trim() ? { description: shop.description.trim().slice(0, 1000) } : {}),
    ...(images.length ? { image: images } : {}),
    ...(extra.phone ? { telephone: extra.phone } : {}),
    address: {
      "@type": "PostalAddress",
      streetAddress: [shop.addressLine1, shop.addressLine2, shop.area].filter(Boolean).join(", "),
      addressLocality: shop.city,
      ...(shop.state ? { addressRegion: shop.state } : {}),
      postalCode: shop.pincode,
      addressCountry: "IN",
    },
    ...(shop.latitude && shop.longitude && Number.isFinite(lat) && Number.isFinite(lng) ? { geo: { "@type": "GeoCoordinates", latitude: lat, longitude: lng } } : {}),
    // A close before the open ("18:00"–"02:00") means past midnight, for Google as for us.
    ...(hours.length ? { openingHoursSpecification: hours.map((h) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: DAYS[h.day], opens: h.open, closes: h.close })) } : {}),
    // Ratings come from customers who ordered (order_ratings), and the page shows the same figure.
    ...(shop.ratingCount > 0
      ? { aggregateRating: { "@type": "AggregateRating", ratingValue: (shop.ratingAvgX100 / 100).toFixed(1), ratingCount: shop.ratingCount, bestRating: 5, worstRating: 1 } }
      : {}),
  };
}

/** A list of shops the page shows, in its order. */
export function shopListLd(name: string, shops: readonly { name: string; slug: string }[]): JsonLdNode {
  return {
    "@type": "ItemList",
    name,
    numberOfItems: shops.length,
    itemListElement: shops.map((s, i) => ({ "@type": "ListItem", position: i + 1, name: s.name, url: `${siteOrigin()}/shops/${s.slug}` })),
  };
}

/** The script's text. "<" is escaped so a shop or product name can never close the script tag. */
export function jsonLdText(nodes: readonly JsonLdNode[]): string {
  return JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");
}
