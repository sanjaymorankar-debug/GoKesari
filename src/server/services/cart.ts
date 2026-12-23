/**
 * Cart service (requirement §17).
 *
 * The cart lives in the database, not the browser, so quantities and prices
 * cannot be tampered with client-side. Prices are never stored on the cart —
 * they are read live from `shop_products` at render and checkout time, so a
 * price change is always reflected before the customer pays.
 *
 * A cart may span several shops. Totals are therefore always computed *per
 * shop*, and checkout produces one order per shop (§17).
 */
import { cache } from "react";
import { and, eq, inArray, sql } from "drizzle-orm";

import { notFound, validationFailed } from "@/lib/errors";
import { lineTotalPaise, sumPaise } from "@/lib/money";
import {
  cartQuantityProblem,
  cartQuantityStep,
  formatStock,
  MAX_CART_LINE_QUANTITY,
  quantityToMilli,
  roundStock,
  type CartQuantityProduct,
  type ProductKind,
} from "@/lib/stock-quantity";
import { db, type DbClient } from "@/server/db";
import type { DropPoint } from "@/server/services/delivery-cost-estimate";
import { feesForOrder, loadFeeContext, quotedFees } from "@/server/services/delivery-groups";
import { getRule } from "@/server/services/settings";
import {
  cartItems,
  carts,
  productCategories,
  productLocalNames,
  products,
  shopProducts,
  shops,
  type Department,
  type Product,
  type ProductCategory,
  type Shop,
  type ShopProduct,
} from "@/server/db/schema";
import { localNamesLabel } from "@/lib/local-names";
import { normalisePacks, nameWithPack } from "@/lib/pack-options";
import { assertOnlinePurchasable, isOnlinePurchasable, listingForPack } from "./catalogue";
import { getLiveOffers, priceWithOffers } from "./shop-offers";

export interface CartLine {
  cartItemId: string;
  shopProductId: string;
  /** docs/food-pack-sizes-2026-12: the pack chosen ("" for an ordinary listing) and its label. */
  packKey: string;
  packLabel: string | null;
  productName: string;
  /** "(साखर / चीनी)", when the product has Marathi / Hindi names. */
  localNames?: string;
  categoryName: string;
  department: Department;
  unit: string;
  unitSizeMilli: number;
  /** D-95: a loose good's line can be part of a unit (0.25 of a 1 kg listing is 250 g). */
  kind: ProductKind;
  /** The − / + step of this line on the cart page (0.25 for a loose 1 kg listing, else 1). */
  quantityStep: number;
  imageUrl: string | null;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  /** False when the item can no longer be bought online right now. */
  purchasable: boolean;
  unavailableReason: string | null;
  /** F8: set only when a shop offer lowered the price — the normal price and the offer's title. */
  listUnitPricePaise?: number;
  offerTitle?: string;
}

export interface CartShopGroup {
  shop: Pick<
    Shop,
    | "id"
    | "name"
    | "slug"
    | "classification"
    | "deliveryAvailable"
    | "deliveryFeePaise"
    | "freeDeliveryAbovePaise"
    | "status"
    | "openingHours"
    | "deliveryHours"
  >;
  lines: CartLine[];
  subtotalPaise: number;
  deliveryFeePaise: number;
  /** docs/delivery-groups-2026-12: flat platform fee; 0 while the rule `deliveryFees` is off. */
  platformFeePaise: number;
  /** A small order pays the actual delivery cost, and no delivery place is known yet: the fee above is still 0. */
  deliveryFeePending?: boolean;
  /** The fee comes from the trip's cost by distance (small order: all of it; larger: less the shop's part). */
  deliveryAtActualCost?: boolean;
  /** Rule deliveryFees.refundOwnDelivery: the delivery charges come back to the customer if the shop delivers itself. */
  deliveryRefundIfShopDelivers?: boolean;
  taxPaise: number;
  totalPaise: number;
}

export interface CartSummary {
  cartId: string;
  groups: CartShopGroup[];
  itemCount: number;
  subtotalPaise: number;
  deliveryFeePaise: number;
  platformFeePaise: number;
  taxPaise: number;
  grandTotalPaise: number;
  hasUnavailableItems: boolean;
}

