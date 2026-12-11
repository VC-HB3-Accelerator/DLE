-- Migration: 261_contact_parse_runs_mode
-- Description: режим прогона парсера контактов — legacy (детерминированный) или ai (ИИ-парсер).
-- Date: 2026-11-15
-- ТЗ: ТЗ/в-работе/TZ_CONTACT_PARSER_AI.ru.md §8–§10

ALTER TABLE contact_parse_runs
  ADD COLUMN IF NOT EXISTS mode VARCHAR(16) NOT NULL DEFAULT 'legacy';
