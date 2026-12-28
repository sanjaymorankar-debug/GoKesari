-- Delivery partners' Aadhaar through Cashfree's DigiLocker (owner, 23-Dec-2026: "switch rider Aadhaar check to
-- Cashfree"; KYC through Cashfree only). The code default of rule riderVerification.digilockerProvider is now
-- "cashfree". A site where the rule was saved in Admin → Settings keeps its saved values over the code defaults,
-- so a saved "kyc_provider" (Sandbox.co.in) is set to "cashfree" here. A saved "mock" (test.gokesari.com, local
-- work) is left alone. Checks already Verified stay valid; a DigiLocker session already open with Sandbox is
-- still settled through Sandbox (the check row records its provider). Logged like an admin's change.
-- To go back: Admin → Settings → riderVerification → digilockerProvider = kyc_provider (audited).
WITH "before" AS (
  SELECT "key", "value"
  FROM "platform_settings"
  WHERE "key" = 'riderVerification'
    AND "value"->>'digilockerProvider' = 'kyc_provider'
  FOR UPDATE
), "changed" AS (
  UPDATE "platform_settings" p
  SET "value" = jsonb_set(p."value", '{digilockerProvider}', '"cashfree"'::jsonb, true),
      "updated_by" = NULL,
      "updated_at" = now()
  FROM "before" b
  WHERE p."key" = b."key"
  RETURNING b."value" AS "previous_value", p."value" AS "new_value"
)
INSERT INTO "audit_logs" ("action", "entity_type", "entity_id", "previous_value", "new_value")
SELECT 'setting.changed', 'platform_setting', 'riderVerification', "previous_value", "new_value" FROM "changed";
