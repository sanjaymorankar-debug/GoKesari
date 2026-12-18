# One field: shop category (17-Dec-2026)

Owner request: shop **type** and shop **categories** were two separate fields. From now on a shop has
only **categories**; the owner and GoKesari staff can change them, and the owner can also edit the shop's
description. Follow-up the same day (owner: "type and category both are same"): the admin lists are one
too — every category is a type, and Admin → Shop types is folded into Admin → Shop categories.

## What changed

| Piece | Where |
|---|---|
| `shop_categories.shop_type_key`: the internal type a category stands for (one category per type) | `drizzle/0257_shop_category_replaces_type.sql`, `src/server/db/schema.ts` |
| Every type (built-in, staff-added, or found on a shop) has its category: matched by slug (`GROCERY_KIRANA` → `grocery-kirana`) or name, otherwise created (Tent House, Event Management, Firecracker Shop, …) | migration 0257 |
| **Older shops registered with a type now carry that type's category** (nothing is removed) | migration 0257, step 3 |
| Every category without a type gets its own (key from the slug, e.g. `chartered-accountant` → `CHARTERED_ACCOUNTANT`; label = category name; same status). Shops keep the type they have | migration 0257, step 4 |
| Admin → Shop categories creates the category and its type together, and one save edits name, status, **FSSAI (food) rule** and **standard goods** (built-in categories: food rule and goods fixed) | `createShopCategoryWithType`, `saveShopCategory` (`services/shop-types.ts`) |
| Admin → Shop types removed from the menu; `/admin/shop-types` opens Shop categories. Editing a type through the old API keeps its category's name and status in step | `src/app/admin/shop-types/page.tsx`, `updateShopType` |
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

| Admin | **Shop categories** | The one list: add a category (with FSSAI rule and standard goods), rename, group, activate / deactivate. "Shop types" in the admin menu is gone |

Other admin screens that pick a type (commission rates, shop document rules, the delivery-groups mapping)
now say "Shop category" and list every category. The delivery-groups page header is left as on `main`: PRs
#881 / #888 change that page on staging.

**Note on new types from step 4:** categories such as Dentist or Chartered Accountant now have their own
type with no document rules or commission rate of their own (they fall back to the general ones). A shop
only moves to such a type if its owner or staff untick the category of its current type. Set any rules
needed in Admin → Shop document rules / Finance.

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
   -- every category has a type
   SELECT count(*) FROM shop_categories WHERE shop_type_key IS NULL;                           -- expect 0
   -- what the migration added
   SELECT count(*) FROM backup_0256_added_categories; SELECT count(*) FROM backup_0256_added_mappings;
   SELECT count(*) FROM backup_0256_added_types;
   ```

3. Rollback: `scripts/rollback-0257-shop-category-replaces-type.sql` takes out exactly the categories,
   links and (unused) types 0257 added (listed in `backup_0256_*`), then the column. Run it only together with the
   previous app release.

## Tests

`tests/integration/shop-categories.test.ts`, "shop category replaces shop type (0257)" and
"shop description": every type has a category, the backfill, the type following the categories
(owner and admin), the direct type change, a staff-added type, the description (owner, admin,
another owner refused), and the one admin list (every category has a type; create and edit category and
type together; built-in food rule fixed).
