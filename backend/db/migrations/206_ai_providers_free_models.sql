-- UP Migration
-- Порядок бесплатных текстовых моделей для оркестратора (ТЗ/в-работе/TZ_AI_ORCHESTRATOR.ru.md, §17.2.4).
ALTER TABLE ai_providers_settings
  ADD COLUMN IF NOT EXISTS free_models TEXT;

COMMENT ON COLUMN ai_providers_settings.free_models IS
  'Id моделей через запятую, по приоритету. Оркестратор берёт первую доступную, при конце бесплатной квоты — следующую.';

-- DOWN Migration
-- ALTER TABLE ai_providers_settings DROP COLUMN IF EXISTS free_models;
