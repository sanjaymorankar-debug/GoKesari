-- Delivery partner hub (owner brief 29-Nov-2026; docs/delivery-partner-hub-2026-11/README.md).
-- Additive only and safe to re-run. Rollback: scripts/rollback-0235-delivery-partner-hub.sql.
--
-- * delivery_providers: partners added in Admin run on the universal connector from their approved setup
--   (connector), changed setups wait for a second admin (pending_*), coverage limits where/when a partner
--   is offered, kind HYPERLOCAL / COURIER, a public webhook slug. Built-in partners are unchanged.
-- * delivery_bookings: the partner service chosen (e.g. one Shiprocket courier), what later calls need
--   (external_data) and the shipping label link.
-- * delivery_partner_pickups: a shop registered once as a partner's pickup point.
-- * delivery_option_sets: the options list a shop saw for a ready order and the choice made (by the shop or
--   automatically after the wait).
-- * Flag delivery_options_compare_enabled: ON on the staging database, OFF on production.

ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'HYPERLOCAL';
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_providers" ADD CONSTRAINT "delivery_providers_kind_check" CHECK ("kind" IN ('HYPERLOCAL','COURIER'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "connector" jsonb;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "connector_version" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "pending_connector" jsonb;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "pending_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "pending_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "approved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "coverage" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "webhook_slug" text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_providers_webhook_slug_key" ON "delivery_providers" ("webhook_slug");
--> statement-breakpoint
ALTER TABLE "delivery_providers" ADD COLUMN IF NOT EXISTS "custom" boolean NOT NULL DEFAULT false;
--> statement-breakpoint

ALTER TABLE "delivery_bookings" ADD COLUMN IF NOT EXISTS "service_id" text;
--> statement-breakpoint
ALTER TABLE "delivery_bookings" ADD COLUMN IF NOT EXISTS "service_name" text;
--> statement-breakpoint
ALTER TABLE "delivery_bookings" ADD COLUMN IF NOT EXISTS "external_data" jsonb;
--> statement-breakpoint
ALTER TABLE "delivery_bookings" ADD COLUMN IF NOT EXISTS "label_url" text;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "delivery_partner_pickups" (
  "provider_code" text NOT NULL REFERENCES "delivery_providers"("code") ON DELETE CASCADE,
  "shop_id" uuid NOT NULL,
  "external_name" text NOT NULL,
  "external_id" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_partner_pickups_pk" ON "delivery_partner_pickups" ("provider_code", "shop_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "delivery_option_sets" (
  "order_id" uuid PRIMARY KEY REFERENCES "orders"("id") ON DELETE CASCADE,
  "shop_id" uuid NOT NULL,
  "options" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "best_key" text,
  "policy" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "shown_at" timestamp with time zone NOT NULL DEFAULT now(),
  "auto_pick_at" timestamp with time zone,
  "chosen_key" text,
  "chosen_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "chosen_at" timestamp with time zone,
  "auto_picked" boolean NOT NULL DEFAULT false,
  "outcome" text,
  "detail" text,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "delivery_option_sets_auto_pick_idx" ON "delivery_option_sets" ("auto_pick_at") WHERE "chosen_at" IS NULL;
--> statement-breakpoint

INSERT INTO "feature_flags" ("key", "enabled") VALUES
  ('delivery_options_compare_enabled', current_database() = 'gokesari_test')
ON CONFLICT DO NOTHING;
