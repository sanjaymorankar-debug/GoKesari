-- Delivery partner calls keep a redacted copy of what was sent and answered (12-Dec-2026).
-- Safe to re-run. Bodies are scrubbed in code (src/server/delivery/providers/trace.ts): no tokens, no personal
-- details, 4000 characters at most per body. Old rows stay NULL.
ALTER TABLE "delivery_api_logs" ADD COLUMN IF NOT EXISTS "trace" jsonb;
