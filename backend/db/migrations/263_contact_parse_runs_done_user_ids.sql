-- Migration: 263_contact_parse_runs_done_user_ids
-- Description: обработанные контакты прогона — продолжение прогона после перезапуска сервера.
-- Date: 2026-11-16

ALTER TABLE contact_parse_runs
  ADD COLUMN IF NOT EXISTS done_user_ids INT[] NOT NULL DEFAULT '{}';
