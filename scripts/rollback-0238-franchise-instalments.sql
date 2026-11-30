-- Rollback of drizzle/0238_franchise_instalments.sql. Run only when no booking was paid in instalments
-- (check: SELECT count(*) FROM franchise_bookings WHERE instalment_count IS NOT NULL).
DROP TABLE IF EXISTS "franchise_booking_instalments";
ALTER TABLE "franchise_bookings" DROP COLUMN IF EXISTS "fully_paid_at";
ALTER TABLE "franchise_bookings" DROP COLUMN IF EXISTS "instalment_count";
