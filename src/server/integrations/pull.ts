/**
 * Items pulled from a shop's software into GoKesari (Module 2).
 *
 * 1. Every item is recorded (integration_item_links) with what the software
 *    said, so the mapping screen and the error screen can show it.
 * 2. Items not yet matched are matched automatically: barcode/GTIN, then
 *    GoKesari product code (SKU), then name (trigram similarity — a very close
 *    name among the shop's own products is matched, anything less is only
 *    suggested for the owner to confirm). Manual matches and "ignore" are
 *    never overwritten.
 * 3. For matched items the software is the source of truth for stock and
 *    price (conflict rule): the shop's listing takes them, through the same
 *    updateShopProduct the owner's own edits use (price history, stock ledger,
 *    MRP check). GoKesari stays the source of truth for online orders: online
 *    stock = the software's stock minus units in open online orders not yet
 *    invoiced to it, so a pull never resells goods already sold online.
 *    A price above the verified MRP is not applied (lastIssue PRICE_ABOVE_MRP).
 *    A first price puts a listing on sale (loose goods get their price this way).
 *    HSN and GST rate go on the listing (the shop's own classification).
 *    A matched product the shop does not list yet is added — only if the shop
 *    carries its category (adding a category would fill the whole category).
 *
 * Owner decisions 30-Nov-2026 (docs/shop-software-integration-2026-11/PLAN.md):
 * - Prices are taken without asking (resolveSoftwarePrice): MRP and the shop's
 *   own price when the software has both; one price below GoKesari's MRP is
 *   the shop's price; one price alone becomes the MRP and the selling price,
 *   with a tip to set a lower price.
 * - The software's purchase / wholesale cost goes to the shop's private books
 *   (inv_product_settings.software_cost_paise), never to a listing.
 * - Items GoKesari does not have (no similar product at all) are added as new
 *   products, live on the shop at once and waiting for the catalogue team.
 * - The shop may still edit stock and price on GoKesari: a value is applied
 *   only when it changed in the software since the last sync.
 */
