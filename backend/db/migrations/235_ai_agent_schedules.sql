-- UP Migration
-- Задачи ведущего по расписанию: текст задачи, когда (московское время), заранее разрешённые записи, свой чат.
CREATE TABLE IF NOT EXISTS ai_agent_schedules (
  id SERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL,
  prompt TEXT NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('once', 'daily', 'weekly', 'monthly')),
  time_of_day VARCHAR(5) NOT NULL,
  run_date DATE,
  weekdays SMALLINT[] NOT NULL DEFAULT '{}',
  month_day SMALLINT,
  allow_tools TEXT[] NOT NULL DEFAULT '{}',
  lead_model VARCHAR(200),
  session_id TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  next_run_at TIMESTAMPTZ,
  last_run_at TIMESTAMPTZ,
  last_job_id TEXT,
  last_status VARCHAR(20),
  last_note TEXT,
  unread INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_schedules_due
  ON ai_agent_schedules (next_run_at)
  WHERE enabled;

CREATE INDEX IF NOT EXISTS idx_ai_agent_schedules_owner
  ON ai_agent_schedules (owner_user_id, created_at DESC);

-- DOWN Migration
-- DROP TABLE IF EXISTS ai_agent_schedules;
