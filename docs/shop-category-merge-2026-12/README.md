# One field: shop category (17-Dec-2026)

Owner request: shop **type** and shop **categories** were two separate fields. From now on a shop has
only **categories**; the owner and GoKesari staff can change them, and the owner can also edit the shop's
description.

## What changed

| Piece | Where |
|---|---|
| `shop_categories.shop_type_key`: the internal type a category stands for (one category per type) | `drizzle/0256_shop_category_replaces_type.sql`, `src/server/db/schema.ts` |
| Every type (built-in, staff-added, or found on a shop) has its category: matched by slug (`GROCERY_KIRANA` → `grocery-kirana`) or name, otherwise created (Tent House, Event Management, Firecracker Shop, …) | migration 0256 |
| **Older shops registered with a type now carry that type's category** (nothing is removed) | migration 0256, step 3 |
| New registrations (form and wizard) get the category of the type they chose, even when the form sent no category | `createShop` → `ensureShopTypeCategory` |
| Changing a shop's categories (owner or staff) moves the internal type with them: it stays while its category is ticked, otherwise it becomes the first ticked category that stands for a type | `setShopCategories` → `syncShopTypeFromCategories` |
| Changing the type directly (`PATCH /api/shops/{id}` `shopType`, profile setup, Admin → Fix data) swaps the old type's category for the new one | `updateShop` |
| A type staff add on Admin → Shop types gets its category straight away | `createShopType` → `linkCategoryToShopType` |
| Shop description editable by the owner and by staff | `src/components/shop-description-form.tsx` (PATCH `description`, ≤ 1,000 characters) |

`shops.shop_type` stays as an internal column: licences, FSSAI, commission rates, delivery groups and
product suggestions still read it. Nobody edits it as a separate field any more.

## Screens

| Who | Where | What |
|---|---|---|
| Shop owner | Board → **Shop category and description** (`/shop/manage/shop-types`) | Tick categories (the **main category** is shown: it decides the licences), edit the description |
| Admin / operator | `/admin/shops/{id}/categories` (from Admin → Shop categories, or a shop's product list) | Same, for any shop |
| Registration | Wizard step **Shop category**, registration form | Labelled "Shop category" (was "Shop type") |
| Admin | Shop registrations list | Filter "Shop category", column "Category · dealer" |

Admin → **Shop types** (licences, standard goods and FSSAI flag per type) is unchanged for now.

## Rollout

1. Staging (test.gokesari.com) through the staging queue; the migration runs there first.
2. Check after the migration (read-only):

   ```sql
   -- every type has a category
   SELECT DISTINCT s.shop_type FROM shops s
   WHERE NOT EXISTS (SELECT 1 FROM shop_categories c WHERE c.shop_type_key = s.shop_type);   -- expect 0 rows
   -- every live shop carries its type's category
   SELECT count(*) FROM shops s JOIN shop_categories c ON c.shop_type_key = s.shop_type
   WHERE s.deleted_at IS NULL AND NOT EXISTS (
     SELECT 1 FROM shop_category_mapping m WHERE m.shop_id = s.id AND m.category_id = c.id); -- expect 0
   -- what the migration added
   SELECT count(*) FROM backup_0256_added_categories; SELECT count(*) FROM backup_0256_added_mappings;
   ```

3. Rollback: `scripts/rollback-0256-shop-category-replaces-type.sql` takes out exactly the categories
   and links 0256 added (listed in `backup_0256_*`), then the column. Run it only together with the
   previous app release.

## Tests

`tests/integration/shop-categories.test.ts`, "shop category replaces shop type (0256)" and
"shop description": every type has a category, the backfill, the type following the categories
(owner and admin), the direct type change, a staff-added type, and the description (owner, admin,
another owner refused).