import { and, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { milliToStockUnits, roundStock } from "@/lib/stock-quantity";
import { db } from "@/server/db";
import {
  integrationItemLinks,
  integrationJobs,
  invProductSettings,
  shopProductCategories,
  orderItems,
  orders,
  products,
  shopProducts,
  shops,
  taxInvoices,
  type IntegrationItemLink,
  type ShopIntegration,
  type ShopProduct,
} from "@/server/db/schema";
import { createProductForShop, createShopProduct, updateShopProduct } from "@/server/services/catalogue";
import { unitFor } from "@/server/product-import/preview-checks";
import type { ImportFields } from "@/server/product-import/fields";
import { OPEN_ORDER_STATUSES } from "@/server/services/inventory-alerts";
import { canonicalItem, type CanonicalItem } from "./canonical";
import { logSync } from "./jobs";
import { adapterFor } from "./registry";
import { NOTIFICATION_TYPES } from "@/server/notifications/types";
import { notify } from "@/server/services/notifications";
import { upsertRow } from "@/server/db/upsert";

export interface PullOptions {
  stock: boolean;
  price: boolean;
  tax: boolean;
  /** Which GoKesari price the software's selling price sets. */
  priceChannels: "BOTH" | "ONLINE";
  /** Which GoKesari stock the software's stock sets. */
  stockTo: "ONLINE" | "BOTH";
  /** Keep the software's purchase cost in the shop's private books. */
  cost: boolean;
  /** Add items GoKesari does not have as new products (owner 30-Nov-2026: yes). */
  addNew: boolean;
}

export function pullOptions(config: Record<string, unknown>): PullOptions {
  const pull = (config.pull ?? {}) as Partial<PullOptions>;
  return {
    stock: pull.stock !== false,
    price: pull.price !== false,
    tax: pull.tax !== false,
    priceChannels: pull.priceChannels === "ONLINE" ? "ONLINE" : "BOTH",
    stockTo: pull.stockTo === "BOTH" ? "BOTH" : "ONLINE",
    cost: pull.cost !== false,
    addNew: pull.addNew !== false,
  };
}

/* ---------------------------------------------------------------- prices */

export interface ResolvedPrice {
  /** The shop's selling price to set (null = leave the GoKesari price as it is). */
  price: number | null;
  /** The MRP the software says (null = it does not say). */
  mrp: number | null;
  /** A tip for the owner, not a problem. */
  note: string | null;
  /** The owner must set the price themself: the software gives no usable selling price. */
  needsPrice: string | null;
}

const rs = (p: number) => `₹${(p / 100).toFixed(2)}`;

/**
 * Owner 30-Nov-2026 (Q1 and follow-up): only the software's own selling price is ever copied,
 * GoKesari never makes one up.
 * 1. MRP and a selling price at or below it → both as they are.
 * 2. Only one price, below GoKesari's MRP → that is the shop's price; MRP stays.
 * 3. Only one price, no lower MRP known → it is the MRP and the selling price; the owner gets a tip.
 * 4. No selling price (only an MRP, or nothing — Tally's closing rate is a cost, never a price), or a
 *    price above MRP → the GoKesari price is left as it is and the owner is asked to set it.
 */
export function resolveSoftwarePrice(item: Pick<CanonicalItem, "pricePaise" | "mrpPaise">, gokesariMrp: number | null): ResolvedPrice {
  const sp = item.pricePaise && item.pricePaise > 0 ? item.pricePaise : null;
  const sm = item.mrpPaise && item.mrpPaise > 0 ? item.mrpPaise : null;
  const none = { price: null, note: null };
  if (sp != null && sm != null) {
    if (sp <= sm) return { price: sp, mrp: sm, note: null, needsPrice: null };
    return { ...none, mrp: sm, needsPrice: `Selling price ${rs(sp)} in your software is above its MRP ${rs(sm)}. Set the right price.` };
  }
  if (sp != null) {
    if (gokesariMrp != null && sp < gokesariMrp) return { price: sp, mrp: null, note: null, needsPrice: null };
    if (gokesariMrp != null && sp > gokesariMrp) {
      return { ...none, mrp: null, needsPrice: `Price ${rs(sp)} in your software is above the MRP ${rs(gokesariMrp)}. Set the right price.` };
    }
    return {
      price: sp,
      mrp: gokesariMrp == null ? sp : null,
      note: `Your software has one price (${rs(sp)}), shown as the MRP. If you sell below MRP, set your selling price in your software or on GoKesari.`,
      needsPrice: null,
    };
  }
  return { ...none, mrp: sm, needsPrice: "Your software has no selling price for this item. Set the price you sell it at." };
}

/** Which values changed in the software since the last sync (all of them the first time). */
export function changedFields(before: Record<string, unknown> | undefined, after: CanonicalItem) {
  const diff = (k: keyof CanonicalItem) => !before || (before[k] ?? null) !== (after[k] ?? null);
  return {
    stock: diff("stock"),
    price: diff("pricePaise") || diff("mrpPaise"),
    tax: diff("hsn") || diff("gstRateBp"),
    cost: diff("costPaise"),
  };
}

export interface PullSummary {
  seen: number;
  invalid: number;
  matched: number;
  suggested: number;
  unmatched: number;
  ignored: number;
  applied: number;
  unchanged: number;
  issues: number;
  /** Items added to GoKesari as new products. */
  created: number;
  /** Items whose price the owner must set (no usable selling price in the software). */
  priceNeeded?: number;
}

/* -------------------------------------------------------------- matching */

interface MatchResult {
  status: IntegrationItemLink["matchStatus"];
  method: IntegrationItemLink["matchMethod"];
  productId: string | null;
  suggestions: { productId: string; name: string; score: number }[];
}

export async function autoMatch(shopId: string, item: CanonicalItem, options: { excludeProductIds?: string[] } = {}): Promise<MatchResult> {
  const none: MatchResult = { status: "UNMATCHED", method: null, productId: null, suggestions: [] };
  const digits = item.barcode?.replace(/[\s-]/g, "") ?? "";
  if (/^\d{8,14}$/.test(digits)) {
    const rows = await db
      .select({ id: products.id })
      .from(products)
      .where(and(isNull(products.deletedAt), sql`(${products.gtin} = ${digits} OR ${products.barcode} = ${item.barcode!.trim()})`))
      .limit(2);
    if (rows.length === 1) return { status: "MATCHED", method: "BARCODE", productId: rows[0].id, suggestions: [] };
  }
  if (item.sku?.trim()) {
    const [row] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(isNull(products.deletedAt), eq(products.code, item.sku.trim().toUpperCase())));
    if (row) return { status: "MATCHED", method: "SKU", productId: row.id, suggestions: [] };
  }
  const name = item.name.trim().toLowerCase();
  if (name.length < 3) return none;
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      score: sql<number>`similarity(lower(${products.name}), ${name})`,
      // GAP-016: the outer product is named in full. In a select list without a join Drizzle writes
      // ${products.id} as a bare "id", which inside this subquery is the listing's own id, so no product
      // was ever "listed" (see referrals.ts listReferralCodes).
      listed: sql<boolean>`exists (select 1 from ${shopProducts} sp where sp.product_id = products.id and sp.shop_id = ${shopId} and sp.deleted_at is null)`,
    })
    .from(products)
    .where(
      and(
        isNull(products.deletedAt),
        sql`similarity(lower(${products.name}), ${name}) > 0.45`,
        options.excludeProductIds?.length ? notInArray(products.id, options.excludeProductIds) : undefined,
      ),
    )
    // The shop's own products first, then by similarity.
    .orderBy(sql`4 DESC`, sql`3 DESC`)
    .limit(5);
  if (rows.length === 0) return none;
  const suggestions = rows.map((r) => ({ productId: r.id, name: r.name, score: Math.round(Number(r.score) * 100) / 100 }));
  const best = rows[0];
  // Only an almost identical name among the shop's own products is matched without the owner.
  if (best.listed && Number(best.score) >= 0.9 && (rows.length === 1 || Number(rows[1].score) < Number(best.score) - 0.1)) {
    return { status: "MATCHED", method: "NAME", productId: best.id, suggestions };
  }
  return { status: "SUGGESTED", method: null, productId: null, suggestions };
}

