-- UP Migration
-- Лента объявлений: адрес /blog → /obyavleniya (ТЗ/выполненные/TZ_LISTINGS_URL_RENAME.ru.md).
-- Ключи экранов в матрице ролей переименовываются с сохранением значений.

UPDATE role_screen_capabilities r
SET screens = (
    SELECT COALESCE(
      jsonb_object_agg(
        CASE
          WHEN e.key = '/blog' THEN '/obyavleniya'
          WHEN e.key LIKE '/blog/%' THEN '/obyavleniya' || substr(e.key, 6)
          ELSE e.key
        END,
        e.value
      ),
      '{}'::jsonb
    )
    FROM jsonb_each(r.screens) e
  ),
  updated_at = NOW()
WHERE jsonb_typeof(r.screens) = 'object'
  AND EXISTS (
    SELECT 1 FROM jsonb_object_keys(r.screens) k
    WHERE k = '/blog' OR k LIKE '/blog/%'
  );

-- DOWN Migration
-- UPDATE role_screen_capabilities r
-- SET screens = (
--     SELECT COALESCE(jsonb_object_agg(
--       CASE
--         WHEN e.key = '/obyavleniya' THEN '/blog'
--         WHEN e.key LIKE '/obyavleniya/%' THEN '/blog' || substr(e.key, 13)
--         ELSE e.key
--       END, e.value), '{}'::jsonb)
--     FROM jsonb_each(r.screens) e
--   )
-- WHERE jsonb_typeof(r.screens) = 'object';
