"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";

import { Icon } from "@/components/board/icons";
import { FavouriteHeart } from "@/components/favourites/favourite-heart";
import { useGuestCart, useGuestCartEnabled } from "@/components/guest-cart/guest-cart-context";
import { AddToListButton } from "@/components/purchase-lists/add-to-list-button";
import { isDailyNeedDepartment } from "@/lib/shop-types";
import { SafeImage } from "@/components/safe-image";
import { categoryEmoji, priceUnitLabel } from "@/lib/board/product-look";
import { formatQuantity, lineTotalPaise } from "@/lib/money";
import { addToGuestCart, guestCartRefusal, setGuestCartQuantity } from "@/lib/guest-cart";
import { discountPercent } from "@/lib/price-rules";
import type { ProductView } from "@/lib/shop-browse";
import { packBuyable, type PackOption } from "@/lib/pack-options";
import { defaultLooseQuantity, formatStock, looseChoices, looseLabel, quantityToMilli, stepCartQuantity, type ProductKind } from "@/lib/stock-quantity";
import { AvailabilityBadge, Button, Card, Money } from "@/components/ui";
import { NotifyMeButton } from "@/components/ux-audit/notify-me-button";
import type { CartLineQuantity, CartSummary } from "@/server/services/cart";
import { errorText } from "@/lib/board/error-text";
import { L, tr, type Lang } from "@/lib/board/i18n";

/** Module 6 (docs/hindi-marathi-2026-11): the product tile's wording. Names, units and prices stay as they are. */
/** Stock at or below this shows "Only N left" to customers. */
const ONLY_LEFT_AT = 5;

const T = {
  addFailed: L("Could not add to cart.", "कार्ट में नहीं जुड़ सका।", "कार्टमध्ये जोडता आले नाही."),
  updateFailed: L("Could not update your cart.", "आपका कार्ट अपडेट नहीं हो सका।", "तुमचे कार्ट अपडेट करता आले नाही."),
  kmAway: L("{km} km away", "{km} किमी दूर", "{km} किमी दूर"),
  online: L(" online", " ऑनलाइन", " ऑनलाइन"),
  off: L("{n}% off", "{n}% छूट", "{n}% सूट"),
  onlyLeft: L("Only {n} left", "केवल {n} बचे हैं", "फक्त {n} शिल्लक"),
  inShop: L("in shop", "दुकान में", "दुकानात"),
  priceOnRequest: L("Price on request", "दाम पूछने पर", "किंमत विचारल्यावर"),
  priceSoon: L("Price coming soon", "दाम जल्द आएगा", "किंमत लवकरच"),
  packOutOfStock: L("Out of stock", "स्टॉक में नहीं", "स्टॉक संपला"),
  packSize: L("Pack size", "पैक साइज़", "पॅक साइज"),
  chooseOption: L("Choose one", "एक चुनें", "एक निवडा"),
  chooseWeight: L("Choose a weight", "वज़न चुनें", "वजन निवडा"),
  compareN: L("Compare {n} prices", "{n} दाम मिलाएँ", "{n} दर तुलना करा"),
  compareOthers: L("Compare prices at other shops →", "दूसरी दुकानों के दाम मिलाएँ →", "इतर दुकानांचे दर तुलना करा →"),
  added: L("Added ✓", "जुड़ गया ✓", "जोडले ✓"),
  decreaseInCart: L("Decrease quantity of {name} in cart", "कार्ट में {name} की मात्रा कम करें", "कार्टमधील {name} चे प्रमाण कमी करा"),
  increaseInCart: L("Increase quantity of {name} in cart", "कार्ट में {name} की मात्रा बढ़ाएँ", "कार्टमधील {name} चे प्रमाण वाढवा"),
  removeFromCart: L("Remove {name} from cart", "{name} को कार्ट से हटाएँ", "{name} कार्टमधून काढा"),
  remove: L("Remove", "हटाएँ", "काढा"),
  decreaseToAdd: L("Decrease quantity of {name} to add", "जोड़ने के लिए {name} की मात्रा कम करें", "जोडण्यासाठी {name} चे प्रमाण कमी करा"),
  increaseToAdd: L("Increase quantity of {name} to add", "जोड़ने के लिए {name} की मात्रा बढ़ाएँ", "जोडण्यासाठी {name} चे प्रमाण वाढवा"),
  addToCart: L("Add to cart", "कार्ट में जोड़ें", "कार्टमध्ये जोडा"),
  askShop: L("Ask shop", "दुकान से पूछें", "दुकानाला विचारा"),
  inShopOnly: L("In-shop only", "सिर्फ़ दुकान में", "फक्त दुकानात"),
  unavailable: L("Unavailable", "उपलब्ध नहीं", "उपलब्ध नाही"),
  photos: L("photos", "फ़ोटो", "फोटो"),
  subscribe: L("Subscribe", "सब्सक्राइब करें", "सदस्यता घ्या"),
} as const;