export async function getOrCreateCart(
  userId: string,
  client: DbClient = db,
): Promise<{ id: string }> {
  const existing = await client.query.carts.findFirst({
    where: eq(carts.userId, userId),
    columns: { id: true },
  });
  if (existing) return existing;

  await client.insert(carts).values({ userId }).onConflictDoNothing();
  const created = await client.query.carts.findFirst({
    where: eq(carts.userId, userId),
    columns: { id: true },
  });
  if (!created) throw notFound("Cart");
  return created;
}

/** The listing's kind and unit size: what a cart quantity may be (D-95). */
async function cartProductOf(shopProductId: string, client: DbClient): Promise<CartQuantityProduct> {
  const [row] = await client
    .select({ kind: products.kind, unitSizeMilli: products.unitSizeMilli })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .where(eq(shopProducts.id, shopProductId))
    .limit(1);
  if (!row) throw notFound("Product");
  return row;
}

/** A quantity no listing could take (the per-product rule follows once the product is known). */
function assertQuantityInRange(quantity: number, allowZero: boolean): void {
  if (!Number.isFinite(quantity) || quantity < 0 || (!allowZero && quantity === 0) || quantity > MAX_CART_LINE_QUANTITY) {
    throw validationFailed(`Quantity must be a whole number from ${allowZero ? 0 : 1} to ${MAX_CART_LINE_QUANTITY}.`);
  }
}

/**
 * The user's cart (created if need be), locked until the transaction ends.
 * Every change that reads a cart line before writing it — an add, a quantity
 * set, a purchase list's send — takes this lock first, so two at the same
 * moment (a double tap, two tabs) run one after the other and the second sees
 * what the first wrote (D-102: a second insert hit the unique index, or two
 * adds wrote from the same read). The core runs READ COMMITTED, so every read
 * after the lock sees the line as the previous holder left it.
 */
export async function lockCart(userId: string, tx: DbClient): Promise<{ id: string }> {
  // Found and locked in one round trip (one cart per user); a first cart is created, then locked.
  const [locked] = await tx.select({ id: carts.id }).from(carts).where(eq(carts.userId, userId)).for("update");
  if (locked) return locked;
  const cart = await getOrCreateCart(userId, tx);
  await tx.select({ id: carts.id }).from(carts).where(eq(carts.id, cart.id)).for("update");
  return cart;
}

export async function addToCart(
  userId: string,
  shopProductId: string,
  quantity = 1,
  packKey = "",
): Promise<CartSummary> {
  await addCartLine(userId, shopProductId, quantity, packKey);
  return getCart(userId);
}

/** addToCart without the priced cart afterwards (the guest-cart merge adds many lines, then reads once). */
export async function addCartLine(userId: string, shopProductId: string, quantity: number, packKey = ""): Promise<void> {
  assertQuantityInRange(quantity, false);

  await db.transaction(async (tx) => {
    const cart = await lockCart(userId, tx);
    const problem = cartQuantityProblem(quantity, await cartProductOf(shopProductId, tx));
    if (problem) throw validationFailed(problem);

    // A pack listing's line always names its pack, so "no choice" and "the first pack" are one line.
    const pack = await packKeyForLine(shopProductId, packKey, tx);
    const existing = await tx.query.cartItems.findFirst({
      where: and(
        eq(cartItems.cartId, cart.id),
        eq(cartItems.shopProductId, shopProductId),
        eq(cartItems.packKey, pack),
      ),
    });
    const already = existing?.quantity ?? 0;
    if (already >= MAX_CART_LINE_QUANTITY) {
      throw validationFailed(`Your cart already has ${formatStock(already)} of this — a cart line holds at most ${MAX_CART_LINE_QUANTITY}.`);
    }
    // Capped rather than refused, so a double tap near the cap fills the line instead of failing.
    const desiredQuantity = roundStock(Math.min(MAX_CART_LINE_QUANTITY, already + quantity));

    // Validate against the *total* quantity that would result, not just the delta.
    await assertPurchasableNow(shopProductId, desiredQuantity, tx, pack);

    if (existing) {
      await tx
        .update(cartItems)
        .set({ quantity: desiredQuantity, updatedAt: new Date() })
        .where(eq(cartItems.id, existing.id));
    } else {
      await tx
        .insert(cartItems)
        .values({ cartId: cart.id, shopProductId, quantity: desiredQuantity, packKey: pack });
    }
  });
}

