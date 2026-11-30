-- Free-trial registration coupons (owner, 30-Nov-2026; docs/trial-coupon-2026-11).
--   * registration_fee_coupons.discount_type may be TRIAL, with trial_days (1–366):
--     the owner pays nothing at registration and the shop's registration is valid
--     for trial_days from go-live; then the standard yearly fee is due as a renewal.
--   * shops.registration_trial_days: the trial days, snapshotted when the shop is
--     registered with such a coupon (the coupon may be edited later).
--   * shop_membership_periods.kind may be TRIAL (that free period, fee 0).
-- Safe to rerun.
ALTER TABLE "registration_fee_coupons" ADD COLUMN IF NOT EXISTS "trial_days" integer;--> statement-breakpoint
ALTER TABLE "registration_fee_coupons" DROP CONSTRAINT IF EXISTS "registration_fee_coupons_amount_valid";--> statement-breakpoint
ALTER TABLE "registration_fee_coupons" ADD CONSTRAINT "registration_fee_coupons_amount_valid" CHECK (
  ("discount_type" = 'FLAT' AND "flat_paise" > 0)
  OR ("discount_type" = 'PERCENT' AND "percent" BETWEEN 1 AND 100)
  OR ("discount_type" = 'TRIAL' AND "trial_days" BETWEEN 1 AND 366)
);--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "registration_trial_days" integer;--> statement-breakpoint
ALTER TABLE "shop_membership_periods" DROP CONSTRAINT IF EXISTS "shop_membership_periods_kind";--> statement-breakpoint
ALTER TABLE "shop_membership_periods" ADD CONSTRAINT "shop_membership_periods_kind" CHECK ("kind" IN ('REGISTRATION', 'RENEWAL', 'LEGACY', 'TRIAL'));
