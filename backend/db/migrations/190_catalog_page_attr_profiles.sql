-- Каскад фильтров ленты (/api/catalog/filters/available): сочетания атрибутов видимых карточек блога.
-- Копии по городам и вариантам дают одинаковые наборы — строк в разы меньше, чем карточек;
-- n — сколько карточек с таким набором (счётчики разделов).
-- Пустое при создании: заполняет и раз в час обновляет backend (catalogAttrProfilesService).
-- sig — колонка для UNIQUE-индекса: REFRESH ... CONCURRENTLY не принимает индекс по выражению.

CREATE MATERIALIZED VIEW IF NOT EXISTS catalog_page_attr_profiles AS
SELECT section_id, attrs, md5(attrs::text) AS sig, count(*)::int AS n
FROM (
  SELECT p.catalog_section_id AS section_id, COALESCE(pa.attrs, '{}'::jsonb) AS attrs
  FROM admin_pages_simple p
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(k.attr_key, k.vals) AS attrs
    FROM (
      SELECT a.attr_key, jsonb_agg(DISTINCT a.attr_value) AS vals
      FROM page_catalog_attrs a
      WHERE a.page_id = p.id
      GROUP BY a.attr_key
    ) k
  ) pa
  WHERE p.catalog_section_id IS NOT NULL
    AND p.visibility = 'public' AND p.status = 'published' AND p.show_in_blog = TRUE
) x
GROUP BY section_id, attrs
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_page_attr_profiles_sig
  ON catalog_page_attr_profiles (section_id, sig);

CREATE INDEX IF NOT EXISTS idx_catalog_page_attr_profiles_attrs
  ON catalog_page_attr_profiles USING gin (attrs jsonb_path_ops);
