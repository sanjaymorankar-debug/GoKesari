-- All verification checks through Cashfree (owner, 23-Dec-2026: "all check to be shifted to cashfree").
-- Code defaults now: sellerVerification.cashfreeDocTypes = PAN, GSTIN, Udyam (FSSAI was already Cashfree) and
-- identityVerification.provider = "cashfree". A site where these rules were saved in Admin → Settings keeps its
-- saved values over the code defaults, so the saved values are changed here: cashfreeDocTypes to all three, a
-- saved fssaiProvider "kyc_provider" to "cashfree", identityVerification.provider "kyc_provider" to "cashfree"
-- (a saved "mock" stays). PAN / GSTIN / Udyam checks then go to Cashfree for shops, delivery partners, dealers
-- and shop GST registrations. Shop Act has no online check anywhere and stays with an admin. Logged like an
-- admin's change. To go back: Admin → Settings (audited).
WITH "before" AS (
  SELECT "key", "value"
  FROM "platform_settings"
  WHERE "key" = 'sellerVerification'
    AND (
      "value"->'cashfreeDocTypes' IS DISTINCT FROM '["PAN","GSTIN","UDYAM"]'::jsonb
      OR "value"->>'fssaiProvider' = 'kyc_provider'
    )
  FOR UPDATE
), "changed" AS (
  UPDATE "platform_settings" p
  SET "value" = jsonb_set(
        jsonb_set(p."value", '{cashfreeDocTypes}', '["PAN","GSTIN","UDYAM"]'::jsonb, true),
        '{fssaiProvider}', '"cashfree"'::jsonb, true),
      "updated_by" = NULL,
      "updated_at" = now()
  FROM "before" b
  WHERE p."key" = b."key"
  RETURNING b."value" AS "previous_value", p."value" AS "new_value"
)
INSERT INTO "audit_logs" ("action", "entity_type", "entity_id", "previous_value", "new_value")
SELECT 'setting.changed', 'platform_setting', 'sellerVerification', "previous_value", "new_value" FROM "changed";
--> statement-breakpoint
WITH "before" AS (
  SELECT "key", "value"
  FROM "platform_settings"
  WHERE "key" = 'identityVerification'
    AND "value"->>'provider' = 'kyc_provider'
  FOR UPDATE
), "changed" AS (
  UPDATE "platform_settings" p
  SET "value" = jsonb_set(p."value", '{provider}', '"cashfree"'::jsonb, true),
      "updated_by" = NULL,
      "updated_at" = now()
  FROM "before" b
  WHERE p."key" = b."key"
  RETURNING b."value" AS "previous_value", p."value" AS "new_value"
)
INSERT INTO "audit_logs" ("action", "entity_type", "entity_id", "previous_value", "new_value")
SELECT 'setting.changed', 'platform_setting', 'identityVerification', "previous_value", "new_value" FROM "changed";
