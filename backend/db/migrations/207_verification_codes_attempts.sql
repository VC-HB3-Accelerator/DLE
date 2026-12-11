-- UP Migration
-- Защита кода из письма от подбора: счётчик неверных попыток на код
-- и индекс для подсчёта запросов кода на почту за час.
ALTER TABLE verification_codes
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_verification_codes_provider_created
  ON verification_codes (provider, provider_id, created_at);

COMMENT ON COLUMN verification_codes.attempts IS
  'Неверные попытки ввода; при достижении лимита код помечается used.';

-- DOWN Migration
-- DROP INDEX IF EXISTS idx_verification_codes_provider_created;
-- ALTER TABLE verification_codes DROP COLUMN IF EXISTS attempts;