/* -------------------------------------------------------------- applying */

/**
 * Units of a listing GoKesari has sold that the shop's software does not know
 * about yet: open online orders (checkout already took them off online stock)
 * and delivered orders whose invoice has not reached the software.
 */
async function reservedUnits(integrationId: string, listing: ShopProduct): Promise<number> {
  const [row] = await db
    .select({
      milli: sql<number>`coalesce(sum(${orderItems.quantityMilli}), 0)::bigint`,
      size: products.unitSizeMilli,
      kind: products.kind,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(products, eq(products.id, listing.productId))
    .where(
      and(
        eq(orderItems.shopProductId, listing.id),
        or(
          inArray(orders.status, [...OPEN_ORDER_STATUSES]),
          and(
            eq(orders.status, "DELIVERED"),
            sql`exists (select 1 from ${taxInvoices} ti join ${integrationJobs} ij on ij.subject_id = ti.id::text
                 where ti.order_id = ${orders.id} and ij.integration_id = ${integrationId}
                   and ij.kind = 'PUSH_INVOICE' and ij.status in ('PENDING', 'CLAIMED', 'FAILED', 'DEAD'))`,
          ),
        ),
      ),
    )
    .groupBy(products.unitSizeMilli, products.kind);
  if (!row) return 0;
  return milliToStockUnits(Number(row.milli), row.size, row.kind);
}

/** Shown on the item while a product the shop deleted stays off its list. */
export const DELETED_NOTE =
  "You deleted this product on GoKesari, so it is hidden from your shop. It comes back by itself when your software shows new stock for it, or add it again on GoKesari.";
export const ADDED_BACK_NOTE = "Added back to your shop: your software shows new stock for this product you had deleted.";

const rupees = (p: number) => `₹${(p / 100).toFixed(2)}`;

async function applyToListing(
  integrationId: string,
  shop: { id: string; ownerId: string },
  link: IntegrationItemLink,
  item: CanonicalItem,
  options: PullOptions,
  before?: Record<string, unknown>,
  counters?: { priceNeeded: number },
): Promise<"applied" | "unchanged" | "issue"> {
  const owner = { id: shop.ownerId, role: "SHOP_OWNER" as const };
  const issues: string[] = [];
  const notes: string[] = [];
  // Q8: only what changed in the software is applied, so the shop's own GoKesari edits stay until then.
  // First apply, or a value that failed last time: everything.
  const changed = changedFields(link.lastAppliedAt && !link.lastIssue ? before : undefined, item);
  let listing = link.shopProductId
    ? await db.query.shopProducts.findFirst({ where: and(eq(shopProducts.id, link.shopProductId), isNull(shopProducts.deletedAt)) })
    : undefined;
  if (!listing && link.productId) {
    listing = await db.query.shopProducts.findFirst({
      where: and(eq(shopProducts.shopId, shop.id), eq(shopProducts.productId, link.productId), isNull(shopProducts.deletedAt)),
    });
  }
  // Whole units of a packaged product; a loose one keeps the software's decimals (2.5 kg, D-95).
  const productId = listing?.productId ?? link.productId;
  const [productRow] = productId
    ? await db
        .select({ kind: products.kind, mrp: products.mrpPaise, mrpStatus: products.mrpVerificationStatus, approval: products.approvalStatus })
        .from(products)
        .where(eq(products.id, productId))
    : [];
  const loose = productRow?.kind === "LOOSE";
  const resolved = resolveSoftwarePrice(item, productRow?.mrp ?? null);
  const price = options.price && changed.price ? resolved.price : null;
  if (options.price && resolved.note) notes.push(resolved.note);
  if (options.price && resolved.needsPrice) {
    notes.push(`Price needed: ${resolved.needsPrice}`);
    // Counted once per item (until its software values change), for the owner's daily notice.
    if (changed.price && counters) counters.priceNeeded += 1;
  }
  const stock =
    options.stock && changed.stock && item.stock != null ? (loose ? roundStock(Math.max(0, item.stock)) : Math.max(0, Math.floor(item.stock))) : null;

  // The software's MRP: copied onto a product the shop added (waiting for the catalogue team, MRP not
  // verified); a shared product's MRP belongs to the catalogue and is only compared.
  if (options.price && changed.price && productId && productRow && resolved.mrp != null && resolved.mrp !== productRow.mrp) {
    if (productRow.mrpStatus !== "VERIFIED" && productRow.approval === "PENDING_APPROVAL") {
      await db
        .update(products)
        .set({ mrpPaise: resolved.mrp, mrpSource: "SELLER_SUBMITTED", mrpVerificationStatus: "PENDING_VERIFICATION", mrpUpdatedAt: new Date() })
        .where(eq(products.id, productId));
    } else if (productRow.mrp != null) {
      notes.push(`MRP in your software is ${rupees(resolved.mrp)}; GoKesari has ${rupees(productRow.mrp)}. Report it from the product page if GoKesari's is wrong.`);
    }
  }

  // Owner 30-Nov-2026: a product the shop deleted on GoKesari leaves the shop's list but its row stays
  // in the database (orders and invoices point at it). The sync does not bring it back while the
  // software only repeats or sells down the old stock; it comes back by itself when the software shows
  // the item added again (its stock goes up: a fresh purchase or restock), with that new stock.
  let addedBack = false;
  if (!listing && link.productId) {
    const [deleted] = await db
      .select({ id: shopProducts.id, onlinePricePaise: shopProducts.onlinePricePaise })
      .from(shopProducts)
      .where(and(eq(shopProducts.shopId, shop.id), eq(shopProducts.productId, link.productId), sql`${shopProducts.deletedAt} is not null`))
      .limit(1);
    if (deleted) {
      const firstSeenDeleted = link.lastNote !== DELETED_NOTE;
      const prevStock = typeof before?.stock === "number" ? before.stock : null;
      const addedAgain = !firstSeenDeleted && item.stock != null && item.stock > 0 && (prevStock == null || item.stock > prevStock);
      if (!addedAgain) {
        await db
          .update(integrationItemLinks)
          .set({ lastIssue: null, lastNote: DELETED_NOTE, updatedAt: new Date() })
          .where(eq(integrationItemLinks.id, link.id));
        return "unchanged";
      }
      // Added again: the same row comes back (createShopProduct revives a removed listing) with the
      // software's stock; the price is the software's own if it gives one, else the shop's last price.
      const backPrice = (options.price ? resolved.price : null) ?? deleted.onlinePricePaise ?? null;
      const backStock = loose ? roundStock(Math.max(0, item.stock!)) : Math.max(0, Math.floor(item.stock!));
      try {
        listing = await createShopProduct(
          {
            shopId: shop.id,
            productId: link.productId,
            onlinePricePaise: backPrice,
            offlinePricePaise: backPrice && options.priceChannels === "BOTH" ? backPrice : null,
            onlineSaleEnabled: backPrice != null,
            offlineSaleEnabled: backPrice != null && options.priceChannels === "BOTH",
            onlineStock: options.stock ? backStock : 0,
            offlineStock: options.stock && options.stockTo === "BOTH" ? backStock : 0,
          },
          owner,
        );
      } catch (error) {
        await db
          .update(integrationItemLinks)
          .set({ lastIssue: error instanceof Error ? error.message : "Could not add the product back to the shop.", updatedAt: new Date() })
          .where(eq(integrationItemLinks.id, link.id));
        return "issue";
      }
      notes.push(ADDED_BACK_NOTE);
      addedBack = true;
    }
  }
  if (!listing && link.productId) {
    try {
      listing = await createShopProduct(
        {
          shopId: shop.id,
          productId: link.productId,
          onlinePricePaise: price,
          offlinePricePaise: price && options.priceChannels === "BOTH" ? price : null,
          onlineSaleEnabled: price != null,
          offlineSaleEnabled: price != null && options.priceChannels === "BOTH",
          onlineStock: stock ?? 0,
          offlineStock: options.stockTo === "BOTH" ? (stock ?? 0) : 0,
        },
        owner,
      );
    } catch (error) {
      await db
        .update(integrationItemLinks)
        .set({ lastIssue: error instanceof Error ? error.message : "Could not add the product to the shop.", updatedAt: new Date() })
        .where(eq(integrationItemLinks.id, link.id));
      return "issue";
    }
  }
  if (!listing) return "unchanged";

  const patch: Parameters<typeof updateShopProduct>[1] = {};
  if (stock != null && listing.trackInventory) {
    const online = roundStock(Math.max(0, stock - (await reservedUnits(integrationId, listing))));
    if (online !== listing.onlineStock) patch.onlineStock = online;
    if (options.stockTo === "BOTH" && stock !== listing.offlineStock) patch.offlineStock = stock;
  }
  const pricePatch: Parameters<typeof updateShopProduct>[1] = {};
  if (price != null) {
    if (price !== listing.onlinePricePaise) pricePatch.onlinePricePaise = price;
    if (options.priceChannels === "BOTH" && price !== listing.offlinePricePaise) pricePatch.offlinePricePaise = price;
    // A first price puts the product on sale, as when the owner sets it (loose goods start without one).
    if (listing.onlinePricePaise == null && listing.offlinePricePaise == null) {
      pricePatch.onlineSaleEnabled = true;
      if (options.priceChannels === "BOTH") pricePatch.offlineSaleEnabled = true;
    }
  }

  let changed_ = addedBack;
  if (Object.keys(patch).length + Object.keys(pricePatch).length > 0) {
    try {
      await updateShopProduct(listing.id, { ...patch, ...pricePatch }, owner);
      changed_ = true;
    } catch (error) {
      // Usually the price is above the verified MRP: keep the stock, report the price.
      if (error instanceof AppError && Object.keys(pricePatch).length > 0) {
        issues.push(`Price ${rupees(price!)} not applied: ${error.message}`);
        if (Object.keys(patch).length > 0) {
          await updateShopProduct(listing.id, patch, owner);
          changed_ = true;
        }
      } else {
        throw error;
      }
    }
  }
  if (options.tax && changed.tax && (item.hsn || item.gstRateBp != null)) {
    const hsn = item.hsn ?? listing.hsnCode;
    const rate = item.gstRateBp ?? listing.gstRateBp;
    if (hsn !== listing.hsnCode || rate !== listing.gstRateBp) {
      await db.update(shopProducts).set({ hsnCode: hsn, gstRateBp: rate, updatedAt: new Date() }).where(eq(shopProducts.id, listing.id));
      changed_ = true;
    }
  }
  // The purchase / wholesale cost: the shop's private books only (owner 30-Nov-2026, Q6: never customers).
  if (options.cost && changed.cost && item.costPaise != null && item.costPaise > 0) {
    await upsertRow(db, invProductSettings, {
      keys: [invProductSettings.shopProductId],
      values: { shopProductId: listing.id, shopId: shop.id, softwareCostPaise: item.costPaise, softwareCostAt: new Date() },
      set: { softwareCostPaise: item.costPaise, softwareCostAt: new Date(), updatedAt: new Date() },
    });
    changed_ = true;
  }
  await db.update(shopProducts).set({ externalSyncedAt: new Date() }).where(eq(shopProducts.id, listing.id));
  await db
    .update(integrationItemLinks)
    .set({
      shopProductId: listing.id,
      lastAppliedAt: new Date(),
      lastIssue: issues.length ? issues.join(" ") : null,
      lastNote: notes.length ? notes.join(" ") : null,
      updatedAt: new Date(),
    })
    .where(eq(integrationItemLinks.id, link.id));
  if (issues.length) return "issue";
  return changed_ ? "applied" : "unchanged";
}

const COMPARED: (keyof CanonicalItem)[] = ["name", "sku", "barcode", "unit", "stock", "pricePaise", "mrpPaise", "costPaise", "hsn", "gstRateBp", "cessBp"];

function sameItem(before: Record<string, unknown> | undefined, after: CanonicalItem): boolean {
  if (!before) return false;
  return COMPARED.every((k) => (before[k] ?? null) === (after[k] ?? null));
}

async function lastSeenOf(integrationId: string): Promise<Map<string, Record<string, unknown>>> {
  const rows = await db
    .select({ externalId: integrationItemLinks.externalId, lastSeen: integrationItemLinks.lastSeen })
    .from(integrationItemLinks)
    .where(eq(integrationItemLinks.integrationId, integrationId));
  return new Map(rows.map((r) => [r.externalId, r.lastSeen]));
}

/**
 * Owner 30-Nov-2026: GoKesari never sets a price the software does not give — the owner is told
 * instead. At most one notice a day per connection; the items are on the match-items screen.
 */
async function notifyPriceNeeded(integration: ShopIntegration, shop: { id: string; ownerId: string }, count: number): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await notify({
    userId: shop.ownerId,
    type: NOTIFICATION_TYPES.INTEGRATION_PRICE_NEEDED,
    vars: { count: String(count) },
    actionUrl: `/shop/settings/integrations/mapping?shop=${shop.id}`,
    dedupeKey: `integration-price-needed:${integration.id}:${day}`,
  });
}

/** The category a new product from the software goes into: the shop's busiest category, else General. */
async function defaultCategoryOf(shopId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ categoryId: shopProductCategories.categoryId, n: sql<number>`(select count(*) from ${shopProducts} sp join ${products} p on p.id = sp.product_id where sp.shop_id = ${shopId} and sp.deleted_at is null and p.category_id = ${shopProductCategories.categoryId})` })
    .from(shopProductCategories)
    .where(eq(shopProductCategories.shopId, shopId))
    .orderBy(sql`2 DESC`)
    .limit(1);
  return row?.categoryId;
}