export async function setCartItemQuantity(
  userId: string,
  cartItemId: string,
  quantity: number,
): Promise<CartSummary> {
  assertQuantityInRange(quantity, true);

  await db.transaction(async (tx) => {
    const cart = await lockCart(userId, tx);

    const item = await tx.query.cartItems.findFirst({
      where: and(eq(cartItems.id, cartItemId), eq(cartItems.cartId, cart.id)),
    });
    if (!item) throw notFound("Cart item");
    const problem = cartQuantityProblem(quantity, await cartProductOf(item.shopProductId, tx), { allowZero: true });
    if (problem) throw validationFailed(problem);

    if (quantity === 0) {
      await tx.delete(cartItems).where(eq(cartItems.id, cartItemId));
      return;
    }

    await assertPurchasableNow(item.shopProductId, quantity, tx, item.packKey);
    await tx
      .update(cartItems)
      .set({ quantity, updatedAt: new Date() })
      .where(eq(cartItems.id, cartItemId));
  });

  return getCart(userId);
}

export async function removeCartItem(
  userId: string,
  cartItemId: string,
): Promise<CartSummary> {
  const cart = await getOrCreateCart(userId);
  await db
    .delete(cartItems)
    .where(and(eq(cartItems.id, cartItemId), eq(cartItems.cartId, cart.id)));
  return getCart(userId);
}

export async function clearCart(
  userId: string,
  client: DbClient = db,
): Promise<void> {
  const cart = await getOrCreateCart(userId, client);
  await client.delete(cartItems).where(eq(cartItems.cartId, cart.id));
}

/** A cart line as checkout reads it under the cart's lock. */
export interface LockedCartLine {
  id: string;
  shopProductId: string;
  quantity: number;
  packKey: string;
}

/**
 * One shop's lines in the user's cart, read under lockCart: what a checkout
 * orders from that shop and then removes (removeCartLines). An add after the
 * checkout's first read of the cart is in these lines; one from now on waits
 * for the checkout's transaction — so no unit leaves the cart unordered.
 */
export async function lockCartLinesForShop(
  userId: string,
  shopId: string,
  tx: DbClient,
): Promise<LockedCartLine[]> {
  const cart = await lockCart(userId, tx);
  return tx
    .select({ id: cartItems.id, shopProductId: cartItems.shopProductId, quantity: cartItems.quantity, packKey: cartItems.packKey })
    .from(cartItems)
    .innerJoin(shopProducts, eq(cartItems.shopProductId, shopProducts.id))
    .where(and(eq(cartItems.cartId, cart.id), eq(shopProducts.shopId, shopId)));
}

/** Removes exactly these lines — the ones a checkout read under the cart's lock. */
export async function removeCartLines(cartItemIds: string[], tx: DbClient): Promise<void> {
  if (cartItemIds.length === 0) return;
  await tx.delete(cartItems).where(inArray(cartItems.id, cartItemIds));
}

/** Removes every line of one shop — the "cannot deliver here" resolution. */
export async function clearCartForShop(
  userId: string,
  shopId: string,
  client: DbClient = db,
): Promise<void> {
  const cart = await getOrCreateCart(userId, client);
  const rows = await client
    .select({ id: cartItems.id })
    .from(cartItems)
    .innerJoin(shopProducts, eq(cartItems.shopProductId, shopProducts.id))
    .where(and(eq(cartItems.cartId, cart.id), eq(shopProducts.shopId, shopId)));

  for (const row of rows) {
    await client.delete(cartItems).where(eq(cartItems.id, row.id));
  }
}

/** A cart line as a product card needs it: which line, and how many. */
export interface CartLineQuantity {
  cartItemId: string;
  quantity: number;
}

/** The pack a new line of this listing is stored under: "" for an ordinary listing, else a real pack key. */
async function packKeyForLine(shopProductId: string, packKey: string, client: DbClient): Promise<string> {
  const [row] = await client.select({ packOptions: shopProducts.packOptions }).from(shopProducts).where(eq(shopProducts.id, shopProductId)).limit(1);
  const packs = normalisePacks(row?.packOptions);
  if (!packs) return "";
  const sp = listingForPack({ packOptions: packs, isActive: true, isAvailable: true, onlineSaleEnabled: true, onlinePricePaise: null, trackInventory: false, onlineStock: 0 }, packKey);
  if (!sp.pack) throw validationFailed("Choose one of the pack sizes this shop sells.");
  return sp.pack.key;
}

