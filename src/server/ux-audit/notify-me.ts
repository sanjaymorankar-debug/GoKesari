/**
 * docs/ux-audit-2026-11 (A1 / A2): "Notify me".
 *
 * A signed-in customer asks to hear when a shop that is still setting up (below the
 * visible-items threshold) is listed, or when an out-of-stock item is back. The hourly
 * sweep sends one in-app notification per request and closes it. Requests older than
 * 90 days are closed without a notice.
 */
import { and, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";

import { notFound, validationFailed } from "@/lib/errors";
import { db } from "@/server/db";
import { notifyRequests, products, shopProducts, shops } from "@/server/db/schema";
import { NOTIFICATION_TYPES, notify } from "@/server/services/notifications";
import { uxAuditFlags } from "./flags";
import { buyableItemCounts } from "./visibility";

const MAX_AGE_DAYS = 90;

/** Unknown and unapproved shops get the same 404, so the answer does not reveal which shops exist. */
async function requireOpenShop(shopId: string): Promise<void> {
  const [row] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.status, "APPROVED"), isNull(shops.deletedAt)))
    .limit(1);
  if (!row) throw notFound("Shop");
}

/** Stock is not checked: an out-of-stock item is what the customer is asking about. */
async function requireListedItem(shopProductId: string): Promise<void> {
  const [row] = await db
    .select({ id: shopProducts.id })
    .from(shopProducts)
    .innerJoin(shops, eq(shops.id, shopProducts.shopId))
    .where(
      and(
        eq(shopProducts.id, shopProductId),
        eq(shopProducts.isActive, true),
        isNull(shopProducts.deletedAt),
        eq(shops.status, "APPROVED"),
        isNull(shops.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Product");
}

export async function requestNotify(userId: string, target: { shopId?: string; shopProductId?: string }): Promise<{ saved: boolean }> {
  const { shopId, shopProductId } = target;
  if (Boolean(shopId) === Boolean(shopProductId)) throw validationFailed("Choose a shop or an item.");
  if (shopId) await requireOpenShop(shopId);
  else await requireListedItem(shopProductId!);
  const rows = await db
    .insert(notifyRequests)
    .values({ userId, shopId: shopId ?? null, shopProductId: shopProductId ?? null })
    .onConflictDoNothing()
    .returning({ id: notifyRequests.id });
  return { saved: rows.length > 0 };
}

/** Sends the notices that are due. Returns how many were sent. */
export async function sweepNotifyRequests(): Promise<{ shops: number; items: number; expired: number }> {
  const ux = await uxAuditFlags();
  const expired = await db
    .update(notifyRequests)
    .set({ notifiedAt: new Date() })
    .where(and(isNull(notifyRequests.notifiedAt), lt(notifyRequests.createdAt, sql`now() - make_interval(days => ${MAX_AGE_DAYS})`)))
    .returning({ id: notifyRequests.id });

  // Shops: listed once they reach the threshold.
  const shopRows = await db
    .select({ id: notifyRequests.id, userId: notifyRequests.userId, shopId: shops.id, name: shops.name, slug: shops.slug })
    .from(notifyRequests)
    .innerJoin(shops, eq(shops.id, notifyRequests.shopId))
    .where(and(isNull(notifyRequests.notifiedAt), isNotNull(notifyRequests.shopId), eq(shops.status, "APPROVED"), isNull(shops.deletedAt)))
    .limit(500);
  const counts = await buyableItemCounts([...new Set(shopRows.map((r) => r.shopId))]);
  let sentShops = 0;
  for (const r of shopRows) {
    if ((counts.get(r.shopId) ?? 0) < ux.minVisibleItems) continue;
    await notify({ userId: r.userId, type: NOTIFICATION_TYPES.NOTIFY_SHOP_READY, vars: { shopName: r.name }, actionUrl: `/shops/${r.slug}`, dedupeKey: `notify.shop:${r.id}` });
    await db.update(notifyRequests).set({ notifiedAt: new Date() }).where(eq(notifyRequests.id, r.id));
    sentShops += 1;
  }

  // Items: back once a customer can add them again.
  const itemRows = await db
    .select({ id: notifyRequests.id, userId: notifyRequests.userId, productName: products.name, shopName: shops.name, slug: shops.slug })
    .from(notifyRequests)
    .innerJoin(shopProducts, eq(shopProducts.id, notifyRequests.shopProductId))
    .innerJoin(products, eq(products.id, shopProducts.productId))
    .innerJoin(shops, eq(shops.id, shopProducts.shopId))
    .where(
      and(
        isNull(notifyRequests.notifiedAt),
        isNotNull(notifyRequests.shopProductId),
        sql`${shopProducts.isActive} AND ${shopProducts.deletedAt} IS NULL AND NOT ${shopProducts.ownerPaused} AND ${shopProducts.isAvailable}
          AND ${shopProducts.onlineSaleEnabled} AND ${shopProducts.onlinePricePaise} > 0
          AND (NOT ${shopProducts.trackInventory} OR ${shopProducts.onlineStock} > 0)`,
      ),
    )
    .limit(500);
  for (const r of itemRows) {
    await notify({ userId: r.userId, type: NOTIFICATION_TYPES.NOTIFY_ITEM_BACK, vars: { productName: r.productName, shopName: r.shopName }, actionUrl: `/shops/${r.slug}`, dedupeKey: `notify.item:${r.id}` });
    await db.update(notifyRequests).set({ notifiedAt: new Date() }).where(eq(notifyRequests.id, r.id));
  }
  return { shops: sentShops, items: itemRows.length, expired: expired.length };
}