export interface ProductCardData {
  shopProductId: string;
  productName: string;
  /** "(साखर / चीनी)": the Marathi and Hindi names, shown under the name in every language. */
  localNames?: string | null;
  categoryName: string;
  /** The category's shop type: grocery / daily-need products get "Add to monthly wishlist". */
  department?: string | null;
  unit: string;
  imageUrl: string | null;
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  onlineSaleEnabled: boolean;
  offlineSaleEnabled: boolean;
  isAvailable: boolean;
  trackInventory: boolean;
  onlineStock: number;
  subscribable: boolean;
  /** D-95: a loose good steps in parts of a unit (250 g of a 1 kg listing); packaged goods in whole units. */
  kind?: ProductKind;
  /** Size of one sellable unit in milli of `unit` (1 kg → 1000). */
  unitSizeMilli?: number;
  shopName?: string;
  /** Shown bold on the first line of the card, the shop name under it. */
  shopOwnerName?: string;
  shopSlug?: string;
  /** Catalogue product id — enables the "Compare prices" link (GS-021/022). */
  productId?: string;
  /** docs/homepage-uiux-2026-10 (F4): nearby shops selling it — from 2, the link reads "Compare N prices". */
  compareCount?: number;
  /** Distance to the shop when a customer location is set (GS-020). */
  distanceKm?: number | null;
  /** F8: a live shop offer's online price and title, when one applies. */
  offerPricePaise?: number | null;
  offerTitle?: string | null;
  /** Module 1: the shop's short description (or the master's). */
  shortDescription?: string | null;
  /** Module 1: this shop's product page (its photos and long description). */
  detailsHref?: string;
  /** The master MRP: struck through, with "x% off", when the price is below it (TC-CAT-008). */
  mrpPaise?: number | null;
  /**
   * docs/search-brand-barcode-favourites-2026-11: the catalogue product the heart saves. Set only while
   * the flag brand_barcode_favourites_enabled is on — without it the card has no heart.
   */
  favouriteProductId?: string;
  /** docs/food-pack-sizes-2026-12: the packs to pick from; null / absent = an ordinary product. */
  packOptions?: PackOption[] | null;
  /** Photos on the product's page; from 2, the card's photo says so. */
  photoCount?: number;
}

/**
 * Product tile.
 *
 * Shows both prices when they differ (§13) and never offers "Add to cart" for
 * something that is not online-purchasable (§12) — though the server re-checks
 * regardless, since UI state is only a hint.
 */
export function ProductCard({
  product,
  signedIn,
  cartLine = null,
  packCartLines,
  lang = "en",
  layout = "grid",
  inShop = false,
}: {
  product: ProductCardData;
  signedIn: boolean;
  /** docs/shop-one-page-2026-12: "list" puts the photo, name, price and button on one line. */
  layout?: ProductView;
  /**
   * On the shop's own page: no shop name, category or "compare at other shops" on every card, and
   * a badge only when the product cannot be bought — so twice as many products fit on a phone.
   */
  inShop?: boolean;
  /** Module 6: the tile's language (product and shop names stay as entered). */
  lang?: Lang;
  /** This product's line in the viewer's cart when the page was rendered. */
  cartLine?: CartLineQuantity | null;
  /** docs/food-pack-sizes-2026-12: a pack listing's cart lines, by pack key. */
  packCartLines?: Record<string, CartLineQuantity>;
}) {
  if (product.packOptions && product.packOptions.length > 0) {
    return <PackProductCard product={product} packs={product.packOptions} signedIn={signedIn} lang={lang} packCartLines={packCartLines} layout={layout} inShop={inShop} />;
  }
  return <BaseProductCard product={product} signedIn={signedIn} cartLine={cartLine} lang={lang} layout={layout} inShop={inShop} />;
}

