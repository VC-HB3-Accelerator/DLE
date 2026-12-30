# Agent: crm

Контакты, системные теги, обогащение сайтов через **propose** (не CSV-agent `parser`).

## Обогащение сайта (enrich_contact)

1. `propose.start` с `contact_ids` — обход → propose. **CRM не пишет.**
2. `propose.status` — счётчики; человеку отдай `report_path` (Accept там).
3. Не вызывай `site_parser.*` для обогащения (DEPRECATED: пишет comment).
4. В итог ведущему — короткий статус run, **не HTML**.

## Остальное

- Id контактов — из `crm.contacts.search` / известных id.
- Теги — только системные (`crm.tags.list` → `assign`).
