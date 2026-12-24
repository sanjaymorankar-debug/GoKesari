import { ProductCard } from "@/components/product-card";
import { PriceOnConfirmationCard } from "@/components/puja/price-on-confirmation-card";
import type { CartLineQuantity } from "@/server/services/cart";
import type { listStorefrontProducts } from "@/server/services/catalogue";
import type { Lang } from "@/lib/board/i18n";
import type { ProductView } from "@/lib/shop-browse";
import { localNamesLabel } from "@/lib/local-names";
import { cartLineKey } from "@/lib/pack-options";

/** Product cards grid shared by home, search, category, shop and product pages. */
export function ProductGrid({
  products,
  signedIn,
  cartLines,
  distances,
  compare = true,
  compareCounts,
  lang = "en",
  favourites = false,
  view = "grid",
  inShop = false,
}: {
  /** docs/shop-one-page-2026-12: icons (two a row on phones) or one product a line. */
  view?: ProductView;
  /** The products all belong to the shop whose page this is: the cards leave out what the page already says. */
  inShop?: boolean;
  /** Module 6: the tiles' language. */
  lang?: Lang;
  /** F8: a product may carry a live shop offer's price and title. */
  products: (Awaited<ReturnType<typeof listStorefrontProducts>>[number] & {
    offerPricePaise?: number | null;
    offerTitle?: string | null;
    /** /puja: no price yet — the card asks the shop for one. */
    priceOnConfirmation?: boolean;
  })[];
  signedIn: boolean;
  /**
   * shopProductId -> the viewer's cart line (getCartLineQuantities), so a card
   * for something already in the cart opens on its in-cart controls; null when
   * signed out.
   */
  cartLines: ReadonlyMap<string, CartLineQuantity> | null;
  /** shopId -> km, from serviceability.ts, when a customer location is set. */
  distances?: ReadonlyMap<string, number | null>;
  /** Show the "Compare prices" link (off on the comparison page itself). */
  compare?: boolean;
  /** docs/homepage-uiux-2026-10 (F4): productId → nearby shops selling it; "Compare N prices" from 2. */
  compareCounts?: ReadonlyMap<string, number>;
  /**
   * docs/search-brand-barcode-favourites-2026-11: a heart on each card. Pass the flag
   * brand_barcode_favourites_enabled (read by the page); off or absent, the cards are as before.
   */
  favourites?: boolean;
}) {
  return (
    // Phones: two products a row (it was one, so a category ran to 13 screens).
    <div className={view === "list" ? "grid gap-2 lg:grid-cols-2 lg:gap-3" : "grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4"} data-view={view}>
      {products.map((p) => p.priceOnConfirmation ? (
        <PriceOnConfirmationCard key={p.shopProductId} product={p} signedIn={signedIn} lang={lang} view={view} />
      ) : (
        <ProductCard
          key={p.shopProductId}
          signedIn={signedIn}
          layout={view}
          inShop={inShop}
          lang={lang}
          cartLine={cartLines?.get(p.shopProductId) ?? null}
          packCartLines={p.packOptions ? packLinesOf(cartLines, p.shopProductId, p.packOptions) : undefined}
          product={{
            shopProductId: p.shopProductId,
            productName: p.productName,
            categoryName: p.categoryName,
            department: p.department,
            unit: p.unit,
            imageUrl: p.imageUrl,
            onlinePricePaise: p.onlinePricePaise,
            offlinePricePaise: p.offlinePricePaise,
            onlineSaleEnabled: p.onlineSaleEnabled,
            offlineSaleEnabled: p.offlineSaleEnabled,
            isAvailable: p.isAvailable,
            trackInventory: p.trackInventory,
            // The card needs only "is there any" and the stepper's limit (99), not the shop's count (TC-SPI-027).
            onlineStock: p.trackInventory ? Math.min(p.onlineStock, 99) : p.onlineStock,
            subscribable: p.subscribable,
            kind: p.kind,
            unitSizeMilli: p.unitSizeMilli,
            shopName: p.shopName,
            shopOwnerName: p.shopOwnerName,
            shopSlug: p.shopSlug,
            productId: compare ? p.productId : undefined,
            compareCount: compare ? (compareCounts?.get(p.productId) ?? 0) : 0,
            distanceKm: distances?.get(p.shopId) ?? null,
            offerPricePaise: p.offerPricePaise ?? null,
            offerTitle: p.offerTitle ?? null,
            shortDescription: p.shortDescription ?? null,
            detailsHref: `/products/${p.productId}?shop=${encodeURIComponent(p.shopSlug)}`,
            mrpPaise: p.mrpPaise ?? null,
            packOptions: p.packOptions ?? null,
            photoCount: p.photoCount ?? 0,
            localNames: localNamesLabel(p),
            ...(favourites ? { favouriteProductId: p.productId } : {}),
          }}
        />
      ))}
    </div>
  );
}

/** docs/food-pack-sizes-2026-12: a pack listing's cart lines by pack (the map is keyed by cartLineKey). */
function packLinesOf(
  cartLines: ReadonlyMap<string, CartLineQuantity> | null | undefined,
  shopProductId: string,
  packs: { key: string }[],
): Record<string, CartLineQuantity> {
  const out: Record<string, CartLineQuantity> = {};
  for (const pack of packs) {
    const line = cartLines?.get(cartLineKey(shopProductId, pack.key));
    if (line) out[pack.key] = line;
  }
  return out;
}
