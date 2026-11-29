-- Rollback of drizzle/0237_shop_staff_duty.sql (docs/shop-staff-duty-2026-11).
-- Staff locations and duty times are lost; is_available (on duty) is kept as it is.
BEGIN;
DELETE FROM "platform_settings" WHERE "key" = 'shopStaffDuty';
DROP INDEX IF EXISTS "shop_delivery_staff_on_duty_idx";
DROP INDEX IF EXISTS "shop_delivery_staff_phone_idx";
ALTER TABLE "shop_delivery_staff"
  DROP COLUMN IF EXISTS "linked_user_id",
  DROP COLUMN IF EXISTS "duty_changed_by",
  DROP COLUMN IF EXISTS "on_duty_since",
  DROP COLUMN IF EXISTS "last_location_at",
  DROP COLUMN IF EXISTS "last_longitude",
  DROP COLUMN IF EXISTS "last_latitude";
COMMIT;
