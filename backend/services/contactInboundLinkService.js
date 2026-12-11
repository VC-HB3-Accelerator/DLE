/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Входящие обращения к автору карточки (ТЗ/в-работе/TZ_CONTACTS_ACCESS_AND_MESSAGING.ru.md §3.2):
 * owner получил сообщение / заявку от sender — sender у него в контактах (только ID), ответ разрешён.
 */
'use strict';

const db = require('../db');
const logger = require('../utils/logger');

const CARD_TYPES = new Set(['page']);

function positiveInt(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Первая карточка сохраняется навсегда; повтор — только last_inbound_at.
 * Ошибка записи не ломает отправку сообщения.
 */
async function record({ ownerId, senderId, cardType = null, cardId = null }) {
  const owner = positiveInt(ownerId);
  const sender = positiveInt(senderId);
  if (!owner || !sender || owner === sender) return false;
  const type = CARD_TYPES.has(cardType) ? cardType : null;
  const card = type ? positiveInt(cardId) : null;
  try {
    await db.getQuery()(
      `INSERT INTO contact_inbound_links (owner_user_id, sender_user_id, first_card_type, first_card_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (owner_user_id, sender_user_id) DO UPDATE SET
         last_inbound_at = NOW(),
         first_card_type = COALESCE(contact_inbound_links.first_card_type, EXCLUDED.first_card_type),
         first_card_id = CASE
           WHEN contact_inbound_links.first_card_type IS NULL THEN EXCLUDED.first_card_id
           ELSE contact_inbound_links.first_card_id
         END`,
      [owner, sender, type, type ? card : null]
    );
    return true;
  } catch (error) {
    logger.warn(`[contactInboundLink] record ${sender} → ${owner}: ${error.message}`);
    return false;
  }
}

/** Есть ли входящее от sender к owner. */
async function hasInbound(ownerId, senderId) {
  const owner = positiveInt(ownerId);
  const sender = positiveInt(senderId);
  if (!owner || !sender) return false;
  const { rows } = await db.getQuery()(
    `SELECT 1 FROM contact_inbound_links WHERE owner_user_id = $1 AND sender_user_id = $2 LIMIT 1`,
    [owner, sender]
  );
  return Boolean(rows[0]);
}

/**
 * Карточка обращения по каждому контакту зрителя (в любую сторону; своя роль автора — приоритетнее).
 * @returns {Promise<Record<number, { type: string, id: number, title: string, path: string|null, direction: 'inbound'|'outbound' }>>}
 */
async function getCardsMap(viewerId, contactIds) {
  const viewer = positiveInt(viewerId);
  const ids = [...new Set((contactIds || []).map(positiveInt).filter(Boolean))];
  if (!viewer || !ids.length) return {};
  const { rows } = await db.getQuery()(
    `SELECT DISTINCT ON (peer_id) peer_id, direction, first_card_type, first_card_id, p.slug, p.title
       FROM (
         SELECT sender_user_id AS peer_id, 'inbound' AS direction, first_card_type, first_card_id, 0 AS prio
           FROM contact_inbound_links WHERE owner_user_id = $1 AND sender_user_id = ANY($2::int[])
         UNION ALL
         SELECT owner_user_id, 'outbound', first_card_type, first_card_id, 1
           FROM contact_inbound_links WHERE sender_user_id = $1 AND owner_user_id = ANY($2::int[])
       ) l
       LEFT JOIN admin_pages_simple p ON l.first_card_type = 'page' AND p.id = l.first_card_id
      ORDER BY peer_id, prio`,
    [viewer, ids]
  );
  const { listingPath } = require('../utils/listingsPath');
  const out = {};
  for (const row of rows) {
    if (!row.first_card_type || !row.first_card_id) {
      out[row.peer_id] = { type: null, id: null, title: null, path: null, direction: row.direction };
      continue;
    }
    const isPage = row.first_card_type === 'page';
    out[row.peer_id] = {
      type: row.first_card_type,
      id: row.first_card_id,
      title: isPage ? (row.title || row.slug || `№ ${row.first_card_id}`) : `№ ${row.first_card_id}`,
      path: isPage && row.slug ? listingPath(row.slug) : null,
      direction: row.direction,
    };
  }
  return out;
}

module.exports = {
  record,
  hasInbound,
  getCardsMap,
};
