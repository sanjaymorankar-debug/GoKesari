/**
 * Pack sizes on a food listing (docs/food-pack-sizes-2026-12, owner 02-Dec-2026): the one writer of
 * shop_products.pack_options. It keeps the listing's summary columns in step with the packs
 * (packSummary): the lowest set price stands for the listing, it is on sale while a pack is priced,
 * available while a pack is in stock, and its stock is not counted — food shops mark each pack
 * In stock or Out of stock instead.
 */
import { and, eq, isNull } from "drizzle-orm";

import { notFound, validationFailed } from "@/lib/errors";
import { MAX_PACKS, normalisePacks, packLabelFor, packSizeOf, packSummary, type PackOption, type PackUnit } from "@/lib/pack-options";
import { MAX_PRICE_PAISE } from "@/lib/price-rules";
import { db, type DbClient } from "@/server/db";
import { shopProducts, shops } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { assertCanManageShopCategories } from "./product-categories";
import { shopSellsFood } from "./seller-verification";

export interface PackInput {
  /** The size in `unit` (grams when it is left out). */
  grams: number;
  unit?: PackUnit;
  pricePaise: number | null;
  mrpPaise?: number | null;
  inStock: boolean;
}

/** Checks the owner's packs; returns them stored-ready (lightest first) or throws a plain message. */
export function packsFromInput(input: PackInput[]): PackOption[] {
  if (input.length === 0) throw validationFailed("Choose at least one pack size.");
  if (input.length > MAX_PACKS) throw validationFailed(`At most ${MAX_PACKS} pack sizes.`);
  const seen = new Set<number>();
  const out: PackOption[] = [];
  const unit = input[0].unit ?? "g";
  for (const p of input) {
    if ((p.unit ?? "g") !== unit) throw validationFailed("All packs of a product must be weights, or all volumes, or all pieces.");
    if (!Number.isInteger(p.grams) || p.grams <= 0 || p.grams > 100_000) throw validationFailed("A pack size must be a whole number of grams, ml or pieces.");
    if (seen.has(p.grams)) throw validationFailed(`${packLabelFor(p.grams, unit)} is listed twice.`);
    seen.add(p.grams);
    if (p.pricePaise != null && (!Number.isInteger(p.pricePaise) || p.pricePaise <= 0 || p.pricePaise > MAX_PRICE_PAISE)) {
      throw validationFailed(`The ${packLabelFor(p.grams, unit)} price must be more than ₹0.`);
    }
    if (p.mrpPaise != null && (!Number.isInteger(p.mrpPaise) || p.mrpPaise <= 0 || p.mrpPaise > MAX_PRICE_PAISE)) {
      throw validationFailed(`The ${packLabelFor(p.grams, unit)} MRP must be more than ₹0.`);
    }
    if (p.mrpPaise != null && p.pricePaise != null && p.pricePaise > p.mrpPaise) {
      throw validationFailed(`The ${packLabelFor(p.grams, unit)} price is above its MRP.`);
    }
    out.push({ ...packSizeOf(p.grams, unit), pricePaise: p.pricePaise, ...(p.mrpPaise ? { mrpPaise: p.mrpPaise } : {}), inStock: p.inStock });
  }
  return out.sort((a, b) => a.grams - b.grams);
}

/** Writes the packs (null = sell as an ordinary listing again) and the summary columns. No permission check. */
export async function applyListingPacks(shopProductId: string, packs: PackOption[] | null, client: DbClient = db): Promise<void> {
  if (!packs) {
    await client
      .update(shopProducts)
      .set({ packOptions: null, isAvailable: true, updatedAt: new Date() })
      .where(eq(shopProducts.id, shopProductId));
    return;
  }
  const summary = packSummary(packs);
  await client
    .update(shopProducts)
    .set({
      packOptions: packs,
      onlinePricePaise: summary.pricePaise,
      offlinePricePaise: summary.pricePaise,
      onlineSaleEnabled: summary.saleEnabled,
      offlineSaleEnabled: summary.saleEnabled,
      isAvailable: summary.isAvailable,
      // In stock / Out of stock per pack: the quantity is not counted.
      trackInventory: false,
      stockPending: false,
      updatedAt: new Date(),
    })
    .where(eq(shopProducts.id, shopProductId));
}

/** The shop owner (or staff / admin) sets a listing's packs: prices, In stock flags, or packs off. */
export async function setListingPacks(
  shopId: string,
  shopProductId: string,
  input: PackInput[] | null,
  actor: { id: string; role: string },
): Promise<PackOption[] | null> {
  await assertCanManageShopCategories(shopId, actor as never);
  const [row] = await db
    .select({ sp: shopProducts, shop: shops })
    .from(shopProducts)
    .innerJoin(shops, eq(shops.id, shopProducts.shopId))
    .where(and(eq(shopProducts.id, shopProductId), eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)))
    .limit(1);
  if (!row) throw notFound("Product");
  const packs = input ? packsFromInput(input) : null;
  if (packs && !normalisePacks(row.sp.packOptions) && !(await shopSellsFood(row.shop))) {
    throw validationFailed("Pack sizes are for food shops.");
  }
  await db.transaction(async (tx) => {
    await applyListingPacks(shopProductId, packs, tx);
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role as never,
        action: AUDIT_ACTIONS.PRODUCT_PRICE_CHANGED,
        entityType: "shop_product",
        entityId: shopProductId,
        previousValue: { packOptions: row.sp.packOptions ?? null },
        newValue: { packOptions: packs, via: "pack_sizes" },
      },
      tx,
    );
  });
  return packs;
}
