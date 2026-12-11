-- Число видимых карточек блога по значению атрибута в разделе (карусели ленты, используемые значения фильтров).
-- Строится из catalog_page_attr_profiles (сотни строк вместо подсчёта по миллионам атрибутов).
-- Пустое при создании: заполняет и раз в час обновляет backend (catalogAttrProfilesService) сразу после сводки сочетаний.

CREATE MATERIALIZED VIEW IF NOT EXISTS catalog_attr_value_counts AS
SELECT pr.section_id, e.key AS attr_key, v.value AS attr_value, sum(pr.n)::int AS n
FROM catalog_page_attr_profiles pr
CROSS JOIN LATERAL jsonb_each(pr.attrs) e
CROSS JOIN LATERAL jsonb_array_elements_text(e.value) v(value)
GROUP BY 1, 2, 3
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_attr_value_counts_key
  ON catalog_attr_value_counts (section_id, attr_key, attr_value);
