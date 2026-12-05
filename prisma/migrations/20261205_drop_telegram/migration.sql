-- Telegram tidak dipakai lagi; kode pemakainya sudah dihapus pada rilis sebelumnya.
-- Deploy HANYA setelah rilis penghapusan kode live dan worker asisten di-restart,
-- dan setelah backup pg_dump -t "Telegram*" per database.
-- IF EXISTS: tabel asisten ada di DB utama, tabel Mini App di DB tenant.
DROP TABLE IF EXISTS "TelegramIdentity" CASCADE;
DROP TABLE IF EXISTS "TelegramLinkToken" CASCADE;
DROP TABLE IF EXISTS "TelegramUpdateLog" CASCADE;
DROP TABLE IF EXISTS "TelegramAssistantLink" CASCADE;
DROP TABLE IF EXISTS "TelegramAssistantLinkToken" CASCADE;
DROP TABLE IF EXISTS "TelegramAssistantAuditLog" CASCADE;
DROP TABLE IF EXISTS "TelegramNotificationPreference" CASCADE;
DROP TABLE IF EXISTS "TelegramNotificationLog" CASCADE;
DROP TABLE IF EXISTS "TelegramMiniAppSession" CASCADE;
DROP TABLE IF EXISTS "TelegramAuditLog" CASCADE;

DROP TYPE IF EXISTS "TelegramIdentityStatus";
DROP TYPE IF EXISTS "TelegramAssistantLinkStatus";
DROP TYPE IF EXISTS "TelegramAssistantLinkTokenStatus";
DROP TYPE IF EXISTS "TelegramAssistantUpdateStatus";
DROP TYPE IF EXISTS "TelegramAssistantAuditAction";
DROP TYPE IF EXISTS "TelegramNotificationStatus";
DROP TYPE IF EXISTS "TelegramAuditAction";
