-- UP: провайдер реестра юрлиц для enrich_contact (код из api_integrations, не LLM provider)
ALTER TABLE contact_site_parser_settings
  ADD COLUMN IF NOT EXISTS registry_provider_code VARCHAR(64) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS registry_fallback_codes TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN contact_site_parser_settings.registry_provider_code IS
  'Код API-интеграции (checko/dadata/…); пусто = registry lookup выкл.';
COMMENT ON COLUMN contact_site_parser_settings.registry_fallback_codes IS
  'Опционально: коды через запятую, явный fallback после primary.';

-- DOWN
-- ALTER TABLE contact_site_parser_settings
--   DROP COLUMN IF EXISTS registry_provider_code,
--   DROP COLUMN IF EXISTS registry_fallback_codes;
