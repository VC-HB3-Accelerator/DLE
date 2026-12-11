-- UP Migration
-- Личные CRM-события владельца календаря (не копия conference_sessions)

CREATE TABLE IF NOT EXISTS crm_calendar_events (
  id SERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT crm_calendar_events_not_self CHECK (owner_user_id <> contact_user_id)
);

CREATE INDEX IF NOT EXISTS idx_crm_calendar_events_owner_starts
  ON crm_calendar_events (owner_user_id, starts_at);

CREATE INDEX IF NOT EXISTS idx_crm_calendar_events_owner_contact_starts
  ON crm_calendar_events (owner_user_id, contact_user_id, starts_at);

-- DOWN Migration
-- DROP INDEX IF EXISTS idx_crm_calendar_events_owner_contact_starts;
-- DROP INDEX IF EXISTS idx_crm_calendar_events_owner_starts;
-- DROP TABLE IF EXISTS crm_calendar_events;
