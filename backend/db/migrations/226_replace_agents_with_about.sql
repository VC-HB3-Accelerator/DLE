-- UP Migration
-- «Агентам» больше не является разделом объявлений. На стартовом экране
-- его место занимает существующий информационный раздел «О компании».

INSERT INTO catalog_sections (slug, label_ru, label_en, sort_order, active, filter_keys)
VALUES ('about', 'О компании', 'About the company', 90, TRUE, '{}')
ON CONFLICT (slug) DO UPDATE
SET label_ru = EXCLUDED.label_ru,
    label_en = EXCLUDED.label_en,
    active = TRUE,
    updated_at = NOW();

UPDATE catalog_sections
SET active = FALSE,
    updated_at = NOW()
WHERE slug = 'agents';

-- DOWN Migration
-- UPDATE catalog_sections SET active = TRUE, updated_at = NOW() WHERE slug = 'agents';
