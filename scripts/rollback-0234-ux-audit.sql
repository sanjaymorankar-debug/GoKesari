-- Rollback of drizzle/0234_ux_audit.sql. Notify-me requests are lost; nothing else depends on them.
DROP TABLE IF EXISTS "notify_requests";
DELETE FROM "platform_settings" WHERE "key" = 'uxAudit2026';
