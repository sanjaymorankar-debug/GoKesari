-- Delivery fee by order value (owner 16-Dec-2026; docs/delivery-groups-2026-12, "Order-value slabs").
--   items up to small_order_max_paise      the customer pays the actual delivery cost, the shop nothing
--   above it, up to free_above_paise       the customer pays customer_flat_fee_paise, the shop the rest
--   above free_above_paise                 the customer pays nothing, the shop the whole cost
-- NULL switches a slab off. Additive; the rule `deliveryFees` is still OFF by default and no order has been placed
-- under it on gokesari.com. Safe to re-run. Rollback: scripts/rollback-0255-delivery-fee-slabs.sql.
ALTER TABLE "delivery_groups" ADD COLUMN IF NOT EXISTS "small_order_max_paise" bigint CHECK ("small_order_max_paise" >= 0);
--> statement-breakpoint
ALTER TABLE "delivery_groups" ADD COLUMN IF NOT EXISTS "free_above_paise" bigint CHECK ("free_above_paise" >= 0);
--> statement-breakpoint
-- The owner's values: up to Rs 199 actual cost, then Rs 40, free above Rs 1,000 (food: above Rs 500). Only while the
-- slabs have never been set, so running this again keeps what the admin changed.
UPDATE "delivery_groups" SET
  "customer_flat_fee_paise" = 4000,
  "small_order_max_paise" = 19900,
  "free_above_paise" = CASE WHEN "id" = 'FOOD_CLOUD' THEN 50000 ELSE 100000 END,
  "updated_at" = now()
WHERE "small_order_max_paise" IS NULL AND "free_above_paise" IS NULL;
--> statement-breakpoint
-- The customer's 15-minute quote keeps the slabs (and the trip price asked for this address), not just one amount:
-- the fee still follows the cart's value while the quote is live.
ALTER TABLE "cart_fee_quotes" ADD COLUMN IF NOT EXISTS "rates" jsonb;
--> statement-breakpoint
ALTER TABLE "cart_fee_quotes" ADD COLUMN IF NOT EXISTS "actual_cost_paise" bigint;
--> statement-breakpoint
ALTER TABLE "cart_fee_quotes" ADD COLUMN IF NOT EXISTS "drop_key" text;
--> statement-breakpoint
ALTER TABLE "order_delivery_fees" ADD COLUMN IF NOT EXISTS "fee_slab" text CHECK ("fee_slab" IN ('ACTUAL','FLAT','FREE'));
--> statement-breakpoint
ALTER TABLE "order_delivery_fees" ADD COLUMN IF NOT EXISTS "quoted_cost_paise" bigint;
