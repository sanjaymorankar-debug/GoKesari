-- Food pack sizes (docs/food-pack-sizes-2026-12, owner 02-Dec-2026): a listing can sell in packs
-- (250 g / 500 g / 1 kg), each with its own price (blank = "Price coming soon") and In stock switch.
-- A cart line and an order item carry the chosen pack. The cart's unique key gains the pack, so one
-- product can be in the cart in two packs. Existing lines get pack_key '' (no pack) and keep working.
-- Additive; safe to rerun. Rollback: scripts/rollback-0245-food-pack-sizes.sql.
ALTER TABLE "shop_products" ADD COLUMN IF NOT EXISTS "pack_options" jsonb;--> statement-breakpoint
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "pack_key" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cart_items_cart_product_pack_unique" ON "cart_items" USING btree ("cart_id","shop_product_id","pack_key");--> statement-breakpoint
DROP INDEX IF EXISTS "cart_items_cart_product_unique";--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "pack_key" text;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "pack_label" text;
