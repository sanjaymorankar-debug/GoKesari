-- Rollback of 0247_grocery_supermarket_catalogue.sql (run by hand, only if the Grocery &
-- Supermarket catalogue must be removed). Shops' listings and past orders may point at the
-- seeded products, so products and sections are retired, not deleted.
BEGIN;
UPDATE products SET is_active = false
 WHERE id IN (SELECT product_id FROM product_catalogue_attrs WHERE catalogue = 'GROCERY_SUPERMARKET');
-- Only the sections this migration created (slug grocery-*, made by the migration: created_by IS NULL).
UPDATE product_categories SET is_active = false, updated_at = now()
 WHERE slug LIKE 'grocery-%' AND created_by IS NULL
   AND slug IN ('grocery-grains-and-cereals','grocery-flours','grocery-pulses-and-lentils','grocery-whole-spices',
     'grocery-powdered-spices-and-masalas','grocery-edible-oils-and-ghee','grocery-dry-fruits-nuts-and-seeds',
     'grocery-sugar-salt-and-sweeteners','grocery-vegetables','grocery-leafy-vegetables-and-herbs','grocery-fruits',
     'grocery-dairy-and-eggs','grocery-bakery','grocery-breakfast-and-ready-to-cook','grocery-snacks-and-namkeen',
     'grocery-biscuits-chocolates-and-sweets','grocery-baking-needs','grocery-beverages','grocery-sauces-pickles-and-spreads',
     'grocery-instant-and-packaged-food','grocery-frozen-food','grocery-meat-fish-and-poultry','grocery-baby-care',
     'grocery-personal-care','grocery-oral-care','grocery-hair-care','grocery-household-cleaning','grocery-laundry',
     'grocery-kitchen-and-disposables','grocery-pooja-items','grocery-pet-care','grocery-health-and-wellness',
     'grocery-stationery-and-misc');
DELETE FROM feature_flags WHERE key = 'grocery_sections_enabled';
COMMIT;
