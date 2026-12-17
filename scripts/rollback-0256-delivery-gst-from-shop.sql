-- Rollback of 0256_delivery_gst_from_shop. Switch deliveryFees.recoverDeliveryGst off first.
ALTER TABLE "order_delivery_fees" DROP COLUMN IF EXISTS "shop_delivery_gst_paise";
ALTER TABLE "order_delivery_fees" DROP COLUMN IF EXISTS "delivery_gst_paise";
