/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Совместимый фасад для старых вызовов уведомления о новом сообщении.
 * Фактический fan-out выполняет chatEventNotifyService.
 */
'use strict';

async function send({ conversationId, recipientId, senderId, sourceChannel = 'web' }) {
  return require('./chatEventNotifyService').notifyChatEvent({
    eventKey: 'new_message',
    conversationId,
    recipientUserId: recipientId,
    actorUserId: senderId,
    sourceChannel,
  });
}

/** В фоне: ошибка почты не ломает отправку сообщения. */
function notifyNewMessage(params) {
  require('./chatEventNotifyService').notifyChatEventInBackground({
    eventKey: 'new_message',
    conversationId: params.conversationId,
    recipientUserId: params.recipientId,
    actorUserId: params.senderId,
    sourceChannel: params.sourceChannel || 'web',
  });
}

module.exports = {
  notifyNewMessage,
  send,
};
