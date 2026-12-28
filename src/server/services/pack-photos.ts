/**
 * A pack's own photo (owner, 24-Dec-2026): a pack may name which of the listing's photos customers
 * see while it is picked — the 500 g jar for 500 g, the 100 g pouch for 100 g, the Lavender pack
 * for Lavender. The pack stores the photo's number (1 = first); this fills in its address from the
 * gallery the product page shows (galleryFor: the listing's own approved photos, else the product's),
 * in the same order. A number past the last photo is left out, so the card keeps the main photo.
 */
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import type { PackOption } from "@/lib/pack-options";
import { db } from "@/server/db";
import { productImages } from "@/server/db/schema";

interface WithPacks {
  shopProductId: string;
  productId: string;
  packOptions?: PackOption[] | null;
}

export async function withPackPhotos<T extends WithPacks>(rows: T[]): Promise<T[]> {
  const wanted = rows.filter((r) => r.packOptions?.some((p) => p.photo));
  if (wanted.length === 0) return rows;
  const images = await db
    .select({ productId: productImages.productId, shopProductId: productImages.shopProductId, url: productImages.url })
    .from(productImages)
    .where(
      and(
        inArray(productImages.productId, [...new Set(wanted.map((r) => r.productId))]),
        eq(productImages.moderationStatus, "APPROVED"),
        or(isNull(productImages.shopProductId), inArray(productImages.shopProductId, wanted.map((r) => r.shopProductId))),
      ),
    )
    // The order listImages() uses: primary first, then the photo order.
    .orderBy(sql`${productImages.isPrimary} DESC`, asc(productImages.sortOrder), asc(productImages.createdAt));
  return rows.map((row) => {
    if (!row.packOptions?.some((p) => p.photo)) return row;
    const own = images.filter((i) => i.shopProductId === row.shopProductId);
    const gallery = own.length > 0 ? own : images.filter((i) => i.shopProductId == null && i.productId === row.productId);
    return {
      ...row,
      packOptions: row.packOptions.map((p) => {
        const url = p.photo ? gallery[p.photo - 1]?.url : undefined;
        return url ? { ...p, imageUrl: url } : p;
      }),
    };
  });
}
