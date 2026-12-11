-- UP Migration
-- Память ведущего: устойчивые правила и поправки редактора, которые ведущий учитывает в каждом чате
-- (ТЗ/в-работе/TZ_AI_ORCHESTRATOR.ru.md, §17.2.11). Своя у каждого редактора.
CREATE TABLE IF NOT EXISTS ai_agent_memory (
  id VARCHAR(40) PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'manual',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_memory_owner ON ai_agent_memory (owner_user_id, created_at);

COMMENT ON TABLE ai_agent_memory IS 'Заметки редактора для ведущего агента: добавляет редактор или ведущий после «да»';

-- DOWN Migration
-- DROP TABLE IF EXISTS ai_agent_memory;
