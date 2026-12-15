-- Delivery groups + shop share of actual delivery cost + ₹5 platform fee (owner brief 15-Dec-2026; docs/delivery-groups-2026-12).
--
-- Additive only: three new tables for groups, shop-type mapping and per-shop override, and one per-order ledger table.
-- Nothing existing is changed, so existing orders are never recalculated. The checkout / settlement code uses these
-- only while the rule `deliveryFees` is enabled (default OFF).
--
-- Seed values are placeholders the admin edits (Admin -> Delivery groups): 40 / 25 / 30 rupees.
-- Safe to re-run. Rollback: scripts/rollback-0254-delivery-groups.sql.
CREATE TABLE IF NOT EXISTS "delivery_groups" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "customer_flat_fee_paise" bigint NOT NULL CHECK ("customer_flat_fee_paise" >= 0),
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid,
  "updated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "delivery_group_shop_types" (
  "shop_type" text PRIMARY KEY NOT NULL,
  "group_id" text NOT NULL REFERENCES "delivery_groups"("id") ON DELETE RESTRICT,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "delivery_group_shop_overrides" (
  "shop_id" uuid PRIMARY KEY NOT NULL REFERENCES "shops"("id") ON DELETE CASCADE,
  "group_id" text NOT NULL REFERENCES "delivery_groups"("id") ON DELETE RESTRICT,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "order_delivery_fees" (
  "order_id" uuid PRIMARY KEY NOT NULL REFERENCES "orders"("id") ON DELETE RESTRICT,
  "shop_id" uuid NOT NULL REFERENCES "shops"("id") ON DELETE RESTRICT,
  "group_id" text REFERENCES "delivery_groups"("id") ON DELETE RESTRICT,
  "item_value_paise" bigint NOT NULL,
  "customer_delivery_fee_paise" bigint NOT NULL,
  "platform_fee_paise" bigint NOT NULL,
  "quote_locked_at" timestamp with time zone NOT NULL,
  "quote_expires_at" timestamp with time zone NOT NULL,
  "fulfilment_option" text CHECK ("fulfilment_option" IN ('PICKUP','SHOP_DELIVERY','GOKESARI_DELIVERY')),
  "commission_paise" bigint,
  "actual_delivery_cost_paise" bigint,
  "shop_share_paise" bigint,
  "gokesari_delivery_margin_paise" bigint,
  "delivered_by" text CHECK ("delivered_by" IN ('NONE','SHOP','GOKESARI_RIDER','COURIER')),
  "settled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- The customer's locked quote per shop (15 minutes): an admin changing fees does not change a cart already open.
CREATE TABLE IF NOT EXISTS "cart_fee_quotes" (
  "user_id" uuid NOT NULL,
  "shop_id" uuid NOT NULL REFERENCES "shops"("id") ON DELETE CASCADE,
  "group_id" text NOT NULL REFERENCES "delivery_groups"("id") ON DELETE RESTRICT,
  "delivery_fee_paise" bigint NOT NULL,
  "platform_fee_paise" bigint NOT NULL,
  "locked_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("user_id", "shop_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_delivery_fees_shop_idx" ON "order_delivery_fees" ("shop_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_delivery_fees_group_idx" ON "order_delivery_fees" ("group_id");
--> statement-breakpoint
INSERT INTO "delivery_groups" ("id", "name", "description", "customer_flat_fee_paise") VALUES
  ('DAILY_NEEDS', 'Daily Needs', 'Grocery, kirana, dairy, vegetables and fruits, medical', 4000),
  ('FOOD_CLOUD', 'Food & Cloud Kitchens', 'Restaurants, cloud kitchens, sweets, bakery', 2500),
  ('SPECIALITY', 'Speciality Retail', 'Puja items, gifts, cosmetics, stationery, others', 3000)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- Shop-type defaults. A shop type not listed here (a custom type added later) falls back to DAILY_NEEDS and shows in
-- Admin -> Delivery groups -> "Unmapped shops".
INSERT INTO "delivery_group_shop_types" ("shop_type", "group_id") VALUES
  ('GROCERY_KIRANA','DAILY_NEEDS'),('SUPERMARKET','DAILY_NEEDS'),('CONVENIENCE_STORE','DAILY_NEEDS'),
  ('FRUIT_VEGETABLE','DAILY_NEEDS'),('DAIRY','DAILY_NEEDS'),('MEAT_SHOP','DAILY_NEEDS'),
  ('PHARMACY','DAILY_NEEDS'),('MEDICAL_EQUIPMENT','DAILY_NEEDS'),
  ('BAKERY','FOOD_CLOUD'),('SWEET_SHOP','FOOD_CLOUD'),('RESTAURANT','FOOD_CLOUD'),
  ('FAST_FOOD','FOOD_CLOUD'),('CAFE','FOOD_CLOUD'),
  ('GIFT_SHOP','SPECIALITY'),('COSMETICS_BEAUTY','SPECIALITY'),('STATIONERY_STORE','SPECIALITY'),
  ('BOOKSTORE','SPECIALITY'),('FLOWER_SHOP','SPECIALITY'),('TOY_STORE','SPECIALITY'),
  ('CLOTHING_STORE','SPECIALITY'),('FOOTWEAR_STORE','SPECIALITY'),('JEWELLERY_STORE','SPECIALITY'),
  ('OPTICAL_STORE','SPECIALITY'),('SPORTS_STORE','SPECIALITY'),('PET_STORE','SPECIALITY'),
  ('NEWSPAPER_VENDOR','SPECIALITY'),('FIRECRACKER_SHOP','SPECIALITY'),('GENERAL_TRADING','SPECIALITY'),
  ('MOBILE_PHONE_STORE','SPECIALITY'),('ELECTRONICS_STORE','SPECIALITY'),('COMPUTER_STORE','SPECIALITY'),
  ('HOME_APPLIANCE_STORE','SPECIALITY'),('FURNITURE_STORE','SPECIALITY'),('HARDWARE_STORE','SPECIALITY'),
  ('PAINT_SANITARY_STORE','SPECIALITY'),('ELECTRICAL_SHOP','SPECIALITY'),('PRINTING_PHOTOCOPY','SPECIALITY'),
  ('AUTO_SPARE_PARTS','SPECIALITY'),('AUTO_ACCESSORIES','SPECIALITY'),('AGRICULTURAL_SUPPLY','SPECIALITY'),
  ('POULTRY_SUPPLY','SPECIALITY'),('PACKAGING_MATERIALS','SPECIALITY'),('WHOLESALE_STORE','SPECIALITY'),
  ('ONLINE_STORE','SPECIALITY'),('BUILDING_MATERIALS','SPECIALITY'),('MOBILE_ELECTRONICS_REPAIR','SPECIALITY')
ON CONFLICT ("shop_type") DO NOTHING;
