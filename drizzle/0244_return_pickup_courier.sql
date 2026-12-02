-- Return pickups by a courier partner (docs/shadowfax-2026-12, owner 01-Dec-2026): an approved return can be
-- collected by a delivery partner with a return-pickup setup (Shadowfax reverse logistics) instead of a
-- GoKesari rider. The pickup row keeps the partner, its AWB and the partner's latest status.
-- courier_provider_code is not a foreign key (delivery_providers rows can be removed; the code stays as history).
-- Additive only; safe to rerun. Rollback: scripts/rollback-0244-return-pickup-courier.sql.
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_provider_code" text;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_ref" text;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_status" text;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_fee_paise" integer;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_label_url" text;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_tracking_url" text;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_data" jsonb;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_note" text;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_polled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "return_pickups" ADD COLUMN IF NOT EXISTS "courier_delivered_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "return_pickups_courier_ref_unique" ON "return_pickups" ("courier_provider_code", "courier_ref") WHERE "courier_ref" IS NOT NULL;