/**
 * The user's cart quantities keyed by shop product, so a product card can
 * show its in-cart controls on first render rather than "Add to cart" for
 * something already in the cart. Read-only: unlike getCart, it never creates
 * a cart.
 */
export async function getCartLineQuantities(
  userId: string,
): Promise<Map<string, CartLineQuantity>> {
  const rows = await db
    .select({
      cartItemId: cartItems.id,
      shopProductId: cartItems.shopProductId,
      quantity: cartItems.quantity,
      packKey: cartItems.packKey,
    })
    .from(cartItems)
    .innerJoin(carts, eq(cartItems.cartId, carts.id))
    .where(eq(carts.userId, userId));
  // Keyed by cartLineKey (src/lib/pack-options.ts): the listing, plus "|pack" for a pack line.
  return new Map(
    rows.map((r) => [r.packKey ? `${r.shopProductId}|${r.packKey}` : r.shopProductId, { cartItemId: r.cartItemId, quantity: r.quantity }]),
  );
}

/**
 * Units in the user's cart (getCart's itemCount) for the header badge: one
 * query rather than the full priced cart on every page. Never creates a cart.
 * A loose good's line counts once, as in getCart.
 */
async function getCartItemCountUncached(userId: string): Promise<number> {
  const [row] = await db
    .select({
      units: sql<number>`coalesce(sum(CASE WHEN ${products.kind} = 'LOOSE' THEN 1 ELSE ${cartItems.quantity} END), 0)`.mapWith(Number),
    })
    .from(cartItems)
    .innerJoin(carts, eq(cartItems.cartId, carts.id))
    .innerJoin(shopProducts, eq(cartItems.shopProductId, shopProducts.id))
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .where(eq(carts.userId, userId));
  return row?.units ?? 0;
}

/** Memoised for one server render (layout, header and board all ask); API routes and actions call straight through. */
export const getCartItemCount = cache(getCartItemCountUncached);

/**
 * Builds the full cart view, grouped by shop with live prices and per-shop
 * delivery fees. Unpurchasable lines are retained but flagged, so the customer
 * sees *why* something cannot be ordered rather than having it vanish (§53).
 *
 * `drop` = the delivery place, so a small order shows its actual delivery cost (rule deliveryFees). It may ask a
 * delivery partner for a price, so only the cart page and its re-check pass it.
 */
export async function getCart(userId: string, opts: { drop?: DropPoint | null } = {}): Promise<CartSummary> {
  const cart = await getOrCreateCart(userId);

  const rows = await db
    .select({
      item: cartItems,
      sp: shopProducts,
      product: products,
      category: productCategories,
      shop: shops,
    })
    .from(cartItems)
    .innerJoin(shopProducts, eq(cartItems.shopProductId, shopProducts.id))
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .where(eq(cartItems.cartId, cart.id));

  const priced = await priceLines(
    rows.map((row) => ({ lineId: row.item.id, quantity: row.item.quantity, packKey: row.item.packKey, sp: row.sp, product: row.product, category: row.category, shop: row.shop })),
    { lockForUserId: userId, drop: opts.drop },
  );
  return { cartId: cart.id, ...priced };
}

/** A line to price as the cart would: a cart line, or a purchase list's line before it goes to the cart. */
export interface LineToPrice {
  /** cart_items.id, or the purchase list item's id (returned as the line's cartItemId). */
  lineId: string;
  quantity: number;
  /** docs/food-pack-sizes-2026-12: the line's pack ("" = none / the default pack). */
  packKey?: string;
  sp: ShopProduct;
  product: Product;
  category: ProductCategory;
  shop: Shop;
}

async function localNamesOf(productIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const names = await db
    .select({ productId: productLocalNames.productId, nameHi: productLocalNames.nameHi, nameMr: productLocalNames.nameMr })
    .from(productLocalNames)
    .where(inArray(productLocalNames.productId, ids));
  return new Map(names.flatMap((n) => {
    const label = localNamesLabel(n);
    return label ? [[n.productId, label] as const] : [];
  }));
}

/**
 * Prices lines with live shop prices and offers, grouped by shop with each
 * shop's delivery fee — the cart's totals, and a purchase list's "check"
 * (docs/purchase-lists-2026-10), so the two can never disagree.
 */
