-- UP Migration
-- Помощники ведущего, созданные редактором (ТЗ/в-работе/TZ_AI_ORCHESTRATOR.ru.md, §5.2).
-- Системные агенты остаются в orchestrator/agents/registry.json; здесь — только свои, только чтение.
CREATE TABLE IF NOT EXISTS ai_agents (
  id VARCHAR(40) PRIMARY KEY,
  title VARCHAR(80) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE ai_agents IS 'Помощники ведущего, созданные редактором: промпт и инструменты из белого списка чтения';

-- DOWN Migration
-- DROP TABLE IF EXISTS ai_agents;