/**
 * Adds an item GoKesari does not have as a new product (PENDING_APPROVAL for the catalogue team, sold by
 * the shop at once, as an Excel upload does) and links it. Prices and stock follow in applyToListing.
 */
async function addAsNewProduct(shop: { id: string; ownerId: string }, link: IntegrationItemLink, item: CanonicalItem): Promise<IntegrationItemLink | null> {
  try {
    const { product, reusedExisting } = await createProductForShop(
      {
        shopId: shop.id,
        categoryId: (await defaultCategoryOf(shop.id)) ?? null,
        name: item.name,
        unit: unitFor({ unit: item.unit ?? undefined } as ImportFields),
        barcode: item.barcode ?? null,
        // autoMatch found nothing similar; an exact name in the category is reused, not duplicated.
        confirmDuplicate: true,
      },
      { id: shop.ownerId, role: "SHOP_OWNER" },
      true,
    );
    // The software counts this item's stock, so its new listing counts it too (D-173): without this the
    // listing starts as "in stock, no count" (rule uxAudit2026.stockSwitch) and the stock is never written.
    if (item.stock != null) {
      await db
        .update(shopProducts)
        .set({ trackInventory: true, updatedAt: new Date() })
        .where(and(eq(shopProducts.shopId, shop.id), eq(shopProducts.productId, product.id), isNull(shopProducts.deletedAt)));
    }
    if (!reusedExisting && (item.hsn || item.gstRateBp != null)) {
      await db.update(products).set({ hsnCode: item.hsn ?? null, gstRateBp: item.gstRateBp ?? null }).where(eq(products.id, product.id));
    }
    const [updated] = await db
      .update(integrationItemLinks)
      .set({ matchStatus: "MATCHED", matchMethod: "NAME", productId: product.id, lastIssue: null, updatedAt: new Date() })
      .where(eq(integrationItemLinks.id, link.id))
      .returning();
    return updated;
  } catch (error) {
    await db
      .update(integrationItemLinks)
      .set({ lastIssue: `Could not add it to GoKesari: ${error instanceof Error ? error.message : String(error)}`, updatedAt: new Date() })
      .where(eq(integrationItemLinks.id, link.id));
    return null;
  }
}

