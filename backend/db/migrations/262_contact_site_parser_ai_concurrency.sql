-- Migration: 262_contact_site_parser_ai_concurrency
-- Description: сколько контактов ИИ-парсер обрабатывает одновременно (поиск Google идёт через один браузер).
-- Date: 2026-11-15
-- ТЗ: ТЗ/в-работе/TZ_CONTACT_PARSER_AI.ru.md §6

ALTER TABLE contact_site_parser_settings
  ADD COLUMN IF NOT EXISTS ai_concurrency INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'contact_site_parser_settings_ai_concurrency_chk'
  ) THEN
    ALTER TABLE contact_site_parser_settings
      ADD CONSTRAINT contact_site_parser_settings_ai_concurrency_chk
      CHECK (ai_concurrency >= 1 AND ai_concurrency <= 3);
  END IF;
END $$;
