-- UP Migration
-- Инстанс-allowlist инструментов ведущего: disabled_tools = выключенные id.
-- Пустой список = все lead-tools из каталога разрешены (обратная совместимость).

CREATE TABLE IF NOT EXISTS orchestrator_instance_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  disabled_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE orchestrator_instance_settings IS
  'Настройки оркестратора на инстанс: выключенные tools ведущего (denylist)';

INSERT INTO orchestrator_instance_settings (id, disabled_tools)
VALUES (1, '[]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- DOWN Migration
-- DROP TABLE IF EXISTS orchestrator_instance_settings;
