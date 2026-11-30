-- Franchise fee in instalments (owner, 30-Nov-2026; docs/franchise/INSTALMENTS.md): a new franchise is paid in
-- full, or as an advance (25%) and then 3 or 6 monthly instalments. Additive only and safe to re-run.
-- Rollback: scripts/rollback-0239-franchise-instalments.sql.
--
-- * franchise_bookings.instalment_count (null = paid in full) and fully_paid_at.
-- * franchise_booking_instalments: the schedule (seq 0 = advance), each with its own payment.
-- * The settings live in the franchise config (instalmentsEnabled …, code default OFF). A new config version
--   turns them ON on the test site (gokesari_test) and on gokesari.com (gokesari): owner, 30-Nov-2026 12.50 IST,
--   "switch EMI on for production after release". Other databases (CI, local) keep the code default OFF.
ALTER TABLE "franchise_bookings" ADD COLUMN IF NOT EXISTS "instalment_count" smallint;
--> statement-breakpoint
ALTER TABLE "franchise_bookings" ADD COLUMN IF NOT EXISTS "fully_paid_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "franchise_booking_instalments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "franchise_bookings"("id") ON DELETE CASCADE,
  "owner_dealer_id" uuid NOT NULL REFERENCES "dealers"("id"),
  "seq" smallint NOT NULL CHECK ("seq" >= 0),
  "amount_paise" bigint NOT NULL CHECK ("amount_paise" > 0),
  "due_at" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'DUE' NOT NULL CHECK ("status" IN ('DUE', 'PAID', 'CANCELLED', 'WAIVED')),
  "payment_intent_id" uuid,
  "paid_at" timestamp with time zone,
  "note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "franchise_booking_instalments_seq_uq" ON "franchise_booking_instalments" ("booking_id", "seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "franchise_booking_instalments_due_idx" ON "franchise_booking_instalments" ("due_at") WHERE "status" = 'DUE';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "franchise_booking_instalments_owner_idx" ON "franchise_booking_instalments" ("owner_dealer_id");
--> statement-breakpoint
INSERT INTO "franchise_config_versions" ("version", "effective_from", "config", "reason")
SELECT (SELECT max("version") FROM "franchise_config_versions") + 1, now(), latest."config" || '{"instalmentsEnabled": true}'::jsonb, 'Franchise fee in instalments ON (owner 30-Nov-2026; migration 0239)'
FROM (SELECT "config" FROM "franchise_config_versions" WHERE "effective_from" <= now() ORDER BY "effective_from" DESC, "version" DESC LIMIT 1) latest
WHERE current_database() IN ('gokesari_test', 'gokesari')
  AND NOT COALESCE((latest."config" ->> 'instalmentsEnabled')::boolean, false);
--> statement-breakpoint
-- A config version already scheduled for later (money settings start on the 1st) keeps the switch ON too.
UPDATE "franchise_config_versions" SET "config" = "config" || '{"instalmentsEnabled": true}'::jsonb
WHERE "effective_from" > now()
  AND current_database() IN ('gokesari_test', 'gokesari')
  AND NOT COALESCE(("config" ->> 'instalmentsEnabled')::boolean, false);
