-- UP Migration
-- Уточнённые виды коммерческой недвижимости без общего пункта «Прочий объект».

ALTER TABLE listing_commercial_realty
  DROP CONSTRAINT IF EXISTS listing_commercial_realty_object_kind_check;
ALTER TABLE listing_commercial_realty
  ADD CONSTRAINT listing_commercial_realty_object_kind_check CHECK (object_kind IN (
    'office', 'retail', 'warehouse', 'industrial', 'detached_building',
    'hospitality', 'catering', 'medical', 'structure', 'enterprise_complex',
    'garage_parking', 'utility_infrastructure', 'sports', 'cultural_public',
    'other_nonresidential'
  ));

UPDATE catalog_sections
SET filter_values = jsonb_set(
      filter_values,
      '{"Вид объекта"}',
      '["Офис","Торговое помещение","Склад или логистический объект","Производственное помещение","Отдельно стоящее нежилое здание","Гостиница или апарт-отель","Помещение общественного питания","Медицинский объект","Сооружение","Предприятие или имущественный комплекс","Гараж или машиноместо","Инженерный и коммунальный объект","Спортивный объект","Культурный или общественный объект"]'::jsonb,
      TRUE
    ),
    updated_at = NOW()
WHERE slug = 'realty';

-- Старое техническое значение other_nonresidential остаётся допустимым только для чтения
-- ранее созданных записей, но больше не предлагается в справочнике и форме.