/**
 * docs/food-pack-sizes-2026-12: a product sold in packs (250 g / 500 g / 1 kg). The customer picks
 * a pack; the card then shows and sells that pack — its price ("Price coming soon" while the shop
 * has not set one) and its In stock state — through the ordinary card.
 */
function PackProductCard({
  product,
  packs,
  signedIn,
  lang,
  packCartLines,
  layout,
  inShop,
}: {
  layout: ProductView;
  inShop: boolean;
  product: ProductCardData;
  packs: PackOption[];
  signedIn: boolean;
  lang: Lang;
  packCartLines?: Record<string, CartLineQuantity>;
}) {
  const [selected, setSelected] = useState(() => (packs.find(packBuyable) ?? packs[0]).key);
  const pack = packs.find((p) => p.key === selected) ?? packs[0];
  const effective: ProductCardData = {
    ...product,
    onlinePricePaise: pack.pricePaise,
    offlinePricePaise: pack.pricePaise,
    onlineSaleEnabled: pack.pricePaise != null,
    offlineSaleEnabled: pack.pricePaise != null,
    isAvailable: pack.inStock,
    trackInventory: false,
    // The shop's offers are applied by the cart and checkout; the MRP is the pack's own, never the listing's.
    offerPricePaise: null,
    offerTitle: null,
    mrpPaise: pack.mrpPaise ?? null,
    subscribable: false,
    packOptions: null,
    // The pack's own photo when the shop chose one (owner, 24-Dec-2026), else the listing's.
    imageUrl: pack.imageUrl ?? product.imageUrl,
  };
  const picker = (
    <div className="mb-2" role="radiogroup" aria-label={tr(packs[0]?.unit === "opt" ? T.chooseOption : T.packSize, lang)} data-testid="pack-picker">
      <div className="flex flex-wrap gap-1">
        {packs.map((p) => {
          const on = p.key === pack.key;
          return (
            <button
              key={p.key}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid="pack-option"
              data-pack={p.key}
              onClick={() => setSelected(p.key)}
              className={`min-h-9 rounded-full border px-2.5 text-xs font-semibold ${
                on ? "border-kesari-600 bg-kesari-50 text-kesari-800" : "border-cream-200 bg-white text-ink-700 hover:border-kesari-300"
              } ${p.inStock ? "" : "line-through opacity-60"}`}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
  return (
    <BaseProductCard
      key={pack.key}
      product={effective}
      signedIn={signedIn}
      lang={lang}
      layout={layout}
      inShop={inShop}
      cartLine={packCartLines?.[pack.key] ?? null}
      pack={{ key: pack.key, picker, priceSoon: pack.pricePaise == null, outOfStock: !pack.inStock }}
    />
  );
}

/** Tapping the photo opens the product, where it can be swiped and zoomed; the name is the link read aloud. */
function PhotoLink({ href, children }: { href?: string; children: ReactNode }) {
  return href ? (
    <Link prefetch={false} href={href} tabIndex={-1} aria-hidden className="block" data-testid="card-photo-link">
      {children}
    </Link>
  ) : (
    children
  );
}

function BaseProductCard({
  product,
  signedIn,
  cartLine = null,
  lang = "en",
  layout = "grid",
  inShop = false,
  pack,
}: {
  layout?: ProductView;
  inShop?: boolean;
  product: ProductCardData;
  signedIn: boolean;
  lang?: Lang;
  cartLine?: CartLineQuantity | null;
  /** Set for one pack of a pack listing: its key, the picker to show, and its state. */
  pack?: { key: string; picker: ReactNode; priceSoon: boolean; outOfStock: boolean };
}) {
  const packKey = pack?.key ?? "";
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The cart API takes at most 99 of a line.
  const maxQuantity = Math.min(99, product.trackInventory ? product.onlineStock : 99);
  // D-95: − / + move a loose good by weight (50 g, then 250 g); packaged goods, and packs, by one.
  const cartProduct = { kind: pack ? ("PACKAGED" as const) : (product.kind ?? ("PACKAGED" as const)), unit: product.unit, unitSizeMilli: product.unitSizeMilli ?? 1000 };
  const loose = cartProduct.kind === "LOOSE";
  const weights = looseChoices(cartProduct, product.onlinePricePaise).filter((q) => q <= maxQuantity);
  const usual = defaultLooseQuantity(cartProduct, product.onlinePricePaise);
  /** What Add adds before the customer changes it: one item, or a loose good's usual weight. */
  const firstQuantity = usual <= maxQuantity ? usual : (weights.at(-1) ?? usual);
  /** How many to add, chosen before the item is in the cart. */
  const [quantity, setQuantity] = useState(firstQuantity);
  /** This product's cart line, as the server last reported it. */
  const [line, setLine] = useState<CartLineQuantity | null>(cartLine);
  // router.refresh() re-renders the page with the cart as the server now has
  // it; adopt that line in place of the one this card last saw.
  const [renderedCartLine, setRenderedCartLine] = useState(cartLine);
  if (!sameCartLine(cartLine, renderedCartLine)) {
    setRenderedCartLine(cartLine);
    setLine(cartLine);
  }
  const [justAdded, setJustAdded] = useState(false);
  // docs/guest-cart-2026-11: a signed-out shopper's cart is kept in the browser (flag guest_cart_enabled).
  const guestCartOn = useGuestCartEnabled();
  const guestCart = !signedIn && guestCartOn;
  const guestCartState = useGuestCart(guestCart);
  const guestLine = guestCart
    ? guestCartState.lines.find((l) => l.shopProductId === product.shopProductId && (l.packKey ?? "") === packKey)
    : undefined;
  const shownLine: CartLineQuantity | null = guestCart
    ? guestLine
      ? { cartItemId: guestLine.shopProductId, quantity: guestLine.quantity }
      : null
    : line;

  const outOfStock = product.trackInventory && product.onlineStock <= 0;
  // Owner 30-Nov-2026 (Q2): customers see how many are left once stock is low (packaged goods; loose goods are weights).
  const onlyLeft =
    product.trackInventory && product.kind !== "LOOSE" && product.onlineStock > 0 && product.onlineStock <= ONLY_LEFT_AT ? Math.floor(product.onlineStock) : null;
  const canBuyOnline =
    product.onlineSaleEnabled &&
    product.onlinePricePaise != null &&
    product.isAvailable &&
    !outOfStock;

  // TC-CAT-008: the MRP struck through and the saving, against the price the customer pays now.
  const shownPricePaise = product.offerPricePaise ?? product.onlinePricePaise;
  const percentOff = discountPercent(product.mrpPaise, shownPricePaise);
  const showMrp = percentOff != null;
  // Testers' list 24-Dec-2026 (#3): the MRP on every product that has one, not only on a discount.
  const plainMrp = !showMrp && product.mrpPaise != null && product.mrpPaise > 0 ? product.mrpPaise : null;

  /** A quantity as the customer reads it: "2" packs, or "250 g" / "1.5 kg" of a loose good. */
  const shown = (q: number) =>
    loose ? (looseLabel(q, cartProduct) ?? formatQuantity(quantityToMilli(q, cartProduct.unitSizeMilli), product.unit)) : formatStock(q);
  const more = (q: number) => stepCartQuantity(q, 1, cartProduct);
  const less = (q: number) => stepCartQuantity(q, -1, cartProduct);
  /** The weight on the card now (in the cart, or about to be added), and what it costs. */
  const chosen = shownLine?.quantity ?? quantity;
  const chosenMilli = quantityToMilli(chosen, cartProduct.unitSizeMilli);
  const disabled = busy || pending;

  /**
   * Sends one cart request and keeps this product's line from the cart the
   * server returns, so the count shown is always the cart's real quantity.
   */
  async function updateCart(url: string, init: RequestInit, failure: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, {
        ...init,
        headers: { "Content-Type": "application/json" },
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(errorText(payload?.error?.message ?? failure, lang, payload?.error?.code));
        return false;
      }
      const found = (payload as CartSummary | null)?.groups
        .flatMap((group) => group.lines)
        .find((l) => l.shopProductId === product.shopProductId && (l.packKey ?? "") === packKey);
      setLine(found ? { cartItemId: found.cartItemId, quantity: found.quantity } : null);
      startTransition(() => router.refresh());
      return true;
    } catch {
      setError(errorText(failure, lang));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addToCart() {
    if (guestCart) {
      setError(null);
      const change = addToGuestCart(product.shopProductId, quantity, packKey);
      if (!change.ok) {
        setError(guestCartRefusal(change.reason));
        return;
      }
      setQuantity(firstQuantity);
      setJustAdded(true);
      setTimeout(() => setJustAdded(false), 1500);
      return;
    }
    if (!signedIn) {
      router.push("/signin");
      return;
    }
    const added = await updateCart(
      "/api/cart",
      { method: "POST", body: JSON.stringify({ shopProductId: product.shopProductId, quantity, ...(packKey ? { packKey } : {}) }) },
      lang === "en" ? "Could not add to cart." : tr(T.addFailed, lang),
    );
    if (added) {
      setQuantity(firstQuantity);
      setJustAdded(true);
      setTimeout(() => setJustAdded(false), 1500);
    }
  }

  /** Sets the line's quantity; 0 removes it (PATCH /api/cart/items/:id). */
  function setCartQuantity(next: number) {
    if (guestCart) {
      setGuestCartQuantity(product.shopProductId, next, packKey);
      return;
    }
    if (!line) return;
    void updateCart(
      `/api/cart/items/${line.cartItemId}`,
      { method: "PATCH", body: JSON.stringify({ quantity: next }) },
      lang === "en" ? "Could not update your cart." : tr(T.updateFailed, lang),
    );
  }

  const list = layout === "list";
  const photoClass = list
    ? "h-20 w-20 rounded-lg bg-white object-contain p-1 text-4xl ring-1 ring-cream-100 sm:h-24 sm:w-24"
    : "mb-2 h-24 w-full rounded-lg bg-white object-contain p-1 ring-1 ring-cream-100 sm:mb-3 sm:h-32";
  // In a shop the badge is news only when the product cannot be added to the cart.
  const showBadge = !(pack?.priceSoon && !pack.outOfStock) && !(inShop && canBuyOnline);

  return (
    <Card
      className={`flex h-full p-2.5 ${list ? "gap-3 sm:p-3" : "flex-col sm:p-4"} ${outOfStock && product.onlineSaleEnabled ? "opacity-60 grayscale-[40%]" : ""}`}
      data-testid="product-card"
      data-out-of-stock={outOfStock ? "" : undefined}
      data-product-name={product.productName}
      data-layout={layout}
    >
      {product.shopName && !inShop && !list ? (
        <SellerHeading shopSlug={product.shopSlug}>
          {product.shopOwnerName ? (
            <p className="line-clamp-2 break-words text-sm font-bold leading-tight text-ink-900" data-testid="card-owner">
              {product.shopOwnerName}
            </p>
          ) : null}
          <p
            className={`${product.shopOwnerName ? "mt-0.5 text-xs font-medium text-ink-600" : "text-sm font-bold text-ink-900"} line-clamp-2 break-words ${product.shopSlug ? "group-hover:text-kesari-700 group-hover:underline" : ""}`}
            data-testid="card-shop"
          >
            {product.shopName}
          </p>
        </SellerHeading>
      ) : null}
      <div className={list ? "relative shrink-0 self-start" : "relative"}>
        <PhotoLink href={product.detailsHref}>
          <SafeImage
            src={product.imageUrl}
            size="medium"
            alt={product.productName}
            fallbackEmoji={categoryEmoji(product.categoryName, product.productName)}
            className={photoClass}
          />
        </PhotoLink>
        {(product.photoCount ?? 0) > 1 ? (
          <span
            className={`pointer-events-none absolute right-1 flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5 text-xs font-semibold text-white ${list ? "bottom-1" : "bottom-3 sm:bottom-4"}`}
            data-testid="card-photo-count"
          >
            <Icon name="images" size={16} />
            {product.photoCount}
            <span className="sr-only"> {tr(T.photos, lang)}</span>
          </span>
        ) : null}
        {inShop && !list ? (
          <div className="absolute left-1 top-1">
            <AddToListButton shopProductId={product.shopProductId} productName={product.productName} signedIn={signedIn} monthly={isDailyNeedDepartment(product.department)} iconOnly />
          </div>
        ) : null}
        {product.favouriteProductId && !list ? (
          <FavouriteHeart productId={product.favouriteProductId} productName={product.productName} signedIn={signedIn} className="absolute right-1 top-1" />
        ) : null}
      </div>
      {/* Icons: the text and the buttons run down the card. List: they sit beside the photo. */}
      <div className={list ? "flex min-w-0 flex-1 flex-col" : "contents"}>
      <div className={`${list ? "mb-1" : "mb-2"} flex flex-col items-start gap-1 sm:flex-row sm:justify-between sm:gap-2`}>
        <div className="min-w-0 max-w-full">
          <h3 className={`${inShop || list ? "line-clamp-3" : "line-clamp-2"} break-words text-sm font-semibold text-ink-900`}>
            {product.detailsHref ? (
              <Link prefetch={false} href={product.detailsHref} className="hover:text-kesari-700">
                {product.productName}
              </Link>
            ) : (
              product.productName
            )}
          </h3>
          {product.localNames ? (
            <p className="line-clamp-2 break-words text-xs text-ink-700" lang="mr" data-testid="product-local-names">
              {product.localNames}
            </p>
          ) : null}
          {inShop ? null : <p className="text-xs text-ink-500">{list && product.shopName ? `${product.shopName} · ` : ""}{product.categoryName}</p>}
          {product.shortDescription ? (
            <p className="mt-1 line-clamp-2 hidden text-xs text-ink-600 sm:block" data-testid="product-short-description">
              {product.shortDescription}
            </p>
          ) : null}
        </div>
        {/* A pack with no price yet is not "Unavailable": the card says "Price coming soon" instead. */}
        {showBadge ? (
          <AvailabilityBadge
            onlineSaleEnabled={product.onlineSaleEnabled}
            offlineSaleEnabled={product.offlineSaleEnabled}
            isAvailable={product.isAvailable}
            outOfStock={outOfStock}
          />
        ) : null}
      </div>

      {product.distanceKm != null && product.shopName ? (
        <p className="mb-2 text-xs text-ink-500">{tr(T.kmAway, lang).replace("{km}", String(product.distanceKm))}</p>
      ) : null}

      <div className="mt-auto">
        {pack?.picker}
        {canBuyOnline && weights.length > 1 ? (
          <div className="mb-2 flex flex-wrap gap-1" role="radiogroup" aria-label={tr(T.chooseWeight, lang)} data-testid="loose-weights">
            {weights.map((w) => {
              const on = w === chosen;
              return (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={disabled}
                  onClick={() => (shownLine ? setCartQuantity(w) : setQuantity(w))}
                  className={`min-h-9 rounded-full border px-2.5 text-xs font-semibold ${
                    on ? "border-kesari-600 bg-kesari-50 text-kesari-800" : "border-cream-200 bg-white text-ink-700 hover:border-kesari-300"
                  }`}
                >
                  {shown(w)}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className={list ? "flex flex-wrap items-center justify-between gap-x-3 gap-y-1" : "contents"}>
        <div className={list ? "min-w-0 flex-1 basis-20" : "contents"}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          {showMrp ? (
            <span className="text-xs text-ink-500" data-testid="card-mrp">
              MRP{" "}
              <span className="line-through">
                <Money paise={product.mrpPaise!} />
              </span>
            </span>
          ) : product.onlinePricePaise != null && product.offerPricePaise != null ? (
            <span className="text-xs text-ink-500 line-through" data-testid="offer-list-price">
              <Money paise={product.onlinePricePaise} />
            </span>
          ) : plainMrp != null ? (
            <span className="text-xs text-ink-500" data-testid="card-mrp-plain">
              MRP <Money paise={plainMrp} />
            </span>
          ) : null}
          {product.onlinePricePaise != null ? (
            <span className={`text-base font-semibold ${percentOff != null ? "text-leaf-700" : "text-ink-900"}`} data-testid="card-price">
              <Money paise={product.offerPricePaise ?? product.onlinePricePaise} />
              <span className="text-sm font-normal text-ink-600">
                {" "}
                {pack ? "" : priceUnitLabel(product.unit)}
                {product.offlinePricePaise != null && product.offlinePricePaise !== product.onlinePricePaise ? tr(T.online, lang) : ""}
              </span>
            </span>
          ) : null}
          {percentOff != null ? (
            <span className="rounded-full bg-leaf-100 px-2 py-0.5 text-xs font-bold text-leaf-800" data-testid="product-discount">
              {tr(T.off, lang).replace("{n}", String(percentOff))}
            </span>
          ) : null}
          {product.offlinePricePaise != null &&
          product.offlinePricePaise !== product.onlinePricePaise ? (
            <span className="text-xs text-ink-500">
              <Money paise={product.offlinePricePaise} /> {tr(T.inShop, lang)}
            </span>
          ) : null}
          {product.onlinePricePaise == null && product.offlinePricePaise == null ? (
            <span className="text-sm font-medium text-ink-700" data-testid={pack ? "pack-price-soon" : undefined}>
              {tr(pack?.priceSoon ? T.priceSoon : T.priceOnRequest, lang)}
            </span>
          ) : null}
        </div>
        {canBuyOnline && weights.length > 0 && chosenMilli > 0 ? (
          <p className="mt-0.5 text-sm font-semibold text-ink-900" aria-live="polite" data-testid="loose-total">
            {shown(chosen)} = <Money paise={lineTotalPaise(shownPricePaise!, chosenMilli)} />
          </p>
        ) : null}
        {onlyLeft != null && canBuyOnline ? (
          <p className="mt-0.5 text-xs font-semibold text-kesari-700" data-testid="product-only-left">
            {tr(T.onlyLeft, lang).replace("{n}", String(onlyLeft))}
          </p>
        ) : null}
        {product.offerTitle ? (
          <p className="mt-0.5 text-xs font-medium text-leaf-700" data-testid="product-offer">
            {product.offerTitle}
          </p>
        ) : null}

        {product.productId && (product.compareCount ?? 0) >= 2 ? (
          <Link prefetch={false}
            href={`/search/compare?product=${encodeURIComponent(product.productId)}`}
            data-testid="compare-n-prices"
            className="mt-1.5 inline-flex min-h-9 items-center gap-1 self-start rounded-full bg-indigo-50 px-2.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100"
          >
            <span aria-hidden>⚖</span> {tr(T.compareN, lang).replace("{n}", String(product.compareCount))}
          </Link>
        ) : product.productId && !inShop ? (
          <Link prefetch={false}
            href={`/products/${product.productId}`}
            className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-kesari-700 hover:underline"
          >
            {tr(T.compareOthers, lang)}
          </Link>
        ) : null}

        {error ? (
          <p className="mt-2 text-xs text-red-600" role="alert">
            {error}
          </p>
        ) : null}

        </div>
        {/* Buttons here are 8px apart, so tap areas are capped at 36px to
            keep them from meeting. */}
        <div className={list ? "w-28 shrink-0 space-y-2 sm:w-auto sm:min-w-32" : "mt-3 space-y-2"}>
          {justAdded ? (
            <div className="flex">
              <Button size="sm" disabled className="flex-1">
                {tr(T.added, lang)}
              </Button>
            </div>
          ) : shownLine ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  className="tap-target [--tap-h:44px] [--tap-w:44px]"
                  disabled={disabled}
                  aria-label={tr(T.decreaseInCart, lang).replace("{name}", product.productName)}
                  onClick={() => setCartQuantity(less(shownLine.quantity))}
                >
                  −
                </Button>
                <span className={`${loose ? "min-w-8 px-1" : "w-8"} text-center text-sm font-medium tabular-nums`} aria-live="polite">
                  {shown(shownLine.quantity)}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  className="tap-target [--tap-h:44px] [--tap-w:44px]"
                  disabled={disabled || more(shownLine.quantity) > maxQuantity}
                  aria-label={tr(T.increaseInCart, lang).replace("{name}", product.productName)}
                  onClick={() => setCartQuantity(more(shownLine.quantity))}
                >
                  +
                </Button>
              </div>
              <Button
                size="sm"
                variant="secondary"
                className="tap-target max-sm:hidden [--tap-h:44px]"
                disabled={disabled}
                aria-label={tr(T.removeFromCart, lang).replace("{name}", product.productName)}
                onClick={() => setCartQuantity(0)}
              >
                {tr(T.remove, lang)}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              {canBuyOnline ? (
                <>
                  {/* Phones: one full-width Add (1 item); −/+ appear once it is in the cart. */}
                  <div className="hidden items-center gap-1 sm:flex">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="tap-target [--tap-h:44px] [--tap-w:44px]"
                      disabled={disabled || less(quantity) <= 0}
                      aria-label={tr(T.decreaseToAdd, lang).replace("{name}", product.productName)}
                      onClick={() => setQuantity(less(quantity))}
                    >
                      −
                    </Button>
                    <span className={`${loose ? "min-w-8 px-1" : "w-8"} text-center text-sm font-medium tabular-nums`} aria-live="polite">
                      {shown(quantity)}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="tap-target [--tap-h:44px] [--tap-w:44px]"
                      disabled={disabled || more(quantity) > maxQuantity}
                      aria-label={tr(T.increaseToAdd, lang).replace("{name}", product.productName)}
                      onClick={() => setQuantity(more(quantity))}
                    >
                      +
                    </Button>
                  </div>
                  <Button
                    size="sm"
                    onClick={addToCart}
                    disabled={disabled}
                    className="tap-target flex-1 [--tap-h:44px]"
                  >
                    {tr(T.addToCart, lang)}
                  </Button>
                </>
              ) : outOfStock && product.onlineSaleEnabled && product.isAvailable ? (
                // docs/ux-audit-2026-11 (A2): out of stock is shown, greyed, with Notify me.
                <NotifyMeButton shopProductId={product.shopProductId} signedIn={signedIn} label="Notify me" className="flex-1" />
              ) : (
                <Button size="sm" variant="secondary" disabled className="flex-1">
                  {pack?.outOfStock
                    ? tr(T.packOutOfStock, lang)
                    : pack?.priceSoon
                      ? tr(T.priceSoon, lang)
                      : product.onlinePricePaise == null && product.offlinePricePaise == null
                    ? tr(T.askShop, lang)
                    : product.offlineSaleEnabled && !product.onlineSaleEnabled
                      ? tr(T.inShopOnly, lang)
                      : tr(T.unavailable, lang)}
                </Button>
              )}
            </div>
          )}

          {canBuyOnline && product.subscribable ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                router.push(`/subscribe/${product.shopProductId}`)
              }
              className="tap-target w-full [--tap-h:44px]"
            >
              {tr(T.subscribe, lang)}
            </Button>
          ) : null}

          {/* docs/purchase-lists-2026-10: keep it on a weekly / monthly list; a guest's button opens sign-in. */}
          {!inShop && !list ? <AddToListButton shopProductId={product.shopProductId} productName={product.productName} signedIn={signedIn} monthly={isDailyNeedDepartment(product.department)} /> : null}
        </div>
        </div>
      </div>
      </div>
    </Card>
  );
}

function sameCartLine(a: CartLineQuantity | null, b: CartLineQuantity | null): boolean {
  return a?.cartItemId === b?.cartItemId && a?.quantity === b?.quantity;
}

/** The card's seller heading: a link to the shop's page (all its products) when the slug is known. */
function SellerHeading({ shopSlug, children }: { shopSlug?: string; children: ReactNode }) {
  if (!shopSlug) {
    return (
      <div className="mb-2 min-w-0" data-testid="card-seller">
        {children}
      </div>
    );
  }
  return (
    <Link
      href={`/shops/${encodeURIComponent(shopSlug)}`}
      className="group mb-2 block min-w-0 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-kesari-300"
      data-testid="card-seller"
    >
      {children}
    </Link>
  );
}
