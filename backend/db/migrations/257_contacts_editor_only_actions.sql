-- Migration: 257_contacts_editor_only_actions
-- Description: Импорт, свои контакты и свои рассылки — только редактор; снять у user / readonly в матрице прав
-- Date: 2026-11-13
-- ТЗ: ТЗ/в-работе/TZ_CONTACTS_ACCESS_AND_MESSAGING.ru.md §2

UPDATE role_action_capabilities
   SET actions = actions || '{
         "import_own_contacts": false,
         "manage_own_contacts": false,
         "broadcast_own_contacts": false,
         "edit_domain_contacts": false
       }'::jsonb,
       updated_at = NOW()
 WHERE role_key IN ('user', 'readonly');
