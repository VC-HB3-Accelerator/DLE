-- UP Migration
-- Удаление закрытого раздела «Недвижимость» (realty) из каталога объявлений.

DELETE FROM catalog_sections
WHERE slug = 'realty';

-- DOWN Migration
-- Восстанавливается только повторным прогоном миграций 220/221 или ручным INSERT.
