-- Rollback of 0259_delivery_fee_shop_cap. Only with the rule `deliveryFees` OFF and no order on slab SHARED.
ALTER TABLE "order_delivery_fees" DROP CONSTRAINT IF EXISTS "order_delivery_fees_fee_slab_check";
ALTER TABLE "order_delivery_fees" ADD CONSTRAINT "order_delivery_fees_fee_slab_check" CHECK ("fee_slab" IN ('ACTUAL','FLAT','FREE'));
ALTER TABLE "order_delivery_fees" DROP COLUMN IF EXISTS "shop_cap_paise";
ALTER TABLE "delivery_groups" DROP COLUMN IF EXISTS "shop_cap_bp";
UPDATE "delivery_groups" SET "small_order_max_paise" = 19900, "free_above_paise" = CASE WHEN "id" = 'FOOD_CLOUD' THEN 50000 ELSE 100000 END WHERE "small_order_max_paise" = 19999;
