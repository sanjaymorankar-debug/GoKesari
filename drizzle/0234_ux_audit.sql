-- UX audit fixes, phase 1 (owner brief 29-Nov-2026; docs/ux-audit-2026-11/README.md).
-- Additive only. Rollback: scripts/rollback-0234-ux-audit.sql.
--
-- * notify_requests: a customer's "Notify me" on a shop that is still setting up (shop_id) or on an
--   out-of-stock item (shop_product_id). One open request per customer and target; notified_at is set
--   when the in-app notification has gone.
-- * rule uxAudit2026: every switch ON on the test site (gokesari_test) only. gokesari.com keeps the code
--   defaults (all OFF) until the owner says (owner rule 25-Nov-2026).
CREATE TABLE IF NOT EXISTS "notify_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "shop_id" uuid REFERENCES "shops"("id") ON DELETE CASCADE,
  "shop_product_id" uuid REFERENCES "shop_products"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "notified_at" timestamp with time zone,
  CONSTRAINT "notify_requests_one_target" CHECK (("shop_id" IS NULL) <> ("shop_product_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notify_requests_open_shop_uq" ON "notify_requests" ("user_id", "shop_id") WHERE "notified_at" IS NULL AND "shop_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notify_requests_open_item_uq" ON "notify_requests" ("user_id", "shop_product_id") WHERE "notified_at" IS NULL AND "shop_product_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notify_requests_open_idx" ON "notify_requests" ("created_at") WHERE "notified_at" IS NULL;
--> statement-breakpoint
INSERT INTO "platform_settings" ("key", "value", "updated_at")
SELECT 'uxAudit2026', jsonb_build_object(
  'shopVisibility', true, 'minVisibleItems', 10, 'showOutOfStock', true, 'stockSwitch', true, 'checkoutPayments', true,
  'searchAllShops', true, 'homeCategoryCounts', true, 'hideUnavailableBanners', true, 'hideInternalLabels', true, 'hoursNotSet', true, 'noIdentityBeforeFirstOrder', true, 'cartInBottomNav', true), now()
WHERE current_database() = 'gokesari_test'
ON CONFLICT ("key") DO NOTHING;
