-- Внешние витрины магазина (TZ_STORE_EXTERNAL_SOURCES, этап 1):
-- подключение публичного каталога другого DLE-магазина; карточки в store_products не копируются.

CREATE TABLE IF NOT EXISTS store_external_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  base_url TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  selection_mode TEXT NOT NULL DEFAULT 'all'
    CHECK (selection_mode IN ('all', 'selected')),
  selected_product_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  cached_products JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_attempt_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE store_external_sources IS 'Подключённые внешние магазины DLE (публичный /api/store/catalog источника)';
COMMENT ON COLUMN store_external_sources.cached_products IS 'Последний успешный снимок карточек источника (нормализованный)';
COMMENT ON COLUMN store_external_sources.last_attempt_at IS 'Время последней попытки загрузки (троттлинг ~5 мин)';
COMMENT ON COLUMN store_external_sources.last_synced_at IS 'Время последнего успешного обновления кэша';

-- DOWN Migration
-- DROP TABLE IF EXISTS store_external_sources;
