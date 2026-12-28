/** Testers' list 24-Dec-2026 (#6): a picture per shop type on the Categories page. */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { db } from "@/server/db";
import { productCategories } from "@/server/db/schema";
import { queryShopTypeThumbnails } from "@/server/services/category-thumbnails";

const made: string[] = [];

afterEach(async () => {
  for (const id of made.splice(0)) await db.delete(productCategories).where(eq(productCategories.id, id));
});

describe("queryShopTypeThumbnails", () => {
  it("runs, and a category picture set by staff is its shop type's thumbnail", async () => {
    const tag = randomUUID().slice(0, 8);
    const url = `https://example.test/bakery-${tag}.webp`;
    const [row] = await db
      .insert(productCategories)
      .values({ department: "BAKERY", name: `Thumb test ${tag}`, slug: `thumb-test-${tag}`, imageUrl: url, sortOrder: -100000 })
      .returning({ id: productCategories.id });
    made.push(row.id);
    const thumbnails = await queryShopTypeThumbnails();
    expect(thumbnails.get("BAKERY")).toBe(url);
  });

  it("leaves out a removed category's picture", async () => {
    const tag = randomUUID().slice(0, 8);
    const url = `https://example.test/removed-${tag}.webp`;
    const [row] = await db
      .insert(productCategories)
      .values({ department: "TOY_STORE", name: `Thumb gone ${tag}`, slug: `thumb-gone-${tag}`, imageUrl: url, sortOrder: -100000, deletedAt: new Date() })
      .returning({ id: productCategories.id });
    made.push(row.id);
    const thumbnails = await queryShopTypeThumbnails();
    expect(thumbnails.get("TOY_STORE")).not.toBe(url);
  });
});
