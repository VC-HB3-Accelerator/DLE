-- Migration: 256_contact_identity_changes
-- Description: Журнал смены основной почты и отвязки почты при входе
-- Date: 2026-11-13
-- ТЗ: ТЗ/в-работе/TZ_CONTACT_INN_COLUMN_AND_LETTER_FIELDS.ru.md §7.4

CREATE TABLE IF NOT EXISTS contact_identity_changes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'email',
  action TEXT NOT NULL CHECK (action IN ('primary_changed', 'detached_on_login')),
  old_value_encrypted TEXT,
  new_value_encrypted TEXT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  via_code BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_identity_changes_user
  ON contact_identity_changes (user_id, created_at DESC);

COMMENT ON TABLE contact_identity_changes IS 'Смена основной почты (код / редактор) и отвязка неосновной почты при входе';

-- DROP TABLE IF EXISTS contact_identity_changes;
