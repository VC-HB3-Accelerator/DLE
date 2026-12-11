-- Migration: 260_login_identity_unique
-- Description: Уникальны только идентификаторы входа — основная почта, Telegram, кошелёк.
--   Неосновная почта, телефон, сайт могут повторяться у разных профилей.
-- Date: 2026-11-13
-- ТЗ: ТЗ/в-работе/TZ_CONTACTS_ACCESS_AND_MESSAGING.ru.md §5.1
-- Шифрование детерминированное: в условие индекса — шифртекст имени провайдера. При смене ключа шифрования
-- индексы пересоздать.

DO $$
DECLARE
  k TEXT := get_encryption_key();
BEGIN
  EXECUTE format(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_user_identities_primary_email ON user_identities (provider_id_encrypted) WHERE is_primary AND provider_encrypted = %L',
    encrypt_text('email', k)
  );
  EXECUTE format(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_user_identities_telegram ON user_identities (provider_id_encrypted) WHERE provider_encrypted = %L',
    encrypt_text('telegram', k)
  );
  EXECUTE format(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_user_identities_wallet ON user_identities (provider_id_encrypted) WHERE provider_encrypted = %L',
    encrypt_text('wallet', k)
  );
END $$;

-- DROP INDEX IF EXISTS uq_user_identities_primary_email;
-- DROP INDEX IF EXISTS uq_user_identities_telegram;
-- DROP INDEX IF EXISTS uq_user_identities_wallet;