/** Products already linked to another item of this connection. */
async function linkedProductIds(integrationId: string, exceptLinkId: string): Promise<string[]> {
  const rows = await db
    .select({ productId: integrationItemLinks.productId })
    .from(integrationItemLinks)
    .where(and(eq(integrationItemLinks.integrationId, integrationId), ne(integrationItemLinks.id, exceptLinkId), isNotNull(integrationItemLinks.productId)));
  return [...new Set(rows.map((r) => r.productId!))];
}

/** Records, matches and applies a batch of items from the shop's software. */
export async function applyPulledItems(integration: ShopIntegration, rawItems: unknown[]): Promise<PullSummary> {
  const summary: PullSummary = { seen: 0, invalid: 0, matched: 0, suggested: 0, unmatched: 0, ignored: 0, applied: 0, unchanged: 0, issues: 0, created: 0 };
  const [shop] = await db.select({ id: shops.id, ownerId: shops.ownerId }).from(shops).where(eq(shops.id, integration.shopId));
  if (!shop) return summary;
  const options = pullOptions(integration.config);
  const previous = await lastSeenOf(integration.id);
  // Products the shop deleted on GoKesari (no live listing left): an unchanged item still gets its
  // "You deleted this product" note the first time (D-174), so it is not skipped as "nothing to do".
  const deletedRows = await db
    .select({ productId: shopProducts.productId })
    .from(shopProducts)
    .where(
      and(
        eq(shopProducts.shopId, shop.id),
        sql`${shopProducts.deletedAt} is not null`,
        sql`not exists (select 1 from ${shopProducts} live where live.shop_id = ${shopProducts.shopId} and live.product_id = ${shopProducts.productId} and live.deleted_at is null)`,
      ),
    );
  const deletedProducts = new Set(deletedRows.map((r) => r.productId));
  const counters = { priceNeeded: 0 };
  for (const raw of rawItems) {
    const parsed = canonicalItem.safeParse(raw);
    if (!parsed.success) {
      summary.invalid += 1;
      continue;
    }
    const item = parsed.data;
    summary.seen += 1;
    const values = {
      integrationId: integration.id,
      shopId: shop.id,
      externalId: item.externalId,
      externalName: item.name,
      externalSku: item.sku ?? null,
      externalBarcode: item.barcode ?? null,
      externalUnit: item.unit ?? null,
      lastSeen: item as unknown as Record<string, unknown>,
    };
    const link = await upsertRow(db, integrationItemLinks, {
      keys: [integrationItemLinks.integrationId, integrationItemLinks.externalId],
      values,
      set: {
        externalName: item.name,
        externalSku: item.sku ?? null,
        externalBarcode: item.barcode ?? null,
        externalUnit: item.unit ?? null,
        lastSeen: item as unknown as Record<string, unknown>,
        lastSeenAt: new Date(),
        updatedAt: new Date(),
      },
    });
    let current = link;
    // Same values as last time, already applied without a problem: nothing to do (Tally sends the whole list).
    const deletedNotNoted = link.productId != null && deletedProducts.has(link.productId) && link.lastNote !== DELETED_NOTE;
    if (link.matchStatus === "MATCHED" && link.lastAppliedAt && !link.lastIssue && !deletedNotNoted && sameItem(previous.get(item.externalId), item)) {
      summary.matched += 1;
      summary.unchanged += 1;
      continue;
    }
    if ((link.matchStatus === "UNMATCHED" || link.matchStatus === "SUGGESTED") && link.matchMethod !== "MANUAL") {
      // Petpooja: each menu line (an item or one of its variations) is its own product, never another line's.
      const excludeProductIds = adapterFor(integration.provider).oneProductPerItem ? await linkedProductIds(integration.id, link.id) : undefined;
      const match = await autoMatch(shop.id, item, { excludeProductIds });
      [current] = await db
        .update(integrationItemLinks)
        .set({ matchStatus: match.status, matchMethod: match.method, productId: match.productId, suggestions: match.suggestions, updatedAt: new Date() })
        .where(eq(integrationItemLinks.id, link.id))
        .returning();
    }
    if (current.matchStatus === "IGNORED") {
      summary.ignored += 1;
      continue;
    }
    // Q4 (owner 30-Nov-2026): an item with no similar GoKesari product at all is added as a new one.
    if (current.matchStatus === "UNMATCHED" && options.addNew && current.matchMethod !== "MANUAL") {
      const created = await addAsNewProduct(shop, current, item);
      if (created) {
        current = created;
        summary.created += 1;
      }
    }
    if (current.matchStatus !== "MATCHED") {
      summary[current.matchStatus === "SUGGESTED" ? "suggested" : "unmatched"] += 1;
      continue;
    }
    summary.matched += 1;
    try {
      const outcome = await applyToListing(integration.id, shop, current, item, options, previous.get(item.externalId), counters);
      summary[outcome === "issue" ? "issues" : outcome] += 1;
    } catch (error) {
      summary.issues += 1;
      await db
        .update(integrationItemLinks)
        .set({ lastIssue: error instanceof Error ? error.message : String(error), updatedAt: new Date() })
        .where(eq(integrationItemLinks.id, current.id));
    }
  }
  summary.priceNeeded = counters.priceNeeded;
  if (counters.priceNeeded > 0) await notifyPriceNeeded(integration, shop, counters.priceNeeded);
  const needsOwner = summary.suggested + summary.unmatched;
  await logSync(integration, {
    level: summary.issues > 0 ? "WARN" : "INFO",
    event: "pull.applied",
    message:
      `Items read: ${summary.seen}. Updated: ${summary.applied}, no change: ${summary.unchanged}` +
      (summary.created ? `, ${summary.created} added to GoKesari as new products` : "") +
      (counters.priceNeeded ? `, ${counters.priceNeeded} need a price from you` : "") +
      (needsOwner ? `, ${needsOwner} need matching` : "") +
      (summary.issues ? `, ${summary.issues} with a problem` : "") +
      ".",
    detail: summary as unknown as Record<string, unknown>,
  });
  return summary;
}

