/**
 * Shop gallery photos.
 *   POST   multipart form `file` (JPEG / PNG / WebP) + optional `caption` → adds a photo
 *   DELETE ?photoId=… → removes one photo of this shop
 * Same upload checks as every other image (real type from the bytes, size, pixels).
 */
import type { NextRequest } from "next/server";

import { validationFailed } from "@/lib/errors";
import { ok, route, type RouteContext } from "@/server/api/handler";
import { enforceRateLimit } from "@/server/api/rate-limit";
import { requireShopAccess } from "@/server/authz/guards";
import { PERMISSIONS } from "@/server/authz/permissions";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";
import { imageUrl, saveImage } from "@/server/services/image-store";
import { addGalleryPhoto, removeGalleryPhoto } from "@/server/services/shop-gallery";

export const dynamic = "force-dynamic";

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const { id } = await context.params;
  const { user } = await requireShopAccess(id, { anyPermission: PERMISSIONS.SHOP_UPDATE_ANY });
  enforceRateLimit(`shop-gallery:${user.id}`, { limit: 30, windowMs: 10 * 60_000 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) throw validationFailed("Attach an image file.");
  const caption = typeof form?.get("caption") === "string" ? (form!.get("caption") as string) : null;

  const image = await saveImage(Buffer.from(await file.arrayBuffer()), { purpose: "PRODUCT", ownerId: user.id });
  await recordAudit({
    actorId: user.id,
    actorRole: user.role,
    action: AUDIT_ACTIONS.IMAGE_UPLOADED,
    entityType: "stored_image",
    entityId: image.id,
    newValue: { purpose: "SHOP_GALLERY", shopId: id, bytes: image.sizeBytes, width: image.width, height: image.height },
  });
  const photo = await addGalleryPhoto(id, { url: imageUrl(image.id), caption, createdBy: user.id });
  return ok({ photo }, 201);
});

export const DELETE = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const { id } = await context.params;
  await requireShopAccess(id, { anyPermission: PERMISSIONS.SHOP_UPDATE_ANY });
  const photoId = request.nextUrl.searchParams.get("photoId");
  if (!photoId) throw validationFailed("Say which photo to remove.");
  await removeGalleryPhoto(id, photoId);
  return ok({ removed: true });
});
