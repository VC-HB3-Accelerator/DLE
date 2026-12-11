-- UP Migration
-- Одна карточка МЛК может охватывать несколько видов лизинга и разделов.
-- Общие условия остаются в колонках leasing_programs, предметные критерии
-- хранятся отдельно для каждого раздела каталога.

ALTER TABLE leasing_programs
  ADD COLUMN IF NOT EXISTS section_criteria JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE leasing_programs
  DROP CONSTRAINT IF EXISTS leasing_programs_section_criteria_object_check;
ALTER TABLE leasing_programs
  ADD CONSTRAINT leasing_programs_section_criteria_object_check
  CHECK (jsonb_typeof(section_criteria) = 'object');

UPDATE leasing_programs p
SET section_criteria = (
  SELECT COALESCE(
    jsonb_object_agg(
      cs.slug,
      jsonb_strip_nulls(
        jsonb_build_object(
          'conditions', to_jsonb(p.conditions),
          'types', to_jsonb(p.types),
          'brands', to_jsonb(p.brands),
          'used_max_age_years', to_jsonb(p.used_max_age_years),
          'parallel_import_allowed', to_jsonb(p.parallel_import_allowed),
          'realty_object_formats', to_jsonb(p.realty_object_formats),
          'realty_conditions', to_jsonb(p.realty_conditions),
          'realty_area_min', to_jsonb(p.realty_area_min),
          'realty_area_max', to_jsonb(p.realty_area_max),
          'realty_built_year_min', to_jsonb(p.realty_built_year_min),
          'realty_document_purposes', to_jsonb(p.realty_document_purposes),
          'realty_encumbrance_modes', to_jsonb(p.realty_encumbrance_modes),
          'realty_current_use_modes', to_jsonb(p.realty_current_use_modes),
          'realty_vat_modes', to_jsonb(p.realty_vat_modes)
        )
      )
    ),
    '{}'::jsonb
  ) AS value
  FROM catalog_sections cs
  WHERE cs.id = ANY(p.section_ids)
)
WHERE p.section_criteria = '{}'::jsonb;

COMMENT ON COLUMN leasing_programs.section_criteria IS
  'Критерии предмета по разделам: {auto|special|equipment|realty: {...}}';

-- DOWN Migration
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS section_criteria;
