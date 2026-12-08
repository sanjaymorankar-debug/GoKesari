-- 08-Dec-2026 (owner): a shop can open 24 hours but deliver only at set times (e.g. 9 AM–9 PM).
-- Same shape as opening_hours; an empty list keeps today's behaviour (delivery whenever the shop is open).
ALTER TABLE "shops" ADD COLUMN IF NOT EXISTS "delivery_hours" jsonb DEFAULT '[]'::jsonb NOT NULL;
