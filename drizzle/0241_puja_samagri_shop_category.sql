-- Puja Samagri as a shop category (owner, 30-Nov-2026): the shop-category picker
-- ("Shops and stores") had no Puja Samagri entry — it existed only as a shop type
-- (0155) with its own setup strip. Add it to the ordinary category list, and give
-- every shop of type PUJA_SAMAGRI that category so nothing is left uncategorised.
INSERT INTO "shop_categories" ("name", "slug", "description", "group_name")
SELECT 'Puja Samagri & Temple Supplies', 'puja-samagri',
       'Agarbatti, dhoop, kapur, diye, havan samagri, kumkum, puja thali, murti, mala, puja kits and festival items.',
       NULL
WHERE NOT EXISTS (
  SELECT 1 FROM "shop_categories" c
  WHERE c."slug" = 'puja-samagri' OR lower(c."name") = lower('Puja Samagri & Temple Supplies')
);
--> statement-breakpoint
UPDATE "shop_categories" SET "status" = 'ACTIVE', "updated_at" = now()
WHERE "slug" = 'puja-samagri' AND "status" <> 'ACTIVE';
--> statement-breakpoint
INSERT INTO "shop_category_mapping" ("shop_id", "category_id")
SELECT s."id", c."id"
FROM "shops" s
JOIN "shop_categories" c ON c."slug" = 'puja-samagri'
WHERE s."shop_type" = 'PUJA_SAMAGRI'
ON CONFLICT ("shop_id", "category_id") DO NOTHING;
