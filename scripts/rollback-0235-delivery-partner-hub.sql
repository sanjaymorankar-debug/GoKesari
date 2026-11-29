-- Rollback of drizzle/0235_delivery_partner_hub.sql (docs/delivery-partner-hub-2026-11).
-- Partners added in Admin (custom = true) and their bookings' extra fields are lost.
BEGIN;
DELETE FROM "feature_flags" WHERE "key" = 'delivery_options_compare_enabled';
DROP TABLE IF EXISTS "delivery_option_sets";
DROP TABLE IF EXISTS "delivery_partner_pickups";
ALTER TABLE "delivery_bookings" DROP COLUMN IF EXISTS "label_url";
ALTER TABLE "delivery_bookings" DROP COLUMN IF EXISTS "external_data";
ALTER TABLE "delivery_bookings" DROP COLUMN IF EXISTS "service_name";
ALTER TABLE "delivery_bookings" DROP COLUMN IF EXISTS "service_id";
DELETE FROM "delivery_providers" WHERE "custom" = true;
DROP INDEX IF EXISTS "delivery_providers_webhook_slug_key";
ALTER TABLE "delivery_providers" DROP CONSTRAINT IF EXISTS "delivery_providers_kind_check";
ALTER TABLE "delivery_providers"
  DROP COLUMN IF EXISTS "custom",
  DROP COLUMN IF EXISTS "webhook_slug",
  DROP COLUMN IF EXISTS "coverage",
  DROP COLUMN IF EXISTS "approved_at",
  DROP COLUMN IF EXISTS "approved_by",
  DROP COLUMN IF EXISTS "pending_at",
  DROP COLUMN IF EXISTS "pending_by",
  DROP COLUMN IF EXISTS "pending_connector",
  DROP COLUMN IF EXISTS "connector_version",
  DROP COLUMN IF EXISTS "connector",
  DROP COLUMN IF EXISTS "kind";
COMMIT;
