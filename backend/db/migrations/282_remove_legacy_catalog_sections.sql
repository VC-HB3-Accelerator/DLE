-- UP Migration
-- Удаление унаследованных разделов каталога объявлений (Авто, Оборудование, Спецтехника,
-- Банковские гарантии, О компании) из catalog_sections.

DELETE FROM catalog_sections
WHERE slug IN ('auto', 'equipment', 'special', 'bank-guarantees', 'about');
