-- Rollback of drizzle/0244_return_pickup_courier.sql (docs/shadowfax-2026-12). Drops the courier columns of
-- return_pickups; courier pickups already booked lose their AWB link (cancel them at the partner first).
BEGIN;
DROP INDEX IF EXISTS "return_pickups_courier_ref_unique";
ALTER TABLE "return_pickups"
  DROP COLUMN IF EXISTS "courier_provider_code",
  DROP COLUMN IF EXISTS "courier_ref",
  DROP COLUMN IF EXISTS "courier_status",
  DROP COLUMN IF EXISTS "courier_fee_paise",
  DROP COLUMN IF EXISTS "courier_label_url",
  DROP COLUMN IF EXISTS "courier_tracking_url",
  DROP COLUMN IF EXISTS "courier_data",
  DROP COLUMN IF EXISTS "courier_note",
  DROP COLUMN IF EXISTS "courier_updated_at",
  DROP COLUMN IF EXISTS "courier_polled_at",
  DROP COLUMN IF EXISTS "courier_delivered_at";
COMMIT;
