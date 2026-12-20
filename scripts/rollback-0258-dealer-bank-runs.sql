-- Rollback of 0258. First settle every open run (mark paid / rejected, or cancel it) so no payout is left
-- PROCESSING with provider BANK_FILE, and deploy the previous release.
DROP TABLE IF EXISTS "dealer_bank_run_items";
DROP TABLE IF EXISTS "dealer_bank_runs";
