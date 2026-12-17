-- One field: a shop's category (owner request 17-Dec-2026; docs/shop-category-merge-2026-12).
--
-- Shop "type" and shop "categories" were two separate things. From now on owners and staff see and edit only
-- categories; `shops.shop_type` stays as an internal column (licences, FSSAI, commission and delivery groups read it)
-- and follows the shop's categories through `shop_categories.shop_type_key`.
--
--   1. shop_categories.shop_type_key: the type a category stands for (at most one category per type).
--   2. Every type gets its category: an existing one with the same slug (GROCERY_KIRANA -> grocery-kirana) or
--      the same name, otherwise a new ACTIVE category named after the type.
--   3. Every shop registered with a type now also carries that type's category (nothing is removed).
--   4. Type and category are the same thing (owner, 17-Dec-2026): every category not yet standing for a type
--      gets its own type in shop_types (key from the slug, label = the category name, same status), so
--      Admin → Shop categories is the one list. Shops keep the type they have.
--
-- Additive and safe to re-run. Categories, links and types added here are listed in backup_0256_* so
-- scripts/rollback-0256-shop-category-replaces-type.sql can take exactly them out again.
ALTER TABLE "shop_categories" ADD COLUMN IF NOT EXISTS "shop_type_key" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shop_categories_shop_type_key_unique" ON "shop_categories" ("shop_type_key") WHERE "shop_type_key" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "backup_0256_added_categories" ("category_id" uuid PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "backup_0256_added_mappings" ("mapping_id" uuid PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "backup_0256_added_types" ("key" text PRIMARY KEY);
--> statement-breakpoint
DROP TABLE IF EXISTS "tmp_0256_types";
--> statement-breakpoint
-- Every type in use or offered: built-in (src/lib/shop-types.ts), added by staff (shop_types), or found on a shop.
CREATE TABLE "tmp_0256_types" AS
SELECT DISTINCT ON (t.key) t.key, t.label, lower(replace(t.key, '_', '-')) AS slug
FROM (
  SELECT v.key, v.label, 1 AS rank FROM (VALUES
  ('GROCERY_KIRANA', 'Grocery / Kirana Store'),
  ('SUPERMARKET', 'Supermarket'),
  ('CONVENIENCE_STORE', 'Convenience Store'),
  ('FRUIT_VEGETABLE', 'Fruit and Vegetable Shop'),
  ('DAIRY', 'Dairy Shop'),
  ('BAKERY', 'Bakery'),
  ('MEAT_SHOP', 'Meat Shop'),
  ('SWEET_SHOP', 'Sweet Shop'),
  ('PHARMACY', 'Pharmacy / Medical Store'),
  ('OPTICAL_STORE', 'Optical Store'),
  ('CLOTHING_STORE', 'Clothing Store'),
  ('FOOTWEAR_STORE', 'Footwear Store'),
  ('JEWELLERY_STORE', 'Jewellery Store'),
  ('COSMETICS_BEAUTY', 'Cosmetics and Beauty Store'),
  ('MOBILE_PHONE_STORE', 'Mobile Phone Store'),
  ('ELECTRONICS_STORE', 'Electronics Store'),
  ('COMPUTER_STORE', 'Computer Store'),
  ('FURNITURE_STORE', 'Furniture Store'),
  ('HOME_APPLIANCE_STORE', 'Home Appliance Store'),
  ('HARDWARE_STORE', 'Hardware Store'),
  ('PAINT_SANITARY_STORE', 'Paint and Sanitary Store'),
  ('STATIONERY_STORE', 'Stationery Store'),
  ('BOOKSTORE', 'Bookstore'),
  ('NEWSPAPER_VENDOR', 'Newspaper & Magazine Vendor'),
  ('TOY_STORE', 'Toy Store'),
  ('SPORTS_STORE', 'Sports Store'),
  ('PET_STORE', 'Pet Store'),
  ('AUTO_SPARE_PARTS', 'Automobile Spare Parts Shop'),
  ('AUTO_ACCESSORIES', 'Auto Accessories Shop'),
  ('MOBILE_ELECTRONICS_REPAIR', 'Mobile and Electronics Repair Shop'),
  ('GIFT_SHOP', 'Gift Shop'),
  ('FLOWER_SHOP', 'Flower Shop'),
  ('BUILDING_MATERIALS', 'Hardware and Building Materials'),
  ('ELECTRICAL_SHOP', 'Electrical Shop'),
  ('AGRICULTURAL_SUPPLY', 'Agricultural Supply Store'),
  ('POULTRY_SUPPLY', 'Poultry Supply Store'),
  ('RESTAURANT', 'Restaurant'),
  ('FAST_FOOD', 'Fast-Food Outlet'),
  ('CAFE', 'Café / Coffee Shop'),
  ('MEDICAL_EQUIPMENT', 'Medical Equipment Store'),
  ('PRINTING_PHOTOCOPY', 'Printing and Photocopy Shop'),
  ('GENERAL_TRADING', 'General Trading Store'),
  ('PACKAGING_MATERIALS', 'Packaging Materials Shop'),
  ('WHOLESALE_STORE', 'Wholesale Store'),
  ('ONLINE_STORE', 'Online Store / E-commerce'),
  ('PROFESSIONAL_OFFICE', 'Professional office — CA, CS, advocate, tax consultant'),
  ('FIRECRACKER_SHOP', 'Firecracker Shop'),
  ('TENT_HOUSE', 'Tent House'),
  ('EVENT_MANAGEMENT', 'Event Management'),
  ('CONSULTANT', 'Consultants (various)'),
  ('DOCTOR_CLINIC', 'Doctor''s Clinic'),
  ('SUPER_SPECIALITY_CLINIC', 'Super Speciality Clinic'),
  ('CONSULTANT_FIRM', 'Consultant / Professional Firm (appointments)')
  ) AS v(key, label)
  UNION ALL
  SELECT st.key, st.label, 2 FROM "shop_types" st
  UNION ALL
  SELECT DISTINCT s.shop_type, initcap(replace(lower(s.shop_type), '_', ' ')), 3 FROM "shops" s WHERE s.shop_type IS NOT NULL
) t
ORDER BY t.key, t.rank;
--> statement-breakpoint
-- 2a. Link by slug.
UPDATE "shop_categories" c SET "shop_type_key" = t.key, "updated_at" = now()
FROM "tmp_0256_types" t
WHERE c."slug" = t.slug AND c."shop_type_key" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "shop_categories" o WHERE o."shop_type_key" = t.key);
--> statement-breakpoint
-- 2b. Link by name (an admin may have created "Event Management" by hand).
UPDATE "shop_categories" c SET "shop_type_key" = t.key, "updated_at" = now()
FROM "tmp_0256_types" t
WHERE lower(c."name") = lower(t.label) AND c."shop_type_key" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "shop_categories" o WHERE o."shop_type_key" = t.key);
--> statement-breakpoint
-- 2c. A new category for each type still without one. A name or slug already taken gets the type key appended.
WITH missing AS (
  SELECT t.key,
         CASE WHEN EXISTS (SELECT 1 FROM "shop_categories" c WHERE lower(c."name") = lower(t.label))
              THEN t.label || ' (' || initcap(replace(lower(t.key), '_', ' ')) || ')' ELSE t.label END AS name,
         CASE WHEN EXISTS (SELECT 1 FROM "shop_categories" c WHERE c."slug" = t.slug)
              THEN t.slug || '-shop-type' ELSE t.slug END AS slug
  FROM "tmp_0256_types" t
  WHERE NOT EXISTS (SELECT 1 FROM "shop_categories" c WHERE c."shop_type_key" = t.key)
), inserted AS (
  INSERT INTO "shop_categories" ("name", "slug", "shop_type_key")
  SELECT m.name, m.slug, m.key FROM missing m
  ON CONFLICT DO NOTHING
  RETURNING "id"
)
INSERT INTO "backup_0256_added_categories" ("category_id") SELECT "id" FROM inserted ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- 3. Shops registered with a type carry its category.
WITH inserted AS (
  INSERT INTO "shop_category_mapping" ("shop_id", "category_id")
  SELECT s."id", c."id"
  FROM "shops" s
  JOIN "shop_categories" c ON c."shop_type_key" = s."shop_type"
  WHERE s."deleted_at" IS NULL
  ON CONFLICT ("shop_id", "category_id") DO NOTHING
  RETURNING "id"
)
INSERT INTO "backup_0256_added_mappings" ("mapping_id") SELECT "id" FROM inserted ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- 4. A type for every category without one. The key is the slug in capitals; a key already taken (built-in or
--    staff-added) gets _CATEGORY appended; one not starting with a letter gets C_ in front.
DROP TABLE IF EXISTS "tmp_0256_new_types";
--> statement-breakpoint
CREATE TABLE "tmp_0256_new_types" AS
SELECT c."id" AS category_id, c."name" AS label, c."status" AS status,
       left(CASE WHEN k.base ~ '^[A-Z]' THEN k.base ELSE 'C_' || k.base END, 50) AS base
