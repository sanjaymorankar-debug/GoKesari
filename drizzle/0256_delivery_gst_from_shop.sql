-- GST on the delivery fee, recovered from the shop (owner 17-Dec-2026; docs/delivery-groups-2026-12, "GST on delivery").
--   delivery_gst_paise       the s.9(5) GST GoKesari owes on the customer's fee, as booked in order_money_flows
--   shop_delivery_gst_paise  the part of it the shop pays (the rest is already inside the customer's fee)
-- NULL = delivered while the setting deliveryFees.recoverDeliveryGst was off. Additive, safe to re-run.
-- Rollback: scripts/rollback-0256-delivery-gst-from-shop.sql.
ALTER TABLE "order_delivery_fees" ADD COLUMN IF NOT EXISTS "delivery_gst_paise" bigint CHECK ("delivery_gst_paise" >= 0);
--> statement-breakpoint
ALTER TABLE "order_delivery_fees" ADD COLUMN IF NOT EXISTS "shop_delivery_gst_paise" bigint CHECK ("shop_delivery_gst_paise" >= 0);
