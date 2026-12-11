-- Migration: 264_inbound_calls
-- Description: Входящие аудиозвонки гость → редактор: журнал попыток + пул из двух линий
-- Date: 2026-11-18
-- ТЗ: ТЗ/новые/TZ_GUEST_EDITOR_AUDIO_INBOUND.ru.md §2.2, §13.2

CREATE TABLE IF NOT EXISTS inbound_calls (
  id UUID PRIMARY KEY,
  caller_guest_id TEXT,
  caller_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  contact_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  caller_ip TEXT,
  page_id INTEGER,
  page_title TEXT,
  status TEXT NOT NULL DEFAULT 'dialing'
    CHECK (status IN ('dialing', 'queued', 'ringing', 'live', 'ended')),
  outcome TEXT
    CHECK (outcome IS NULL OR outcome IN (
      'answered', 'missed', 'declined', 'queue_timeout', 'caller_cancelled',
      'no_lines', 'rate_limited', 'no_mic', 'dropped'
    )),
  came_from_queue BOOLEAN NOT NULL DEFAULT FALSE,
  rung_user_ids INTEGER[] NOT NULL DEFAULT '{}',
  declined_user_ids INTEGER[] NOT NULL DEFAULT '{}',
  answered_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  queued_at TIMESTAMPTZ,
  ring_started_at TIMESTAMPTZ,
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  deadline_at TIMESTAMPTZ,
  room_name TEXT,
  recording TEXT NOT NULL DEFAULT 'none'
    CHECK (recording IN ('none', 'saved', 'partial', 'failed', 'skipped_disk')),
  recording_path TEXT,
  recording_bytes INTEGER,
  handoff_ai BOOLEAN NOT NULL DEFAULT FALSE,
  contact_phone_encrypted TEXT,
  contact_telegram_encrypted TEXT,
  contact_left_at TIMESTAMPTZ,
  seen BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS inbound_calls_active_idx
  ON inbound_calls (status, created_at) WHERE status <> 'ended';
CREATE INDEX IF NOT EXISTS inbound_calls_created_idx
  ON inbound_calls (created_at DESC);
CREATE INDEX IF NOT EXISTS inbound_calls_guest_created_idx
  ON inbound_calls (caller_guest_id, created_at) WHERE caller_guest_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbound_calls_user_created_idx
  ON inbound_calls (caller_user_id, created_at) WHERE caller_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS inbound_calls_ip_created_idx
  ON inbound_calls (caller_ip, created_at) WHERE caller_ip IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS inbound_calls_one_active_guest_uidx
  ON inbound_calls (caller_guest_id) WHERE status <> 'ended' AND caller_guest_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS inbound_calls_one_active_user_uidx
  ON inbound_calls (caller_user_id) WHERE status <> 'ended' AND caller_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS inbound_call_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pool_user_ids INTEGER[] NOT NULL DEFAULT '{}',
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO inbound_call_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- DROP TABLE IF EXISTS inbound_call_settings;
-- DROP TABLE IF EXISTS inbound_calls;
