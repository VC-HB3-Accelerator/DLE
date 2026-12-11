-- UP Migration
-- Типизированный паспорт коммерческой недвижимости и зеркальные допуски карточки лизинга.

CREATE TABLE IF NOT EXISTS listing_commercial_realty (
  page_id INTEGER PRIMARY KEY REFERENCES admin_pages_simple(id) ON DELETE CASCADE,
  object_kind TEXT CHECK (object_kind IN (
    'office', 'retail', 'warehouse', 'industrial', 'detached_building',
    'hospitality', 'catering', 'medical', 'structure', 'enterprise_complex',
    'garage_parking', 'utility_infrastructure', 'sports', 'cultural_public',
    'other_nonresidential'
  )),
  object_format TEXT CHECK (object_format IN (
    'premise', 'building', 'structure', 'enterprise_complex'
  )),
  physical_condition TEXT CHECK (physical_condition IN (
    'ready', 'shell', 'repair', 'reconstructed'
  )),
  area_sqm NUMERIC(14,2) CHECK (area_sqm > 0 AND area_sqm <= 10000000),
  built_year SMALLINT CHECK (built_year >= 1800 AND built_year <= 2200),
  district TEXT CHECK (char_length(district) <= 160),
  exact_address_encrypted TEXT,
  cadastral_number_encrypted TEXT,
  document_purpose TEXT CHECK (document_purpose IN (
    'nonresidential_premise', 'nonresidential_building', 'structure', 'enterprise_complex'
  )),
  commissioned BOOLEAN,
  ownership_registered BOOLEAN,
  egrn_available BOOLEAN,
  facts_match_documents BOOLEAN,
  encumbrance TEXT CHECK (encumbrance IN ('none', 'clear_before_transfer', 'exists')),
  current_use TEXT CHECK (current_use IN ('vacant', 'owner_occupied', 'leased')),
  land_right TEXT CHECK (land_right IN ('ownership', 'lease', 'share')),
  land_cadastral_number_encrypted TEXT,
  land_permitted_use TEXT CHECK (char_length(land_permitted_use) <= 240),
  vat_mode TEXT CHECK (vat_mode IN ('included', 'on_top', 'no_vat')),
  price_amount NUMERIC(15,2) CHECK (price_amount > 0),
  extra JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(extra) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS listing_commercial_realty_match_idx
  ON listing_commercial_realty (object_kind, object_format, physical_condition, built_year);
CREATE INDEX IF NOT EXISTS listing_commercial_realty_area_idx
  ON listing_commercial_realty (area_sqm);
CREATE INDEX IF NOT EXISTS listing_commercial_realty_price_idx
  ON listing_commercial_realty (price_amount);

ALTER TABLE leasing_programs
  ADD COLUMN IF NOT EXISTS realty_object_formats TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS realty_conditions TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS realty_area_min NUMERIC(14,2) CHECK (realty_area_min > 0),
  ADD COLUMN IF NOT EXISTS realty_area_max NUMERIC(14,2) CHECK (realty_area_max > 0),
  ADD COLUMN IF NOT EXISTS realty_built_year_min SMALLINT CHECK (realty_built_year_min >= 1800 AND realty_built_year_min <= 2200),
  ADD COLUMN IF NOT EXISTS realty_document_purposes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS realty_encumbrance_modes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS realty_current_use_modes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS realty_vat_modes TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE leasing_programs
  DROP CONSTRAINT IF EXISTS leasing_programs_realty_area_range_check;
ALTER TABLE leasing_programs
  ADD CONSTRAINT leasing_programs_realty_area_range_check
  CHECK (realty_area_min IS NULL OR realty_area_max IS NULL OR realty_area_min <= realty_area_max);

ALTER TABLE leasing_programs
  DROP CONSTRAINT IF EXISTS leasing_programs_realty_values_check;
ALTER TABLE leasing_programs
  ADD CONSTRAINT leasing_programs_realty_values_check CHECK (
    realty_object_formats <@ ARRAY['premise', 'building', 'structure', 'enterprise_complex']::TEXT[]
    AND realty_conditions <@ ARRAY['ready', 'shell', 'repair', 'reconstructed']::TEXT[]
    AND realty_document_purposes <@ ARRAY[
      'nonresidential_premise', 'nonresidential_building', 'structure', 'enterprise_complex'
    ]::TEXT[]
    AND realty_encumbrance_modes <@ ARRAY['none', 'clear_before_transfer', 'exists']::TEXT[]
    AND realty_current_use_modes <@ ARRAY['vacant', 'owner_occupied', 'leased']::TEXT[]
    AND realty_vat_modes <@ ARRAY['included', 'on_top', 'no_vat']::TEXT[]
  );

INSERT INTO catalog_sections (slug, label_ru, label_en, sort_order, active, filter_keys, filter_values)
VALUES (
  'realty',
  'Недвижимость',
  'Real estate',
  40,
  TRUE,
  ARRAY['Вид объекта', 'Формат объекта', 'Состояние объекта', 'Регион'],
  jsonb_build_object(
    'Вид объекта', '["Офис","Торговое помещение","Склад или логистический объект","Производственное помещение","Отдельно стоящее нежилое здание","Гостиница или апарт-отель","Помещение общественного питания","Медицинский объект","Сооружение","Предприятие или имущественный комплекс","Гараж или машиноместо","Инженерный и коммунальный объект","Спортивный объект","Культурный или общественный объект"]'::jsonb,
    'Формат объекта', '["Помещение","Здание","Сооружение","Предприятие или имущественный комплекс"]'::jsonb,
    'Состояние объекта', '["Готов к использованию","Без отделки","Требуется ремонт","После реконструкции"]'::jsonb,
    'Регион', '[]'::jsonb
  )
)
ON CONFLICT (slug) DO UPDATE SET
  label_ru = EXCLUDED.label_ru,
  label_en = EXCLUDED.label_en,
  active = TRUE,
  filter_keys = ARRAY['Вид объекта', 'Формат объекта', 'Состояние объекта', 'Регион']
    || ARRAY(
      SELECT key
      FROM unnest(catalog_sections.filter_keys) WITH ORDINALITY AS old(key, n)
      WHERE key LIKE 'Города · %'
      ORDER BY n
    ),
  filter_values = (
    catalog_sections.filter_values
      - 'Сделка' - 'Тип' - 'Состояние' - 'Наличие' - 'Местоположение' - 'Страна'
  ) || jsonb_build_object(
    'Вид объекта', '["Офис","Торговое помещение","Склад или логистический объект","Производственное помещение","Отдельно стоящее нежилое здание","Гостиница или апарт-отель","Помещение общественного питания","Медицинский объект","Сооружение","Предприятие или имущественный комплекс","Гараж или машиноместо","Инженерный и коммунальный объект","Спортивный объект","Культурный или общественный объект"]'::jsonb,
    'Формат объекта', '["Помещение","Здание","Сооружение","Предприятие или имущественный комплекс"]'::jsonb,
    'Состояние объекта', '["Готов к использованию","Без отделки","Требуется ремонт","После реконструкции"]'::jsonb
  ),
  updated_at = NOW();

COMMENT ON TABLE listing_commercial_realty IS
  'Закрытый типизированный паспорт коммерческой недвижимости для публикации и обычного лизинга.';

-- DOWN Migration
-- ALTER TABLE leasing_programs DROP CONSTRAINT IF EXISTS leasing_programs_realty_values_check;
-- ALTER TABLE leasing_programs DROP CONSTRAINT IF EXISTS leasing_programs_realty_area_range_check;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_vat_modes;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_current_use_modes;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_encumbrance_modes;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_document_purposes;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_built_year_min;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_area_max;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_area_min;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_conditions;
-- ALTER TABLE leasing_programs DROP COLUMN IF EXISTS realty_object_formats;
-- DROP TABLE IF EXISTS listing_commercial_realty;
