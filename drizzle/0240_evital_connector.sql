-- eVitalRx connector (30-Nov-2026; docs/shop-software-integration-2026-11/EVITAL.md). Safe to re-run.
-- The provider is a text enum (shop_integrations.provider), so "EVITAL" needs no column change.
-- * flag evital_connector: ON on the test site (gokesari_test) only. gokesari.com stays off until the
--   owner says (owner rule 25-Nov-2026).
INSERT INTO "feature_flags" ("key", "enabled")
SELECT 'evital_connector', true WHERE current_database() = 'gokesari_test'
ON CONFLICT ("key") DO UPDATE SET "enabled" = true WHERE current_database() = 'gokesari_test';
