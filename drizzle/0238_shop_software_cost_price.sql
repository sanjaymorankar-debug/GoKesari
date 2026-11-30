-- Shop software import, phase 1 (30-Nov-2026; docs/shop-software-integration-2026-11/PLAN.md).
-- Additive only and safe to re-run.
--
-- * inv_product_settings.software_cost_paise / software_cost_at: the purchase (wholesale) cost of one
--   sellable unit as the shop's own software keeps it. Private to the shop (Accounts -> Stock); never
--   in any customer page or API.
-- * integration_item_links.last_note: a tip for the owner that is not a problem.
-- * flag tally_connector: ON on the test site (gokesari_test) only, so the accounting-software page and
--   imports can be tested there. gokesari.com stays as it is until the owner says (owner rule 25-Nov-2026).
ALTER TABLE "inv_product_settings" ADD COLUMN IF NOT EXISTS "software_cost_paise" bigint;
--> statement-breakpoint
ALTER TABLE "inv_product_settings" ADD COLUMN IF NOT EXISTS "software_cost_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "integration_item_links" ADD COLUMN IF NOT EXISTS "last_note" text;
--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled")
SELECT 'tally_connector', true WHERE current_database() = 'gokesari_test'
ON CONFLICT ("key") DO UPDATE SET "enabled" = true WHERE current_database() = 'gokesari_test';
