-- Атрибуты раздела «Недвижимость» у объявлений, которые остались без раздела
-- (раздел удалён в 278_remove_realty_section, паспорт коммерческой недвижимости удалён).
DELETE FROM page_catalog_attrs a
USING admin_pages_simple p
WHERE p.id = a.page_id
  AND p.catalog_section_id IS NULL
  AND a.attr_key IN ('Вид объекта', 'Формат объекта', 'Состояние объекта');
