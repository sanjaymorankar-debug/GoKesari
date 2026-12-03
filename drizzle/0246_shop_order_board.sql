-- Shop order board (docs/shop-order-board-2026-12, owner 02-Dec-2026): Seller Central → Orders as stage tabs
-- (New, Preparing, Ready, Out for delivery, Scheduled, Completed), order search and one next-step button per
-- order card. No new table or order status: the board reads the existing statuses and calls the existing APIs.
-- Flag shop_order_board_enabled: ON on the staging database, OFF on production until the owner says.
-- Safe to rerun. Rollback: DELETE FROM "feature_flags" WHERE "key" = 'shop_order_board_enabled';
INSERT INTO "feature_flags" ("key", "enabled") VALUES
  ('shop_order_board_enabled', current_database() = 'gokesari_test')
ON CONFLICT DO NOTHING;