export async function priceLines(rows: LineToPrice[], opts: { lockForUserId?: string; drop?: DropPoint | null } = {}): Promise<Omit<CartSummary, "cartId">> {
  const byShop = new Map<string, CartShopGroup>();
  // F8: live shop offers (none unless the rule is on) — checkout prices the same way.
  const offers = await getLiveOffers(rows.map((r) => r.shop.id));
  const localNames = await localNamesOf(rows.map((r) => r.product.id));

  for (const row of rows) {
    const local = localNames.get(row.product.id);
    // A pack line is priced and checked as its pack (the listing's own columns for any other line).
    const sp = listingForPack(row.sp, row.packKey);
    const purchasable = isOnlinePurchasable(
      {
        shopStatus: row.shop.status,
        isActive: sp.isActive,
        isAvailable: sp.isAvailable,
        onlineSaleEnabled: sp.onlineSaleEnabled,
        onlinePricePaise: sp.onlinePricePaise,
        trackInventory: sp.trackInventory,
        onlineStock: sp.onlineStock,
      },
      row.quantity,
    );

    const priced = priceWithOffers(
      sp.onlinePricePaise,
      { shopId: row.shop.id, shopProductId: row.sp.id, categoryId: row.product.categoryId },
      offers,
    );
    const unitPrice = priced.unitPricePaise ?? 0;
    const quantityMilli = quantityToMilli(row.quantity, row.product.unitSizeMilli);

    const line: CartLine = {
      cartItemId: row.lineId,
      shopProductId: row.sp.id,
      packKey: row.packKey ?? "",
      packLabel: sp.pack?.label ?? null,
      productName: nameWithPack(row.product.name, sp.pack),
      ...(local ? { localNames: local } : {}),
      categoryName: row.category.name,
      department: row.category.department,
      unit: row.product.unit,
      unitSizeMilli: row.product.unitSizeMilli,
      kind: row.product.kind,
      quantityStep: cartQuantityStep(row.product),
      imageUrl: row.sp.imageUrl ?? row.product.imageUrl,
      quantity: row.quantity,
      unitPricePaise: unitPrice,
      lineTotalPaise: unitPrice > 0 ? lineTotalPaise(unitPrice, quantityMilli) : 0,
      purchasable,
      unavailableReason: purchasable
        ? null
        : sp.pack && sp.pack.pricePaise == null && row.shop.status === "APPROVED"
          ? `Price coming soon for the ${sp.pack.label} pack.`
          : sp.pack && !sp.pack.inStock && row.shop.status === "APPROVED"
            ? `The ${sp.pack.label} pack is out of stock.`
            : normalisePacks(row.sp.packOptions) && !sp.pack
              ? "This pack size is no longer sold."
              : describeUnavailability(row.shop.status, sp),
      ...(priced.offer ? { listUnitPricePaise: sp.onlinePricePaise!, offerTitle: priced.offer.title } : {}),
    };

    let group = byShop.get(row.shop.id);
    if (!group) {
      group = {
        shop: {
          id: row.shop.id,
          name: row.shop.name,
          slug: row.shop.slug,
          classification: row.shop.classification,
          deliveryAvailable: row.shop.deliveryAvailable,
          deliveryFeePaise: row.shop.deliveryFeePaise,
          freeDeliveryAbovePaise: row.shop.freeDeliveryAbovePaise,
          status: row.shop.status,
          openingHours: row.shop.openingHours,
          deliveryHours: row.shop.deliveryHours,
        },
        lines: [],
        subtotalPaise: 0,
        deliveryFeePaise: 0,
        platformFeePaise: 0,
        taxPaise: 0,
        totalPaise: 0,
      };
      byShop.set(row.shop.id, group);
    }
    group.lines.push(line);
  }

  // docs/delivery-groups-2026-12: with the rule on, the delivery fee is the shop's group fee and a platform fee is added.
  const feeCtx = await loadFeeContext([...byShop.keys()]);
  for (const group of byShop.values()) {
    group.subtotalPaise = sumPaise(
      group.lines.filter((l) => l.purchasable).map((l) => l.lineTotalPaise),
    );
    // A signed-in customer's quote is locked for the rule's minutes (guests and lists see the fresh fees).
    const fees = opts.lockForUserId
      ? await quotedFees(opts.lockForUserId, group.shop.id, group.shop.deliveryAvailable, group.subtotalPaise, { lock: true, ctx: feeCtx, drop: opts.drop })
      : feesForOrder(feeCtx, group.shop.id, group.shop.deliveryAvailable, group.subtotalPaise);
    group.deliveryFeePaise = fees ? fees.deliveryFeePaise : computeDeliveryFee(group.shop, group.subtotalPaise);
    group.platformFeePaise = fees ? fees.platformFeePaise : 0;
    if (fees?.pending) group.deliveryFeePending = true;
    if (fees?.slab === "ACTUAL" || fees?.slab === "SHARED") group.deliveryAtActualCost = true;
    if (fees && group.shop.deliveryAvailable && (await getRule("deliveryFees")).refundOwnDelivery) group.deliveryRefundIfShopDelivers = true;
    // Dairy and bakery staples are zero-rated; the field exists so GST can be
    // introduced later without reshaping orders.
    group.taxPaise = 0;
    group.totalPaise =
      group.subtotalPaise + group.deliveryFeePaise + group.platformFeePaise + group.taxPaise;
  }

  const groups = [...byShop.values()].sort((a, b) =>
    a.shop.name.localeCompare(b.shop.name),
  );

  return {
    groups,
    // A loose good's line counts once (250 g is one item, not 0.25 of one).
    itemCount: rows.reduce((n, r) => n + (r.product.kind === "LOOSE" ? 1 : r.quantity), 0),
    subtotalPaise: sumPaise(groups.map((g) => g.subtotalPaise)),
    deliveryFeePaise: sumPaise(groups.map((g) => g.deliveryFeePaise)),
    platformFeePaise: sumPaise(groups.map((g) => g.platformFeePaise)),
    taxPaise: sumPaise(groups.map((g) => g.taxPaise)),
    grandTotalPaise: sumPaise(groups.map((g) => g.totalPaise)),
    hasUnavailableItems: groups.some((g) => g.lines.some((l) => !l.purchasable)),
  };
}

