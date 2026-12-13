/**
 * Shop gallery: a shop's own photos shown on its public page (event work,
 * garments, shop front). Photos belong to one shop; every call is scoped by
 * shopId so one shop can never read or remove another shop's photos.
 */
import { and, asc, count, eq } from "drizzle-orm";

import { validationFailed, notFound } from "@/lib/errors";
import { db } from "@/server/db";
import { shopGalleryPhotos, type ShopGalleryPhoto } from "@/server/db/schema";

export const MAX_GALLERY_PHOTOS = 40;

export async function listGalleryPhotos(shopId: string): Promise<ShopGalleryPhoto[]> {
  return db
    .select()
    .from(shopGalleryPhotos)
    .where(eq(shopGalleryPhotos.shopId, shopId))
    .orderBy(asc(shopGalleryPhotos.sortOrder), asc(shopGalleryPhotos.createdAt));
}

export async function addGalleryPhoto(
  shopId: string,
  input: { url: string; caption?: string | null; createdBy: string },
): Promise<ShopGalleryPhoto> {
  const [{ n }] = await db.select({ n: count() }).from(shopGalleryPhotos).where(eq(shopGalleryPhotos.shopId, shopId));
  if (Number(n) >= MAX_GALLERY_PHOTOS) {
    throw validationFailed(`A shop gallery holds up to ${MAX_GALLERY_PHOTOS} photos. Remove one first.`);
  }
  const [row] = await db
    .insert(shopGalleryPhotos)
    .values({
      shopId,
      url: input.url,
      caption: input.caption?.trim().slice(0, 120) || null,
      sortOrder: Number(n) + 1,
      createdBy: input.createdBy,
    })
    .returning();
  return row;
}

export async function removeGalleryPhoto(shopId: string, photoId: string): Promise<void> {
  const rows = await db
    .delete(shopGalleryPhotos)
    .where(and(eq(shopGalleryPhotos.id, photoId), eq(shopGalleryPhotos.shopId, shopId)))
    .returning({ id: shopGalleryPhotos.id });
  if (rows.length === 0) throw notFound("Photo");
}
