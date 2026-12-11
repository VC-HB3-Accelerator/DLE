-- UP Migration
-- Роль user: экран «Мои подписки» (кнопка в меню каталога видна всем вошедшим,
-- а матрица в БД оставляла false — роутер уводил на главную/чат)

UPDATE role_screen_capabilities
SET screens = screens || jsonb_build_object('/obyavleniya/my-subscriptions', true),
  updated_at = NOW()
WHERE role_key = 'user';

-- DOWN Migration
-- UPDATE role_screen_capabilities
-- SET screens = screens || jsonb_build_object('/obyavleniya/my-subscriptions', false)
-- WHERE role_key = 'user';
