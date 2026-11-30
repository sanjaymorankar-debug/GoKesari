/**
 * My products: two owner tools that work on a shop's own listings
 * (docs/made-in-india-filter-2026-11, owner 30-Nov-2026).
 *
 *  - setListingOrigin: the shop sets the country of origin of a product it sells, so its
 *    Made in India goods show in the search filter. The catalogue product is shared, so a
 *    shop may change it only when the field is still empty, when the shop owner created the
 *    product, or when no other shop sells it; otherwise only catalogue staff change it.
 *  - matchInShopPrices: the in-shop price becomes the online price (and in-shop selling is
 *    switched on) for the chosen listings, one at a time or all at once.
 */
import { and, eq, inArray, isNull, ne } from "drizzle-orm";

import { AppError, forbidden, notFound, validationFailed } from "@/lib/errors";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { db } from "@/server/db";
import { products, shopProducts, shops } from "@/server/db/schema";
import { normalizeCountry } from "@/server/pmd/normalize/attributes";

import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { updateShopProduct } from "./catalogue";
import { assertCanManageShopCategories } from "./product-categories";

type Actor = { id: string; role: "SHOP_OWNER" | "OPERATOR" | "ADMIN" };

export const ORIGIN_MAX_LENGTH = 60;

export async function setListingOrigin(
  shopId: string,
  shopProductId: string,
  countryOfOrigin: string | null,
  actor: Actor,
): Promise<{ productId: string; countryOfOrigin: string | null }> {
  await assertCanManageShopCategories(shopId, actor as never);
  const raw = countryOfOrigin?.trim() ?? "";
  if (raw.length > ORIGIN_MAX_LENGTH) throw validationFailed(`Country of origin: up to ${ORIGIN_MAX_LENGTH} characters.`);
  const next = raw ? (normalizeCountry(raw)?.name ?? null) : null;
  if (raw && !next) throw validationFailed("Enter the country name, for example India.");

  return db.transaction(async (tx) => {
    const [listing] = await tx
      .select({ productId: shopProducts.productId })
      .from(shopProducts)
      .where(and(eq(shopProducts.id, shopProductId), eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)));
    if (!listing) throw notFound("Product");
    const [product] = await tx
      .select({ id: products.id, createdBy: products.createdBy, countryOfOrigin: products.countryOfOrigin })
      .from(products)
      .where(and(eq(products.id, listing.productId), isNull(products.deletedAt)))
      .for("update");
    if (!product) throw notFound("Product");

    const current = product.countryOfOrigin?.trim() || null;
    if (current === next) return { productId: product.id, countryOfOrigin: current };

    if (!can(actor.role, PERMISSIONS.PRODUCT_MANAGE) && current && product.createdBy !== actor.id) {
      const [other] = await tx
        .select({ id: shopProducts.id })
        .from(shopProducts)
        .innerJoin(shops, eq(shops.id, shopProducts.shopId))
        .where(
          and(
            eq(shopProducts.productId, product.id),
            ne(shopProducts.shopId, shopId),
            isNull(shopProducts.deletedAt),
            isNull(shops.deletedAt),
          ),
        )
        .limit(1);
      if (other) {
        throw forbidden(
          `Other shops sell this product too and its country of origin is already ${current}. Ask GoKesari support to change it.`,
        );
      }
    }

    await tx.update(products).set({ countryOfOrigin: next }).where(eq(products.id, product.id));
    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.PRODUCT_ORIGIN_CHANGED,
        entityType: "product",
        entityId: product.id,
        previousValue: { countryOfOrigin: current },
        newValue: { countryOfOrigin: next, shopId, shopProductId },
      },
      tx,
    );
    return { productId: product.id, countryOfOrigin: next };
  });
}

export interface MatchPricesResult {
  matched: number;
  /** Already the same, or no online price to copy. */
  unchanged: number;
  errors: { shopProductId: string; message: string }[];
}

export async function matchInShopPrices(shopId: string, shopProductIds: string[], actor: Actor): Promise<MatchPricesResult> {
  await assertCanManageShopCategories(shopId, actor as never);
  const ids = [...new Set(shopProductIds)];
  const rows = ids.length
    ? await db
        .select({
          id: shopProducts.id,
          online: shopProducts.onlinePricePaise,
          offline: shopProducts.offlinePricePaise,
          offlineOn: shopProducts.offlineSaleEnabled,
        })
        .from(shopProducts)
        .where(and(inArray(shopProducts.id, ids), eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)))
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const result: MatchPricesResult = { matched: 0, unchanged: 0, errors: [] };
  const changed: { shopProductId: string; from: number | null; to: number }[] = [];

  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      result.errors.push({ shopProductId: id, message: "This product is not in your shop." });
      continue;
    }
    if (row.online == null || (row.offline === row.online && row.offlineOn)) {
      result.unchanged++;
      continue;
    }
    try {
      await updateShopProduct(id, { offlinePricePaise: row.online, offlineSaleEnabled: true }, actor);
      result.matched++;
      changed.push({ shopProductId: id, from: row.offline, to: row.online });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      result.errors.push({ shopProductId: id, message: error.message });
    }
  }

  if (changed.length) {
    await recordAudit({
      actorId: actor.id,
      actorRole: actor.role,
      action: AUDIT_ACTIONS.SHOP_PRICES_MATCHED,
      entityType: "shop",
      entityId: shopId,
      newValue: { count: changed.length, listings: changed.slice(0, 200) },
    });
  }
  return result;
}

