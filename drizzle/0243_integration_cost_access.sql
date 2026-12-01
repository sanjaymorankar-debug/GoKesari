-- Purchase prices from the shop's software stay private (owner, 01-Dec-2026): GoKesari support sees
-- them only for a support ticket the shop owner has approved, quoting that ticket's number.
-- One row per (shop, ticket); the approval ends when the owner stops it, after 7 days, or when the
-- ticket is resolved or closed (checked on every view). Every view is in the audit log.
-- shop_id has no foreign key (seller and customer tables are not linked). Safe to rerun.
CREATE TABLE IF NOT EXISTS "integration_cost_access" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "shop_id" uuid NOT NULL,
  "ticket_id" uuid NOT NULL REFERENCES "support_tickets"("id") ON DELETE CASCADE,
  "approved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "integration_cost_access_shop_ticket_unique" ON "integration_cost_access" ("shop_id", "ticket_id");
