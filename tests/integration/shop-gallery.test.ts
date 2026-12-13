/** Shop gallery: photos belong to one shop; the cap holds; removal is scoped to the shop. */
import { beforeEach, describe, expect, it } from "vitest";

import { createShop, createUser, resetDatabase } from "../helpers/fixtures";
import {
  addGalleryPhoto,
  listGalleryPhotos,
  MAX_GALLERY_PHOTOS,
  removeGalleryPhoto,
} from "@/server/services/shop-gallery";

async function twoShops() {
  const a = await createUser({ role: "SHOP_OWNER" });
  const b = await createUser({ role: "SHOP_OWNER" });
  const shopA = await createShop(a.id, { status: "APPROVED" });
  const shopB = await createShop(b.id, { status: "APPROVED" });
  return { a, b, shopA, shopB };
}

describe("shop gallery", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("adds photos in order and lists only that shop's photos", async () => {
    const { a, b, shopA, shopB } = await twoShops();
    await addGalleryPhoto(shopA.id, { url: "/images/events/tile-01.webp", caption: "Wedding", createdBy: a.id });
    await addGalleryPhoto(shopA.id, { url: "/images/events/tile-02.webp", createdBy: a.id });
    await addGalleryPhoto(shopB.id, { url: "/images/events/tile-03.webp", createdBy: b.id });
    const listA = await listGalleryPhotos(shopA.id);
    expect(listA.map((p) => p.url)).toEqual(["/images/events/tile-01.webp", "/images/events/tile-02.webp"]);
    expect(listA[0].caption).toBe("Wedding");
    expect(await listGalleryPhotos(shopB.id)).toHaveLength(1);
  });

  it("cannot remove another shop's photo", async () => {
    const { a, shopA, shopB } = await twoShops();
    const photo = await addGalleryPhoto(shopA.id, { url: "/images/events/tile-01.webp", createdBy: a.id });
    await expect(removeGalleryPhoto(shopB.id, photo.id)).rejects.toThrow();
    expect(await listGalleryPhotos(shopA.id)).toHaveLength(1);
    await removeGalleryPhoto(shopA.id, photo.id);
    expect(await listGalleryPhotos(shopA.id)).toHaveLength(0);
  });

  it("stops at the cap", async () => {
    const { a, shopA } = await twoShops();
    for (let i = 0; i < MAX_GALLERY_PHOTOS; i++) {
      await addGalleryPhoto(shopA.id, { url: `/images/events/p${i}.webp`, createdBy: a.id });
    }
    await expect(addGalleryPhoto(shopA.id, { url: "/images/events/extra.webp", createdBy: a.id })).rejects.toThrow();
  });
});