export function computeDeliveryFee(
  shop: Pick<
    Shop,
    "deliveryAvailable" | "deliveryFeePaise" | "freeDeliveryAbovePaise"
  >,
  subtotalPaise: number,
): number {
  if (!shop.deliveryAvailable || subtotalPaise === 0) return 0;
  if (
    shop.freeDeliveryAbovePaise != null &&
    subtotalPaise >= shop.freeDeliveryAbovePaise
  ) {
    return 0;
  }
  return shop.deliveryFeePaise;
}

async function assertPurchasableNow(
  shopProductId: string,
  quantity: number,
  client: DbClient = db,
  packKey = "",
): Promise<void> {
  const [row] = await client
    .select({ sp: shopProducts, shopStatus: shops.status })
    .from(shopProducts)
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .where(eq(shopProducts.id, shopProductId))
    .limit(1);
  if (!row) throw notFound("Product");

  const sp = listingForPack(row.sp, packKey);
  if (sp.pack && sp.pack.pricePaise == null) {
    throw validationFailed(`The ${sp.pack.label} pack is not priced yet — the shop will add its price soon.`);
  }
  if (sp.pack && !sp.pack.inStock) throw validationFailed(`The ${sp.pack.label} pack is out of stock.`);
  assertOnlinePurchasable(
    {
      shopStatus: row.shopStatus,
      isActive: sp.isActive,
      isAvailable: sp.isAvailable,
      onlineSaleEnabled: sp.onlineSaleEnabled,
      onlinePricePaise: sp.onlinePricePaise,
      trackInventory: sp.trackInventory,
      onlineStock: sp.onlineStock,
    },
    quantity,
  );
}

export function describeUnavailability(
  shopStatus: string,
  sp: {
    isActive: boolean;
    isAvailable: boolean;
    onlineSaleEnabled: boolean;
    onlinePricePaise: number | null;
    trackInventory: boolean;
    onlineStock: number;
  },
): string {
  if (shopStatus !== "APPROVED") return "This shop is not accepting orders.";
  if (!sp.isActive) return "This product is no longer available.";
  if (!sp.onlineSaleEnabled || sp.onlinePricePaise == null) {
    return "Available only at the physical shop.";
  }
  if (!sp.isAvailable) return "Currently unavailable online.";
  if (sp.trackInventory && sp.onlineStock <= 0) return "Out of stock.";
  return `Only ${formatStock(sp.onlineStock)} left in stock.`;
}
