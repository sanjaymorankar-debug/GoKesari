/**
 * docs/ux-audit-2026-11 (A1): a shop is listed in Shops near you, category pages
 * and search only when a customer can add at least `minVisibleItems` of its items
 * (rule uxAudit2026). Below that it shows under "Coming soon"; its own page and QR
 * code keep working.
 *
 * "An item a customer can add" is the storefront's own rule (catalogue.ts
 * storefrontLive): active, not paused, priced, on sale and in stock (or stock not
 * tracked), and its master product active.
 */
import { inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";

import { db } from "@/server/db";
import { shopProducts } from "@/server/db/schema";

export async function buyableItemCounts(shopIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (shopIds.length === 0) return out;
  const rows = await db
    .select({ shopId: shopProducts.shopId, n: sql<number>`count(*)::int` })
    .from(shopProducts)
    .where(
      sql`${inArray(shopProducts.shopId, [...shopIds])}
        AND ${shopProducts.isActive} AND ${shopProducts.deletedAt} IS NULL
        AND NOT ${shopProducts.ownerPaused}
        AND ${shopProducts.isAvailable}
        AND ${shopProducts.onlineSaleEnabled}
        AND ${shopProducts.onlinePricePaise} IS NOT NULL AND ${shopProducts.onlinePricePaise} > 0
        AND (NOT ${shopProducts.trackInventory} OR ${shopProducts.onlineStock} > 0)
        AND exists (select 1 from products p_v where p_v.id = ${shopProducts.productId} and p_v.is_active)`,
    )
    .groupBy(shopProducts.shopId);
  for (const r of rows) out.set(r.shopId, Number(r.n));
  return out;
}

/** Split shops into the listed ones and the "Coming soon" ones. With the switch off every shop is listed. */
export function splitByVisibility<T extends { itemCount?: number | null; comingSoon?: boolean }>(rows: readonly T[]): { listed: T[]; comingSoon: T[] } {
  const listed: T[] = [];
  const comingSoon: T[] = [];
  for (const r of rows) (r.comingSoon ? comingSoon : listed).push(r);
  return { listed, comingSoon };
}

/** The same count as a correlated subquery on a shop id column (for WHERE clauses). */
export function buyableItemCountSql(shopIdColumn: AnyColumn): SQL<number> {
  return sql<number>`(select count(*) from shop_products sp_v join products p_v on p_v.id = sp_v.product_id
    where sp_v.shop_id = ${shopIdColumn} and sp_v.is_active and sp_v.deleted_at is null and not sp_v.owner_paused
      and sp_v.is_available and sp_v.online_sale_enabled and sp_v.online_price_paise > 0
      and (not sp_v.track_inventory or sp_v.online_stock > 0) and p_v.is_active)`;
}
