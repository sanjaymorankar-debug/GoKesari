-- Rollback of 0254_delivery_groups. Drops the delivery-group tables and the per-order delivery ledger.
-- Only run it with the rule `deliveryFees` OFF; orders placed under the rules lose their delivery ledger.
DROP TABLE IF EXISTS "cart_fee_quotes";
DROP TABLE IF EXISTS "order_delivery_fees";
DROP TABLE IF EXISTS "delivery_group_shop_overrides";
DROP TABLE IF EXISTS "delivery_group_shop_types";
DROP TABLE IF EXISTS "delivery_groups";
