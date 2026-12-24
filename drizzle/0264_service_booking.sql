-- docs/service-booking-2026-12: appointment booking for service shops (repairs, printing, tent house, events).
-- 1. Booking categories the service shop types had no match for (the existing ones stay; nothing is renamed).
INSERT INTO "consult_categories" ("name", "slug", "group_name", "required_doc", "required_doc_label", "default_modes", "sac_code", "sensitive", "sort_order")
SELECT v.name, v.slug, v.grp, v.doc, v.doc_label, v.modes::text[], v.sac, v.sens, v.sort
FROM (VALUES
  ('Mobile Phone Repair', 'mobile-repair', 'Home services', 'NONE', NULL, '{IN_PERSON,HOME_VISIT}', '998714', false, 72),
  ('Printing / Photocopy', 'printing-photocopy', 'Shop services', 'NONE', NULL, '{IN_PERSON}', '998912', false, 80),
  ('Tent House / Decoration', 'tent-house', 'Events', 'NONE', NULL, '{IN_PERSON,HOME_VISIT}', '997329', false, 85),
  ('Event Management', 'event-management', 'Events', 'NONE', NULL, '{IN_PERSON,HOME_VISIT,PHONE}', '998596', false, 86)
) AS v(name, slug, grp, doc, doc_label, modes, sac, sens, sort)
WHERE NOT EXISTS (SELECT 1 FROM "consult_categories" c WHERE c."slug" = v.slug OR lower(c."name") = lower(v.name));
--> statement-breakpoint

-- 2. Flag service_booking_enabled: ON on the staging database (test.gokesari.com), OFF on production until the
--    owner switches it on in Admin → Feature flags.
INSERT INTO "feature_flags" ("key", "enabled") VALUES
  ('service_booking_enabled', current_database() = 'gokesari_test')
ON CONFLICT DO NOTHING;
