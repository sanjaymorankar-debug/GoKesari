-- Dealer commission paid from GoKesari's own SBI account (owner, 20-Dec-2026; docs/dealer-sbi-payout-2026-12).
--   dealer_bank_runs       one payment file given to the bank
--   dealer_bank_run_items  its payouts; the bank line (name, account, IFSC) is kept encrypted, so a second
--                          download is the same file even when the dealer changes his bank account meanwhile
-- A payout is in at most one open or paid line (unique index): it can never be in two files waiting at the bank.
-- Additive, safe to re-run. Rollback: scripts/rollback-0258-dealer-bank-runs.sql.
CREATE TABLE IF NOT EXISTS "dealer_bank_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "run_number" serial NOT NULL UNIQUE,
  "status" text NOT NULL DEFAULT 'WITH_BANK' CHECK ("status" IN ('WITH_BANK', 'DONE', 'CANCELLED')),
  "pay_date" date NOT NULL,
  "item_count" integer NOT NULL,
  "total_paise" bigint NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "cancelled_by" uuid,
  "cancelled_at" timestamptz,
  "cancel_reason" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dealer_bank_run_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "run_id" uuid NOT NULL REFERENCES "dealer_bank_runs" ("id") ON DELETE RESTRICT,
  "payout_id" uuid NOT NULL REFERENCES "dealer_payout_batches" ("id") ON DELETE RESTRICT,
  "reference" text NOT NULL UNIQUE,
  "amount_paise" bigint NOT NULL CHECK ("amount_paise" > 0),
  "bank_line_enc" text NOT NULL,
  "bank_key" text NOT NULL,
  "account_last4" text NOT NULL,
  "payee_name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'WITH_BANK' CHECK ("status" IN ('WITH_BANK', 'PAID', 'REJECTED', 'CANCELLED')),
  "utr" text,
  "failure_reason" text,
  "settled_by" uuid,
  "settled_at" timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dealer_bank_run_items_payout_open" ON "dealer_bank_run_items" ("payout_id") WHERE "status" IN ('WITH_BANK', 'PAID');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dealer_bank_run_items_run_idx" ON "dealer_bank_run_items" ("run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dealer_bank_run_items_bank_key_idx" ON "dealer_bank_run_items" ("bank_key") WHERE "status" = 'PAID';
