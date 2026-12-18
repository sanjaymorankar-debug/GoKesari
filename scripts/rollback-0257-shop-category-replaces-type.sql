-- Rollback for drizzle/0257_shop_category_replaces_type.sql.
-- Takes out exactly the shop-category links, categories and unused types the migration added, then the column.
-- Links an owner or admin made since are kept unless they point at a category this script removes
-- (those categories did not exist before 0257).
BEGIN;
DELETE FROM "shop_category_mapping" m USING "backup_0256_added_mappings" b WHERE m."id" = b."mapping_id";
DELETE FROM "shop_category_mapping" m USING "backup_0256_added_categories" b WHERE m."category_id" = b."category_id";
DELETE FROM "shop_categories" c USING "backup_0256_added_categories" b WHERE c."id" = b."category_id";
-- Types 0257 made for categories: only those no shop uses (a shop on one keeps it; remove it by hand later).
DELETE FROM "shop_types" t USING "backup_0256_added_types" b
WHERE t."key" = b."key" AND NOT EXISTS (SELECT 1 FROM "shops" s WHERE s."shop_type" = t."key");
DROP INDEX IF EXISTS "shop_categories_shop_type_key_unique";
ALTER TABLE "shop_categories" DROP COLUMN IF EXISTS "shop_type_key";
DROP TABLE IF EXISTS "backup_0256_added_mappings";
DROP TABLE IF EXISTS "backup_0256_added_categories";
DROP TABLE IF EXISTS "backup_0256_added_types";
COMMIT;
