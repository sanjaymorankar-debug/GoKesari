-- gokesari.com only (owner, 23-Dec-2026): FSSAI online checks on hold and delivery partners' Aadhaar verification
-- disabled, each as a setting the admin switches on later in Admin → Settings:
--   sellerVerification.fssaiProvider = 'off'  (FSSAI goes to an admin's review; no Cashfree call, no re-check)
--   riderVerification.aadhaarMethod  = 'off'  (no Aadhaar check offered or needed; KYC = PAN alone)
-- Saved values merge onto the code defaults, so only these two keys are written. test.gokesari.com keeps its
-- values (checks on there). To start them: Admin → Settings → sellerVerification.fssaiProvider = cashfree,
-- riderVerification.aadhaarMethod = digilocker (audited). Logged like an admin's change.
WITH "changed" AS (
  INSERT INTO "platform_settings" ("key", "value", "updated_at")
  SELECT k, v, now()
  FROM (VALUES
    ('sellerVerification', '{"fssaiProvider":"off"}'::jsonb),
    ('riderVerification', '{"aadhaarMethod":"off"}'::jsonb)
  ) AS t(k, v)
  WHERE current_database() = 'gokesari'
  ON CONFLICT ("key") DO UPDATE
    SET "value" = "platform_settings"."value" || EXCLUDED."value",
        "updated_by" = NULL,
        "updated_at" = now()
  RETURNING "key", "value"
)
INSERT INTO "audit_logs" ("action", "entity_type", "entity_id", "previous_value", "new_value")
SELECT 'setting.changed', 'platform_setting', "key", NULL, "value" FROM "changed";