FROM "shop_categories" c
CROSS JOIN LATERAL (SELECT trim(BOTH '_' FROM regexp_replace(upper(c."slug"), '[^A-Z0-9]+', '_', 'g')) AS base) k
WHERE c."shop_type_key" IS NULL AND length(k.base) >= 1;
--> statement-breakpoint
ALTER TABLE "tmp_0256_new_types" ADD COLUMN "key" text;
--> statement-breakpoint
UPDATE "tmp_0256_new_types" n SET "key" = CASE
  WHEN EXISTS (SELECT 1 FROM "tmp_0256_types" t WHERE t.key = n.base)
    OR EXISTS (SELECT 1 FROM "shop_types" st WHERE st.key = n.base)
    OR EXISTS (SELECT 1 FROM "tmp_0256_new_types" o WHERE o.base = n.base AND o.category_id < n.category_id)
  THEN n.base || '_CATEGORY' ELSE n.base END;
--> statement-breakpoint
WITH inserted AS (
  INSERT INTO "shop_types" ("key", "label", "status")
  SELECT n."key", n.label, n.status FROM "tmp_0256_new_types" n
  WHERE n."key" ~ '^[A-Z][A-Z0-9_]{1,59}$'
    AND NOT EXISTS (SELECT 1 FROM "shop_types" st WHERE lower(st."label") = lower(n.label))
  ON CONFLICT DO NOTHING
  RETURNING "key"
)
INSERT INTO "backup_0256_added_types" ("key") SELECT "key" FROM inserted ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "shop_categories" c SET "shop_type_key" = n."key", "updated_at" = now()
FROM "tmp_0256_new_types" n
JOIN "shop_types" st ON st."key" = n."key"
WHERE c."id" = n.category_id AND c."shop_type_key" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "shop_categories" o WHERE o."shop_type_key" = n."key");
--> statement-breakpoint
DROP TABLE IF EXISTS "tmp_0256_new_types";
--> statement-breakpoint
DROP TABLE IF EXISTS "tmp_0256_types";
