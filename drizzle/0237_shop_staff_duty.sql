-- Shop delivery staff: their own On duty / Off duty switch (29-Nov-2026; docs/shop-staff-duty-2026-11/README.md).
-- Additive only and safe to re-run. Rollback: scripts/rollback-0237-shop-staff-duty.sql.
--
-- * shop_delivery_staff: the staff member's last phone location and its time, when the current duty
--   started, who changed it last (STAFF / OWNER / AUTO) and the account that signed in with the staff
--   member's mobile (linked on first use of /delivery-staff/duty).
-- * rule shopStaffDuty: ON on the test site (gokesari_test) only. gokesari.com keeps the code default
--   (OFF) until the owner says (owner rule 25-Nov-2026).
ALTER TABLE "shop_delivery_staff" ADD COLUMN IF NOT EXISTS "last_latitude" double precision;
--> statement-breakpoint
ALTER TABLE "shop_delivery_staff" ADD COLUMN IF NOT EXISTS "last_longitude" double precision;
--> statement-breakpoint
ALTER TABLE "shop_delivery_staff" ADD COLUMN IF NOT EXISTS "last_location_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "shop_delivery_staff" ADD COLUMN IF NOT EXISTS "on_duty_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "shop_delivery_staff" ADD COLUMN IF NOT EXISTS "duty_changed_by" text;
--> statement-breakpoint
ALTER TABLE "shop_delivery_staff" ADD COLUMN IF NOT EXISTS "linked_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_delivery_staff_phone_idx" ON "shop_delivery_staff" ("phone_e164");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shop_delivery_staff_on_duty_idx" ON "shop_delivery_staff" ("last_location_at") WHERE "is_available" = true AND "is_active" = true;
--> statement-breakpoint
INSERT INTO "platform_settings" ("key", "value", "updated_at")
SELECT 'shopStaffDuty', jsonb_build_object('enabled', true, 'maxLocationAgeMinutes', 15), now()
WHERE current_database() = 'gokesari_test'
ON CONFLICT ("key") DO NOTHING;
