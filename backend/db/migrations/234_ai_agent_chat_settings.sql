-- UP Migration
-- Настройки чата ведущего и цены моделей (ТЗ/в-работе/TZ_AI_ORCHESTRATOR.ru.md, §17.2.16–17.2.17).
-- plan_mode — «Сначала план» на весь чат; lead_model — выбранная модель «провайдер:модель», NULL — «Авто».
ALTER TABLE media_agent_sessions
  ADD COLUMN IF NOT EXISTS plan_mode BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lead_model VARCHAR(200);

-- Цены моделей за 1 млн токенов — заполняет редактор; по ним окно считает цену хода.
CREATE TABLE IF NOT EXISTS ai_model_prices (
  provider VARCHAR(40) NOT NULL,
  model VARCHAR(160) NOT NULL,
  input_per_m NUMERIC(14, 4) NOT NULL DEFAULT 0,
  output_per_m NUMERIC(14, 4) NOT NULL DEFAULT 0,
  cached_per_m NUMERIC(14, 4),
  currency VARCHAR(8) NOT NULL DEFAULT 'RUB',
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (provider, model)
);

COMMENT ON TABLE ai_model_prices IS 'Цены текстовых моделей ведущего за 1 млн токенов (вход, выход, кэш) — для цены хода';

-- DOWN Migration
-- DROP TABLE IF EXISTS ai_model_prices;
-- ALTER TABLE media_agent_sessions DROP COLUMN IF EXISTS plan_mode, DROP COLUMN IF EXISTS lead_model;
