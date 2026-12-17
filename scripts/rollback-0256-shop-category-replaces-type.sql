-- Rollback for drizzle/0256_shop_category_replaces_type.sql.
-- Takes out exactly the shop-category links and categories the migration added, then the column.
-- Links an owner or admin made since are kept unless they point at a category this script removes
-- (those categories did not exist before 0256).
BEGIN;
DELETE FROM "shop_category_mapping" m USING "backup_0256_added_mappings" b WHERE m."id" = b."mapping_id";
DELETE FROM "shop_category_mapping" m USING "backup_0256_added_categories" b WHERE m."category_id" = b."category_id";
DELETE FROM "shop_categories" c USING "backup_0256_added_categories" b WHERE c."id" = b."category_id";
DROP INDEX IF EXISTS "shop_categories_shop_type_key_unique";
ALTER TABLE "shop_categories" DROP COLUMN IF EXISTS "shop_type_key";
DROP TABLE IF EXISTS "backup_0256_added_mappings";
DROP TABLE IF EXISTS "backup_0256_added_categories";
COMMIT;
