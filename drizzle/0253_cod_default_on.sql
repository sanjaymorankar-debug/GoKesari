-- Owner, 14-Dec-2026: cash on delivery is on by default for every shop. Owners can still switch it off
-- (Seller Central > Marketing). Safe to re-run.
ALTER TABLE "shops" ALTER COLUMN "cod_enabled" SET DEFAULT true;
--> statement-breakpoint
UPDATE "shops" SET "cod_enabled" = true WHERE "cod_enabled" = false;