/** Applies a link's last-seen values now (after the owner matches it by hand). */
export async function applyLinkNow(integration: ShopIntegration, linkId: string): Promise<"applied" | "unchanged" | "issue" | "skipped"> {
  const link = await db.query.integrationItemLinks.findFirst({
    where: and(eq(integrationItemLinks.id, linkId), eq(integrationItemLinks.integrationId, integration.id)),
  });
  if (!link || link.matchStatus !== "MATCHED") return "skipped";
  const parsed = canonicalItem.safeParse(link.lastSeen);
  if (!parsed.success) return "skipped";
  const [shop] = await db.select({ id: shops.id, ownerId: shops.ownerId }).from(shops).where(eq(shops.id, integration.shopId));
  if (!shop) return "skipped";
  try {
    return await applyToListing(integration.id, shop, link, parsed.data, pullOptions(integration.config));
  } catch (error) {
    await db
      .update(integrationItemLinks)
      .set({ lastIssue: error instanceof Error ? error.message : String(error), updatedAt: new Date() })
      .where(eq(integrationItemLinks.id, link.id));
    return "issue";
  }
}

/** Runs automatic matching again on every item not matched by hand (after products are added to GoKesari). */
export async function rematchLinks(integration: ShopIntegration): Promise<{ checked: number; matched: number; suggested: number }> {
  const links = await db
    .select()
    .from(integrationItemLinks)
    .where(and(eq(integrationItemLinks.integrationId, integration.id), inArray(integrationItemLinks.matchStatus, ["UNMATCHED", "SUGGESTED"])));
  const out = { checked: 0, matched: 0, suggested: 0 };
  for (const link of links) {
    if (link.matchMethod === "MANUAL") continue;
    const parsed = canonicalItem.safeParse(link.lastSeen);
    if (!parsed.success) continue;
    out.checked += 1;
    const match = await autoMatch(integration.shopId, parsed.data);
    await db
      .update(integrationItemLinks)
      .set({ matchStatus: match.status, matchMethod: match.method, productId: match.productId, suggestions: match.suggestions, updatedAt: new Date() })
      .where(eq(integrationItemLinks.id, link.id));
    if (match.status === "MATCHED") {
      out.matched += 1;
      await applyLinkNow(integration, link.id);
    } else if (match.status === "SUGGESTED") out.suggested += 1;
  }
  return out;
}
