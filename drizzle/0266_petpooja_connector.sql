-- Petpooja POS connector (10-Dec-2026; docs/petpooja-2026-12/README.md). Safe to re-run.
-- Released to main as 0266 (28-Dec-2026; was 0254): test.gokesari.com already ran it as 0250 before 0251-0265, and
-- the migrator skips a migration older than the newest one a database has recorded. Every statement is
-- IF NOT EXISTS / ON CONFLICT, so running it again on test.gokesari.com changes nothing.
-- The provider is a text enum (shop_integrations.provider), so "PETPOOJA" needs no column change.
-- Shops and orders are referenced without foreign keys, as in the other partner tables.
CREATE TABLE IF NOT EXISTS "petpooja_stores" (
  "integration_id" uuid PRIMARY KEY NOT NULL,
  "shop_id" uuid NOT NULL,
  "rest_id" text NOT NULL,
  "menu" jsonb,
  "menu_received_at" timestamp with time zone,
  "menu_source" text,
  "off_item_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "off_addon_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "item_resume_at" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "resume_at" timestamp with time zone,
  "off_reason" text,
  "paused_by_petpooja" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_stores_rest_idx" ON "petpooja_stores" ("rest_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_stores_shop_idx" ON "petpooja_stores" ("shop_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "petpooja_order_relays" (
  "order_id" uuid PRIMARY KEY NOT NULL,
  "shop_id" uuid NOT NULL,
  "integration_id" uuid NOT NULL,
  "rest_id" text NOT NULL,
  "client_order_id" text NOT NULL,
  "state" text DEFAULT 'QUEUED' NOT NULL,
  "petpooja_order_id" text,
  "order_type" text DEFAULT 'H' NOT NULL,
  "self_delivery" boolean DEFAULT false NOT NULL,
  "pos_status" text,
  "pos_status_at" timestamp with time zone,
  "cancel_reason" text,
  "min_prep_minutes" integer,
  "rider_name" text,
  "rider_phone" text,
  "is_modified" boolean DEFAULT false NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "petpooja_order_relays_client_unique" ON "petpooja_order_relays" ("rest_id", "client_order_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_order_relays_shop_idx" ON "petpooja_order_relays" ("shop_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "petpooja_outbox" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "shop_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "dedupe_key" text NOT NULL,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "lease_until" timestamp with time zone,
  "request" jsonb,
  "response" jsonb,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "petpooja_outbox_dedupe_unique" ON "petpooja_outbox" ("dedupe_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_outbox_due_idx" ON "petpooja_outbox" ("status", "next_attempt_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_outbox_order_idx" ON "petpooja_outbox" ("order_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "petpooja_webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "action" text NOT NULL,
  "rest_id" text,
  "shop_id" uuid,
  "order_id" uuid,
  "body" jsonb,
  "http_status" integer NOT NULL,
  "outcome" text,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_webhook_events_rest_idx" ON "petpooja_webhook_events" ("rest_id", "received_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "petpooja_webhook_events_order_idx" ON "petpooja_webhook_events" ("order_id");
--> statement-breakpoint
-- flag petpooja_connector: ON on the test site (gokesari_test) only. gokesari.com stays off until the
-- owner says (owner rule 25-Nov-2026).
INSERT INTO "feature_flags" ("key", "enabled")
SELECT 'petpooja_connector', true WHERE current_database() = 'gokesari_test'
ON CONFLICT ("key") DO UPDATE SET "enabled" = true WHERE current_database() = 'gokesari_test';
