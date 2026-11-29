/**
 * docs/ux-audit-2026-11 (B, "Existing shops"): Seller Central home tells the owner how many of
 * their items customers cannot see — stock 0, or no price — and lets them mark the stock-0 ones
 * in stock with one tap. Nothing changes without that tap. The change is logged with the old
 * values, and "Undo" puts them back for 24 hours.
 */
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";

import { conflict } from "@/lib/errors";
import { db } from "@/server/db";
import { auditLogs, shopProducts } from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { assertCanManageShopCategories } from "@/server/services/product-categories";
import type { SetupActor } from "@/server/services/shop-product-setup";

const UNDO_HOURS = 24;

const hiddenByStock = sql`${shopProducts.isActive} AND ${shopProducts.deletedAt} IS NULL AND NOT ${shopProducts.ownerPaused}
  AND ${shopProducts.trackInventory} AND ${shopProducts.onlineStock} <= 0
  AND (${shopProducts.onlinePricePaise} IS NOT NULL OR ${shopProducts.offlinePricePaise} IS NOT NULL)`;
const needsPrice = sql`${shopProducts.isActive} AND ${shopProducts.deletedAt} IS NULL AND NOT ${shopProducts.ownerPaused}
  AND ${shopProducts.onlinePricePaise} IS NULL AND ${shopProducts.offlinePricePaise} IS NULL`;

export async function hiddenItemCounts(shopId: string): Promise<{ stockZero: number; needsPrice: number; canUndo: boolean }> {
  const [row] = await db
    .select({
      stockZero: sql<number>`count(*) filter (where ${hiddenByStock})::int`,
      needsPrice: sql<number>`count(*) filter (where ${needsPrice})::int`,
    })
    .from(shopProducts)
    .where(eq(shopProducts.shopId, shopId));
  return { stockZero: Number(row?.stockZero ?? 0), needsPrice: Number(row?.needsPrice ?? 0), canUndo: (await lastMark(shopId)) != null };
}

async function lastMark(shopId: string) {
  const [last] = await db
    .select({ id: auditLogs.id, action: auditLogs.action, previousValue: auditLogs.previousValue, createdAt: auditLogs.createdAt })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.entityType, "shop"),
        eq(auditLogs.entityId, shopId),
        inArray(auditLogs.action, [AUDIT_ACTIONS.SHOP_PRODUCT_MARKED_IN_STOCK, AUDIT_ACTIONS.SHOP_PRODUCT_MARK_IN_STOCK_UNDONE]),
        gt(auditLogs.createdAt, sql`now() - make_interval(hours => ${UNDO_HOURS})`),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(1);
  return last && last.action === AUDIT_ACTIONS.SHOP_PRODUCT_MARKED_IN_STOCK ? last : null;
}

/**
 * Marks the shop's stock-0 items (all, or the given ones) in stock: quantity no longer
 * tracked, available. Prices are not touched.
 */
export async function markHiddenItemsInStock(shopId: string, actor: SetupActor, ids?: readonly string[]): Promise<{ marked: number }> {
  await assertCanManageShopCategories(shopId, actor);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: shopProducts.id, trackInventory: shopProducts.trackInventory, isAvailable: shopProducts.isAvailable, onlineStock: shopProducts.onlineStock, stockPending: shopProducts.stockPending })
      .from(shopProducts)
      .where(and(eq(shopProducts.shopId, shopId), hiddenByStock, ids && ids.length ? inArray(shopProducts.id, [...ids]) : undefined))
      .limit(5000);
    if (rows.length === 0) return { marked: 0 };
    await tx
      .update(shopProducts)
      .set({ trackInventory: false, isAvailable: true, stockPending: false, updatedAt: new Date() })
      .where(and(eq(shopProducts.shopId, shopId), inArray(shopProducts.id, rows.map((r) => r.id))));
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.SHOP_PRODUCT_MARKED_IN_STOCK,
        entityType: "shop",
        entityId: shopId,
        previousValue: { rows },
        newValue: { marked: rows.length, path: "seller_home" },
      },
      tx,
    );
    return { marked: rows.length };
  });
}

/** Puts back what the last "mark in stock" changed, within 24 hours. */
export async function undoMarkInStock(shopId: string, actor: SetupActor): Promise<{ restored: number }> {
  await assertCanManageShopCategories(shopId, actor);
  const last = await lastMark(shopId);
  const rows = ((last?.previousValue as { rows?: { id: string; trackInventory: boolean; isAvailable: boolean; stockPending: boolean }[] } | null)?.rows ?? []);
  if (!last || rows.length === 0) throw conflict("There is nothing to undo.");
  return db.transaction(async (tx) => {
    for (const r of rows) {
      await tx
        .update(shopProducts)
        .set({ trackInventory: r.trackInventory, isAvailable: r.isAvailable, stockPending: r.stockPending, updatedAt: new Date() })
        .where(and(eq(shopProducts.id, r.id), eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)));
    }
    await recordAudit(
      { actorId: actor.id, actorRole: actor.role, action: AUDIT_ACTIONS.SHOP_PRODUCT_MARK_IN_STOCK_UNDONE, entityType: "shop", entityId: shopId, newValue: { restored: rows.length } },
      tx,
    );
    return { restored: rows.length };
  });
}
