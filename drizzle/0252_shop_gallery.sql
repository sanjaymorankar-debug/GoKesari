-- Shop photo gallery (owner, 13-Dec-2026) and the SP ENTERPRISE event-management shop.
-- Safe to re-run. Seller table: no foreign key to the customer tables (shops is a seller table).
CREATE TABLE IF NOT EXISTS "shop_gallery_photos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "shop_id" uuid NOT NULL REFERENCES "shops"("id") ON DELETE CASCADE,
  "url" text NOT NULL,
  "caption" text,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_gallery_photos_shop_idx" ON "shop_gallery_photos" ("shop_id", "sort_order");
--> statement-breakpoint
-- SP ENTERPRISE becomes an Event Management shop with the 13 event photos from the owner's pamphlets
-- (public/images/events). Only when exactly one live shop has that name; otherwise nothing changes.
DO $$
DECLARE
  sid uuid;
  n integer;
BEGIN
  SELECT count(*) INTO n FROM "shops"
   WHERE "deleted_at" IS NULL AND regexp_replace(lower(btrim("name")), '\s+', ' ', 'g') = 'sp enterprise';
  IF n <> 1 THEN
    RAISE NOTICE 'SP ENTERPRISE: % matching shops, gallery step skipped', n;
    RETURN;
  END IF;
  SELECT "id" INTO sid FROM "shops"
   WHERE "deleted_at" IS NULL AND regexp_replace(lower(btrim("name")), '\s+', ' ', 'g') = 'sp enterprise';
  UPDATE "shops" SET "shop_type" = 'EVENT_MANAGEMENT', "updated_at" = now()
   WHERE "id" = sid AND "shop_type" <> 'EVENT_MANAGEMENT';
  INSERT INTO "shop_gallery_photos" ("shop_id", "url", "caption", "sort_order")
  SELECT sid, v.url, v.caption, v.ord
    FROM (VALUES
      ('/images/events/tile-02.webp', 'Wedding walkway with pink and teal drapes', 1),
      ('/images/events/giri-swing.webp', 'Flower swing for a haldi function', 2),
      ('/images/events/tile-04.webp', 'Stage with steps and a white backdrop', 3),
      ('/images/events/giri-thrones.webp', 'Decorated thrones on a stage', 4),
      ('/images/events/tile-07.webp', 'Golden backdrop stage', 5),
      ('/images/events/tile-11.webp', 'Festival stage with an idol', 6),
      ('/images/events/tile-09.webp', 'Balloon arch at a shop entrance', 7),
      ('/images/events/tile-01.webp', 'Rows of covered chairs facing a stage', 8),
      ('/images/events/tile-12.webp', 'Lit buffet counters', 9),
      ('/images/events/tile-03.webp', 'Folding canopies and stalls', 10),
      ('/images/events/tile-05.webp', 'Pink and gold draped ceiling with a chandelier', 11),
      ('/images/events/tile-06.webp', 'Lotus-pattern ceiling', 12),
      ('/images/events/tile-10.webp', 'Colourful draped ceiling with a chandelier', 13)
    ) AS v(url, caption, ord)
   WHERE NOT EXISTS (SELECT 1 FROM "shop_gallery_photos" g WHERE g."shop_id" = sid AND g."url" = v.url);
END $$;
