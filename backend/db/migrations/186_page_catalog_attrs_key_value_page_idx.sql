-- «Похожая техника»: соседние по id карточки того же «Тип» читаются по индексу в порядке page_id
-- (ближайшие сверху и снизу), без сортировки всех карточек типа.

CREATE INDEX IF NOT EXISTS idx_page_catalog_attrs_key_value_page
  ON page_catalog_attrs (attr_key, attr_value, page_id);
