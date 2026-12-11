/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Скрытие сообщения только для текущего пользователя («Удалить у себя»).
 */

const db = require('../db');

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  err.expose = true;
  return err;
}

function parseIds(userId, messageId) {
  const uid = Number(userId);
  const mid = Number(messageId);
  if (!Number.isInteger(uid) || uid <= 0) throw httpError('Нужна авторизация', 401);
  if (!Number.isInteger(mid) || mid <= 0) throw httpError('Некорректный id сообщения');
  return { uid, mid };
}

/** SQL-фрагмент: сообщение не скрыто у viewer. alias — имя таблицы messages. */
function notHiddenSql(alias, viewerParam) {
  const a = alias || 'm';
  return `NOT EXISTS (
    SELECT 1 FROM message_user_hides muh
    WHERE muh.message_id = ${a}.id AND muh.user_id = ${viewerParam}
  )`;
}

async function hideForMe(userId, messageId) {
  const { uid, mid } = parseIds(userId, messageId);
  const { rows } = await db.getQuery()(
    'SELECT id FROM messages WHERE id = $1 LIMIT 1',
    [mid]
  );
  if (!rows[0]) throw httpError('Сообщение не найдено', 404);
  await db.getQuery()(
    `INSERT INTO message_user_hides (user_id, message_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id, message_id) DO NOTHING`,
    [uid, mid]
  );
  return { ok: true, id: mid };
}

module.exports = {
  hideForMe,
  notHiddenSql,
};
