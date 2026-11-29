-- UX audit phase 2 (owner brief 29-Nov-2026; docs/ux-audit-2026-11/README.md): the admin "Fix data" queue.
-- Additive only. Rollback: scripts/rollback-0235-data-fix-queue.sql.
--
-- A scan proposes corrections to shop records (name casing / spelling, address inside the name, city from
-- the PIN code, shop type against the name) and to the product master (impossible "1 g" packs, duplicate
-- name + brand + pack, placeholder items, brand casing). Nothing changes until an operator / admin applies
-- a proposal; the row keeps the old value (the backup), so every applied fix can be undone.
CREATE TABLE IF NOT EXISTS "data_fix_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" uuid NOT NULL,
  "field" text NOT NULL,
  "old_value" jsonb,
  "new_value" jsonb,
  "reason" text NOT NULL,
  "status" text DEFAULT 'OPEN' NOT NULL,
  "detail" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamp with time zone,
  "reverted_at" timestamp with time zone,
  CONSTRAINT "data_fix_proposals_status_valid" CHECK ("status" IN ('OPEN','APPLIED','REJECTED','REVERTED')),
  CONSTRAINT "data_fix_proposals_entity_valid" CHECK ("entity_type" IN ('shop','product','brand'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "data_fix_proposals_open_uq" ON "data_fix_proposals" ("kind", "entity_id", "field") WHERE "status" = 'OPEN';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "data_fix_proposals_status_idx" ON "data_fix_proposals" ("status", "created_at");
--> statement-breakpoint
-- The phase 2 switch, on for the test site only (merged into the 0234 row; gokesari.com unchanged).
UPDATE "platform_settings" SET "value" = "value" || '{"oneProductsScreen": true, "onboardingSevenSteps": true, "shopPageActions": true, "compactShopList": true}'::jsonb, "updated_at" = now()
WHERE "key" = 'uxAudit2026' AND current_database() = 'gokesari_test';
