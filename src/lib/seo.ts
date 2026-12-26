/**
 * Search-engine titles, descriptions and canonical addresses (docs/seo-2026-12).
 *
 * Every public page names itself through `pageMeta`: its own title and
 * description, and one canonical address without filters or tracking, so
 * /products/<id>?shop=… and /products/<id> count as one page.
 */
import type { Metadata } from "next";

import { getEnv, isProductionSite } from "@/lib/env";
import { sizedImageUrl } from "@/lib/image-size";
import { formatPaiseCompact } from "@/lib/money";

const PRODUCTION_ORIGIN = "https://gokesari.com";

/** The site's own origin. gokesari.com is always written without www, whatever AUTH_URL says. */
export function siteOrigin(): string {
  try {
    if (isProductionSite()) return `https://${getEnv().KYC_PRODUCTION_HOST.toLowerCase()}`;
    const url = getEnv().AUTH_URL;
    return url ? new URL(url).origin : PRODUCTION_ORIGIN;
  } catch {
    return PRODUCTION_ORIGIN;
  }
}

/** Google cuts a description at about 155–160 characters; ours end on a whole word. */
export const MAX_DESCRIPTION = 160;

export function clip(text: string, max = MAX_DESCRIPTION): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.–-]+$/, "")}…`;
}

/** The picture shown when a page without a photo of its own is shared. */
const SHARE_IMAGE = { url: "/brand/share.png", width: 1200, height: 630, alt: "GoKesari — local shops, groceries & daily needs near you" };

/**
 * What WhatsApp, Facebook and others show for a shared link: the page's own
 * photo when it has one, else the GoKesari picture. Exported for the root
 * layout, so pages without their own metadata share well too.
 */
export function shareMeta(page: { path?: string; title: string; description: string; image?: string | null }): Pick<Metadata, "openGraph" | "twitter"> {
  // An embedded (data:) picture cannot be fetched by the app that shows the preview.
  const own = page.image && /^(\/|https?:\/\/)/i.test(page.image) ? sizedImageUrl(page.image, "large") : null;
  const images = [own ? { url: own, alt: page.title } : SHARE_IMAGE];
  return {
    openGraph: { type: "website", siteName: "GoKesari", locale: "en_IN", title: page.title, description: page.description, images, ...(page.path ? { url: page.path } : {}) },
    // A product photo or logo is square: the small card shows it whole.
    twitter: { card: own ? "summary" : "summary_large_image", title: page.title, description: page.description, images },
  };
}

/** `path` is the canonical address (no filters); the root layout's metadataBase makes it absolute. */
export function pageMeta(page: {
  path: string;
  title: string;
  description: string;
  /** The title as it is, without " · GoKesari" after it. */
  absoluteTitle?: boolean;
  /** false = keep it out of search results (an empty category); its links are still followed. */
  index?: boolean;
  /** The page's own photo, for the preview when it is shared. */
  image?: string | null;
}): Metadata {
  const description = clip(page.description);
  return {
    title: page.absoluteTitle ? { absolute: page.title } : page.title,
    description,
    ...shareMeta({ ...page, description }),
    // A page kept out of search has no canonical: the two would contradict each other.
    ...(page.index === false ? { robots: { index: false, follow: true } } : { alternates: { canonical: page.path } }),
  };
}

/** "Kharadi, Pune" — the area is left out when it is missing or only repeats the city. */
export function placeName(shop: { area?: string | null; city: string }): string {
  const area = shop.area?.trim();
  const city = shop.city.trim();
  if (!area || area.toLowerCase() === city.toLowerCase()) return city;
  return area.toLowerCase().includes(city.toLowerCase()) ? area : `${area}, ${city}`;
}

export function shopMeta(
  shop: { slug: string; name: string; area?: string | null; city: string; deliveryAvailable: boolean; logoUrl?: string | null },
  typeLabel: string,
  options: { index: boolean; image?: string | null },
): Metadata {
  const place = placeName(shop);
  return pageMeta({
    path: `/shops/${shop.slug}`,
    title: `${shop.name} – ${typeLabel}, ${place}`,
    description: `${shop.name}, ${typeLabel} in ${place}. See products, prices and opening hours, and order on GoKesari for ${shop.deliveryAvailable ? "home delivery or pickup" : "pickup"}.`,
    index: options.index,
    image: options.image ?? shop.logoUrl,
  });
}

export interface ProductMetaOffer {
  productName: string;
  categoryName: string;
  unit: string;
  shopId: string;
  shopName: string;
  onlinePricePaise: number | null;
  onlineSaleEnabled: boolean;
  packOptions?: unknown;
}

/**
 * The price is named only when every shop asks the same: no shop is ranked or
 * called cheapest while price comparison is off (owner, 24-Nov-2026).
 */
function commonPrice(offers: readonly ProductMetaOffer[]): string | null {
  const [first] = offers;
  if (!first || first.onlinePricePaise == null) return null;
  if (offers.some((o) => !o.onlineSaleEnabled || o.packOptions || o.onlinePricePaise !== first.onlinePricePaise)) return null;
  const unit = first.unit.trim().toLowerCase();
  const per = unit === "kg" ? "/kg" : ["l", "litre", "liter"].includes(unit) ? "/L" : unit === "dozen" ? "/dozen" : "";
  return `${formatPaiseCompact(first.onlinePricePaise)}${per}`;
}

export function productMeta(id: string, offers: readonly ProductMetaOffer[], localNames: string | null, image?: string | null): Metadata {
  const product = offers[0];
  const price = commonPrice(offers);
  const shops = new Set(offers.map((o) => o.shopId)).size;
  const from = shops === 1 ? product.shopName : `${shops} local shops`;
  const online = offers.some((o) => o.onlineSaleEnabled);
  return pageMeta({
    path: `/products/${id.toLowerCase()}`,
    title: price ? `${product.productName} – ${price}` : product.productName,
    description: `${product.productName}${localNames ? ` ${localNames}` : ""}${price ? `, ${price},` : ""} from ${from} on GoKesari. ${online ? "Order online for delivery or pickup." : "Available at the shop."} ${product.categoryName}.`,
    image,
  });
}

export function categoryMeta(type: { key: string; label: string; standardGoods: readonly string[] }, options: { index: boolean }): Metadata {
  const goods = type.standardGoods.slice(0, 5).join(", ");
  return pageMeta({
    path: `/category/${type.key}`,
    title: `${type.label} near you`,
    description: `${type.label} on GoKesari${goods ? `: ${goods} and more` : ""}. Find local shops near you, see prices and order for delivery or pickup.`,
    index: options.index,
  });
}
