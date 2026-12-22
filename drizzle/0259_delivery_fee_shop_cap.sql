-- Delivery charge by distance with a shop limit (owner 23-Dec-2026; docs/delivery-groups-2026-12, "Delivery policy").
--   items below Rs 200                   the customer pays the actual delivery cost (by distance), the shop nothing
--   Rs 200 and above                     the shop pays the delivery cost up to shop_cap_bp of the items' value
--                                        (grocery 5%, food 15%), the customer pays the rest
--   platform fee                         Rs 5 or platformFeeBp (2%) of the items' value, whichever is higher (rule)
-- customer_flat_fee_paise stays as the price used only when a trip cannot be priced (no map point).
-- free_above_paise is cleared: free delivery is no longer offered (a group can still set it again in admin).
-- Additive; the rule `deliveryFees` is still OFF on gokesari.com. Safe to re-run (the UPDATE only touches groups
-- still on the 16-Dec values). Rollback: scripts/rollback-0259-delivery-fee-shop-cap.sql.
ALTER TABLE "delivery_groups" ADD COLUMN IF NOT EXISTS "shop_cap_bp" integer CHECK ("shop_cap_bp" BETWEEN 0 AND 10000);
--> statement-breakpoint
UPDATE "delivery_groups" SET
  "shop_cap_bp" = CASE WHEN "id" = 'FOOD_CLOUD' THEN 1500 ELSE 500 END,
  "small_order_max_paise" = 19999,
  "free_above_paise" = NULL,
  "updated_at" = now()
WHERE "shop_cap_bp" IS NULL AND "small_order_max_paise" = 19900;
--> statement-breakpoint
ALTER TABLE "order_delivery_fees" ADD COLUMN IF NOT EXISTS "shop_cap_paise" bigint;
--> statement-breakpoint
ALTER TABLE "order_delivery_fees" DROP CONSTRAINT IF EXISTS "order_delivery_fees_fee_slab_check";
--> statement-breakpoint
ALTER TABLE "order_delivery_fees" ADD CONSTRAINT "order_delivery_fees_fee_slab_check" CHECK ("fee_slab" IN ('ACTUAL','FLAT','FREE','SHARED'));
