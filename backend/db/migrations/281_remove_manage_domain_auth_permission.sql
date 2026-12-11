-- Право manage_domain_auth («Править auth-правила домена») удалено вместе с
-- правилами доменов для входа по email (см. удаление authDomainRulesService).
UPDATE role_action_capabilities
SET actions = actions - 'manage_domain_auth'
WHERE actions ? 'manage_domain_auth';
