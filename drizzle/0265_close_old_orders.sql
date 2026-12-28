-- docs/close-old-orders-2026-12: customers and shops may close orders over a day old (Completed with no money step,
-- or Rejected through the normal cancel). Three nullable columns; existing orders are unchanged.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "closed_as_old_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "closed_as_old_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "closed_as_old_outcome" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "orders" ADD CONSTRAINT "orders_closed_as_old_outcome_chk" CHECK ("closed_as_old_outcome" IS NULL OR "closed_as_old_outcome" IN ('COMPLETE', 'REJECT'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- Flag close_old_orders_enabled: ON on the staging database (test.gokesari.com), OFF on production.
INSERT INTO "feature_flags" ("key", "enabled") VALUES
  ('close_old_orders_enabled', current_database() = 'gokesari_test')
ON CONFLICT DO NOTHING;
