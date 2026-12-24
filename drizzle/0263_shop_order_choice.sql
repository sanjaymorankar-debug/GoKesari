-- docs/shop-order-choice-2026-12: flag shop_order_choice_enabled (slim shop header; Now / Schedule → delivers or
-- pick up → time in the cart). ON on the staging database (test.gokesari.com), OFF on production until the
-- owner switches it on in Admin → Feature flags. No table changes.
INSERT INTO "feature_flags" ("key", "enabled") VALUES
  ('shop_order_choice_enabled', current_database() = 'gokesari_test')
ON CONFLICT DO NOTHING;
