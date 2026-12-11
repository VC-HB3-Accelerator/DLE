-- Migration: 258_contact_inbound_links
-- Description: Входящие обращения к автору карточки: получатель ← отправитель (первая карточка, последний входящий)
-- Date: 2026-11-13
-- ТЗ: ТЗ/в-работе/TZ_CONTACTS_ACCESS_AND_MESSAGING.ru.md §3.2, §6.3

CREATE TABLE IF NOT EXISTS contact_inbound_links (
  id SERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_card_type TEXT,
  first_card_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_inbound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contact_inbound_links_pair UNIQUE (owner_user_id, sender_user_id),
  CONSTRAINT contact_inbound_links_not_self CHECK (owner_user_id <> sender_user_id)
);

CREATE INDEX IF NOT EXISTS idx_contact_inbound_links_sender
  ON contact_inbound_links (sender_user_id);

COMMENT ON TABLE contact_inbound_links IS 'Кто писал автору карточки: owner видит sender в контактах только по ID; ответ — только при связи';

-- Существующие беседы: первое входящее от пользователя к пользователю
INSERT INTO contact_inbound_links (owner_user_id, sender_user_id, first_card_type, first_card_id, created_at, last_inbound_at)
SELECT DISTINCT ON (m.user_id, m.sender_id)
       m.user_id,
       m.sender_id,
       CASE WHEN m.metadata ? 'page_id' THEN 'page' END,
       CASE WHEN (m.metadata->>'page_id') ~ '^[0-9]+$' THEN (m.metadata->>'page_id')::int END,
       m.created_at,
       (SELECT MAX(m2.created_at) FROM messages m2
         WHERE m2.user_id = m.user_id AND m2.sender_id = m.sender_id
           AND m2.message_type IN ('public', 'admin_chat') AND m2.direction = 'incoming')
  FROM messages m
  JOIN users ru ON ru.id = m.user_id
  JOIN users su ON su.id = m.sender_id
 WHERE m.message_type IN ('public', 'admin_chat')
   AND m.direction = 'incoming'
   AND m.sender_id <> m.user_id
 ORDER BY m.user_id, m.sender_id, m.created_at ASC
ON CONFLICT (owner_user_id, sender_user_id) DO NOTHING;

-- DROP TABLE IF EXISTS contact_inbound_links;
