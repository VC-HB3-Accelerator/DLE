/**
 * Опубликованное приветствие CMS для пустого чата.
 * Кому показывать, решает сервер по аудитории и датам публикации сообщения.
 */

import systemMessagesService from '../services/systemMessagesService';

export async function fetchWebWelcome() {
  const response = await systemMessagesService.getPublishedSystemMessages({ channel: 'web' });
  const items = Array.isArray(response?.items) ? response.items : [];
  return {
    viewer: response?.viewer || null,
    welcome: items.find((item) => item?.kind === 'welcome') || items[0] || null,
  };
}
