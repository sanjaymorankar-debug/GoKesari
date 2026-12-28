-- Rollback of 0255_delivery_fee_slabs. Only with the rule `deliveryFees` OFF. The flat fees stay at their last value.
ALTER TABLE "order_delivery_fees" DROP COLUMN IF EXISTS "quoted_cost_paise";
ALTER TABLE "order_delivery_fees" DROP COLUMN IF EXISTS "fee_slab";
ALTER TABLE "cart_fee_quotes" DROP COLUMN IF EXISTS "drop_key";
ALTER TABLE "cart_fee_quotes" DROP COLUMN IF EXISTS "actual_cost_paise";
ALTER TABLE "cart_fee_quotes" DROP COLUMN IF EXISTS "rates";
ALTER TABLE "delivery_groups" DROP COLUMN IF EXISTS "free_above_paise";
ALTER TABLE "delivery_groups" DROP COLUMN IF EXISTS "small_order_max_paise";
