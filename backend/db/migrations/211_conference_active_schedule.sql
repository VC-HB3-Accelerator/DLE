CREATE INDEX IF NOT EXISTS conference_sessions_active_schedule_idx
  ON conference_sessions (scheduled_at)
  WHERE scheduled_at IS NOT NULL
    AND status IN ('draft', 'scheduled', 'live');
