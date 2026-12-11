-- Обязательная подпись Ed25519 для пакетов обновления.

ALTER TABLE update_releases
  ADD COLUMN IF NOT EXISTS pack_signature TEXT,
  ADD COLUMN IF NOT EXISTS signing_key_id TEXT;

COMMENT ON COLUMN update_releases.pack_signature IS
  'Ed25519-подпись канонических version, SHA-256 и размера пакета в base64';

COMMENT ON COLUMN update_releases.signing_key_id IS
  'Идентификатор публичного ключа, которым проверяется pack_signature';

-- Старые выпуски намеренно остаются без подписи и не могут быть выданы клиентам,
-- пока администратор не подпишет их и не заполнит оба поля.

-- DOWN
-- ALTER TABLE update_releases
--   DROP COLUMN IF EXISTS signing_key_id,
--   DROP COLUMN IF EXISTS pack_signature;
