-- UP Migration
-- TZ_CALL_PEER_CONFIRM: запрос на слот ждёт accept peer
ALTER TABLE conference_sessions
  DROP CONSTRAINT IF EXISTS conference_sessions_status_check;

ALTER TABLE conference_sessions
  ADD CONSTRAINT conference_sessions_status_check
  CHECK (status IN ('draft', 'pending_confirm', 'scheduled', 'live', 'ended', 'cancelled'));

-- Занятые слоты: pending_confirm блокирует интервал наряду с draft/scheduled/live
DROP INDEX IF EXISTS conference_sessions_active_schedule_idx;
CREATE INDEX conference_sessions_active_schedule_idx
  ON conference_sessions (scheduled_at)
  WHERE scheduled_at IS NOT NULL
    AND status IN ('draft', 'pending_confirm', 'scheduled', 'live');

-- DOWN Migration
-- ALTER TABLE conference_sessions DROP CONSTRAINT IF EXISTS conference_sessions_status_check;
-- ALTER TABLE conference_sessions ADD CONSTRAINT conference_sessions_status_check
--   CHECK (status IN ('draft', 'scheduled', 'live', 'ended', 'cancelled'));
-- DROP INDEX IF EXISTS conference_sessions_active_schedule_idx;
-- CREATE INDEX conference_sessions_active_schedule_idx ON conference_sessions (scheduled_at)
--   WHERE scheduled_at IS NOT NULL AND status IN ('draft', 'scheduled', 'live');
