/**
 * What /sitemap.xml lists (docs/seo-2026-12): the public pages, and every shop,
 * product, category and grocery section that has something on sale right now —
 * on the same terms the storefront lists them, so no address in it is a 404,
 * a redirect or a page marked noindex.
 */
import type { MetadataRoute } from "next";

import { isGroceryShopType } from "@/lib/grocery/sections";
import { PLACES, placePath } from "@/lib/places";
import { siteOrigin } from "@/lib/seo";
import { consultEnabled } from "@/server/consult/access";
import { listGrocerySections } from "@/server/grocery/storefront";
import { healthEnabled } from "@/server/health/access";
import { listStorefrontPages } from "@/server/services/catalogue";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { listPlaceShops } from "@/server/services/places";
import { listShopTypes } from "@/server/services/shop-types";

/** The sitemap standard allows 50,000 addresses a file. */
const MAX_URLS = 50_000;

const PUBLIC_PATHS = [
  "/",
  "/shops",
  "/categories",
  "/puja",
  "/sell",
  "/franchise",
  "/delivery-partner/apply",
  "/app",
  "/about",
  "/contact",
  "/grievance",
  "/legal/terms",
  "/legal/privacy-policy",
  "/legal/refund-policy",
  "/legal/shipping-policy",
  "/legal/seller-terms",
  "/legal/subscription-terms",
  "/legal/wallet-terms",
  "/legal/voucher-terms",
  "/legal/cookie-policy",
  "/legal/grievance-redressal",
];

export async function buildSitemap(): Promise<MetadataRoute.Sitemap> {
  const [pages, types, grocery, consult, health] = await Promise.all([
    listStorefrontPages(MAX_URLS),
    listShopTypes(),
    isFeatureEnabled("grocery_sections_enabled"),
    consultEnabled(),
    healthEnabled(),
  ]);
  const paths = [...PUBLIC_PATHS];
  // Area pages, while the area has a listed shop (else the page is noindex).
  for (const place of PLACES) if ((await listPlaceShops(place)).core.length > 0) paths.push(placePath(place));
  if (consult) paths.push("/consult");
  if (consult && health) paths.push("/health/doctors");
  if (grocery) {
    paths.push("/grocery");
    const sections = await listGrocerySections({ shopIds: null });
    paths.push(...sections.filter((s) => s.count > 0).map((s) => `/grocery?section=${s.slug}`));
  }
  const onSale = new Set(pages.departments);
  paths.push(
    ...types
      // With grocery sections on, the grocery categories redirect to /grocery.
      .filter((t) => (onSale.has(t.key) || t.key === "EVENT_MANAGEMENT") && !(grocery && isGroceryShopType(t.key)))
      .map((t) => `/category/${t.key}`),
  );

  const origin = siteOrigin();
  return [
    ...paths.map((path) => ({ url: `${origin}${path === "/" ? "" : path}` })),
    ...pages.shops.map((s) => ({ url: `${origin}/shops/${encodeURIComponent(s.slug)}`, lastModified: s.updatedAt })),
    ...pages.products.map((p) => ({ url: `${origin}/products/${p.id}`, lastModified: p.updatedAt })),
  ].slice(0, MAX_URLS);
}
