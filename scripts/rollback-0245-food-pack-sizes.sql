-- Rollback of drizzle/0245_food_pack_sizes.sql (docs/food-pack-sizes-2026-12). Run with the previous
-- release serving. Cart lines that differ only by pack are merged into one (the oldest kept) so the
-- old unique key can return; pack choices on listings, cart lines and order items are dropped.
BEGIN;
DELETE FROM "cart_items" a USING "cart_items" b
  WHERE a."cart_id" = b."cart_id" AND a."shop_product_id" = b."shop_product_id" AND a."created_at" > b."created_at";
CREATE UNIQUE INDEX IF NOT EXISTS "cart_items_cart_product_unique" ON "cart_items" ("cart_id", "shop_product_id");
DROP INDEX IF EXISTS "cart_items_cart_product_pack_unique";
ALTER TABLE "cart_items" DROP COLUMN IF EXISTS "pack_key";
ALTER TABLE "order_items" DROP COLUMN IF EXISTS "pack_key";
ALTER TABLE "order_items" DROP COLUMN IF EXISTS "pack_label";
ALTER TABLE "shop_products" DROP COLUMN IF EXISTS "pack_options";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1793884800000;
COMMIT;
