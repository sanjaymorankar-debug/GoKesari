-- 06-Dec-2026 (owner): "remove sign in via SMS" — a shop owner accepts the seller agreements with the tick box and
-- their typed name in Seller Central, without an SMS code. New signature_method 'TICK_ACCEPT' (the registration's
-- 'REGISTRATION_ACCEPT' and the old 'SMS_OTP' rows stay as they are).
ALTER TABLE "legal_acceptances" DROP CONSTRAINT IF EXISTS "legal_acceptances_signature_method_check";
--> statement-breakpoint
ALTER TABLE "legal_acceptances" ADD CONSTRAINT "legal_acceptances_signature_method_check" CHECK ("signature_method" IN ('SMS_OTP', 'REGISTRATION_ACCEPT', 'TICK_ACCEPT'));
--> statement-breakpoint
ALTER TABLE "legal_signing_requests" DROP CONSTRAINT IF EXISTS "legal_signing_requests_signature_method_check";
--> statement-breakpoint
ALTER TABLE "legal_signing_requests" ADD CONSTRAINT "legal_signing_requests_signature_method_check" CHECK ("signature_method" IN ('SMS_OTP', 'REGISTRATION_ACCEPT', 'TICK_ACCEPT'));
