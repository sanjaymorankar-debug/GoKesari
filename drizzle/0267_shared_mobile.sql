-- Shared mobile numbers (owner, 30-Dec-2026). Safe to re-run.
-- A number listed in the rule "mobileExceptions" may be carried by several accounts: the first keeps
-- phone_shared = false (it stays unique, and a mobile sign-in opens it); later ones are marked true.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phone_shared" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION users_mark_shared_phone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.phone_e164 IS NOT DISTINCT FROM OLD.phone_e164 THEN
    RETURN NEW;
  END IF;
  NEW.phone_shared := NEW.phone_e164 IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM platform_settings s
      WHERE s.key = 'mobileExceptions' AND jsonb_exists(s.value -> 'mobiles', right(NEW.phone_e164, 10)))
    AND EXISTS (
      SELECT 1 FROM users u
      WHERE u.phone_e164 = NEW.phone_e164 AND u.deleted_at IS NULL AND NOT u.phone_shared AND u.id <> NEW.id);
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "users_mark_shared_phone" ON "users";
--> statement-breakpoint
CREATE TRIGGER "users_mark_shared_phone" BEFORE INSERT OR UPDATE OF "phone_e164" ON "users"
  FOR EACH ROW EXECUTE FUNCTION users_mark_shared_phone();
--> statement-breakpoint
-- test.gokesari.com replaced the unique index with a plain one (rule testSiteAuthRelax): leave it that way.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'users_phone_e164_unique') THEN
    DROP INDEX "users_phone_e164_unique";
    CREATE UNIQUE INDEX "users_phone_e164_unique" ON "users" ("phone_e164")
      WHERE "phone_e164" IS NOT NULL AND "deleted_at" IS NULL AND NOT "phone_shared";
  END IF;
END
$$;
