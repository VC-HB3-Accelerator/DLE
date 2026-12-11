-- UP Migration
-- Объявление: «Лизинг: да / нет», «Год выпуска», «Параллельный импорт» (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 5).
-- Постоянные DEFAULT без CHECK: в PostgreSQL 11+ колонки добавляются без перезаписи и без сканирования таблицы.
-- Диапазон года (не старше 30 лет) проверяет сервер при сохранении (utils/listingLeasingFields.js).
ALTER TABLE admin_pages_simple
  ADD COLUMN IF NOT EXISTS leasing_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS release_year SMALLINT,
  ADD COLUMN IF NOT EXISTS parallel_import BOOLEAN NOT NULL DEFAULT FALSE;

-- DOWN Migration
-- ALTER TABLE admin_pages_simple
--   DROP COLUMN IF EXISTS parallel_import,
--   DROP COLUMN IF EXISTS release_year,
--   DROP COLUMN IF EXISTS leasing_enabled;
