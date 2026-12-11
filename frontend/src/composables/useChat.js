/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import api from '../api/axios';
import {
  getFromStorage,
  setToStorage,
  removeFromStorage,
  getFromSessionStorage,
  setToSessionStorage,
  removeFromSessionStorage,
} from '../utils/storage';
import { generateUniqueId } from '../utils/helpers';
import websocketModule from '../services/websocketService';
import { fetchWebWelcome } from './useCmsWelcome';
import { i18n } from '@/locales/index.js';
import { detectAttachmentKind } from '@/shared/mediaLimits.js';

const t = (key, params) => i18n.global.t(key, params);

const { websocketService } = websocketModule;

function clearGuestMessagesStorage() {
  removeFromSessionStorage('guestMessages');
  removeFromStorage('guestMessages');
}

function getGuestMessagesFromStorage(defaultValue = null) {
  const current = getFromSessionStorage('guestMessages', null);
  if (current !== null) return current;

  // Одноразово убрать историю, сохранённую старыми версиями приложения надолго.
  const legacy = getFromStorage('guestMessages', null);
  removeFromStorage('guestMessages');
  if (legacy !== null) setToSessionStorage('guestMessages', legacy);
  return legacy ?? defaultValue;
}

function initGuestId() {
  let id = getFromStorage('guestId', '');
  if (!id) {
    id = generateUniqueId();
    setToStorage('guestId', id);
  }
  return id;
}

export function useChat(auth) {
  const messages = ref([]);
  const cmsWelcome = ref(null);
  const newMessage = ref('');
  const attachments = ref([]); // Теперь это массив File объектов
  const userLanguage = computed(() => (
    String(i18n.global.locale?.value || 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en'
  ));
  const isLoading = ref(Boolean(auth.isAuthenticated?.value));
  const hasUserSentMessage = ref(getFromStorage('hasUserSentMessage') === true);

  const messageLoading = ref({
    isLoadingHistory: false, // Загрузка истории
    hasMoreMessages: false,
    offset: 0,
    limit: 30,
    isHistoryLoadingInProgress: false, // Флаг для предотвращения параллельных запросов истории
    isLinkingGuest: false, // Флаг для процесса связывания гостевых сообщений (пока не используется активно)
  });

  const guestId = ref(initGuestId());

  // Сохраняем ссылки на callback функции WebSocket для правильной отписки
  const wsCallbacks = {
    chatMessage: null,
    conversationUpdated: null,
    connected: null,
    disconnected: null,
    error: null
  };

  const shouldLoadHistory = computed(() => {
    return auth.isAuthenticated.value || !!guestId.value;
  });

  // --- Загрузка истории --- 
  const loadMessages = async (options = {}) => {
    const { silent = false, initial = false, authType = null } = options;

    if (messageLoading.value.isHistoryLoadingInProgress) {
      // console.warn('[useChat] Загрузка истории уже идет, пропуск.');
      return;
    }
    messageLoading.value.isHistoryLoadingInProgress = true;

    // Если initial=true, сбрасываем offset и hasMoreMessages
    if (initial) {
        // console.log('[useChat] Начальная загрузка истории...');
        messageLoading.value.offset = 0;
        messageLoading.value.hasMoreMessages = false;
        messages.value = []; // Очищаем текущие сообщения перед начальной загрузкой
    }

    // Не загружаем больше, если уже грузим или больше нет
    if (!initial && (!messageLoading.value.hasMoreMessages || messageLoading.value.isLoadingHistory)) {
      messageLoading.value.isHistoryLoadingInProgress = false;
      return;
    }

    messageLoading.value.isLoadingHistory = true;
    if (!silent && initial) isLoading.value = true; // Показываем общий лоадер только при начальной загрузке

    // console.log(
    //   `[useChat] Загрузка истории сообщений (initial: ${initial}, authType: ${authType}, offset: ${messageLoading.value.offset})...`
    // );

    try {
        // --- Логика ожидания привязки гостя (упрощенная) --- 
        // TODO: Рассмотреть более надежный механизм, если это необходимо
        if (authType) {
            // console.log(`[useChat] Ожидание после ${authType} аутентификации...`);
            await new Promise((resolve) => setTimeout(resolve, 1500)); // Увеличена задержка
            // console.log('[useChat] Ожидание завершено, продолжаем загрузку истории.');
        }
        // --- Конец логики ожидания --- 

        // Определяем, нужно ли запрашивать count
        let totalMessages = -1;
        if (initial || messageLoading.value.offset === 0) {
             try {
                // Получаем количество личных сообщений с ИИ
                const personalCountResponse = await api.get('/chat/history', { params: { count_only: true } });
                // Offset только по личному /chat/history — нельзя складывать с public
                // (иначе offset «перепрыгивает» личные сообщения и главная пустая)
                const personalCount = personalCountResponse.data.success
                  ? (personalCountResponse.data.total ?? personalCountResponse.data.count ?? 0)
                  : 0;
                totalMessages = personalCount;
                // console.log(`[useChat] Всего сообщений в истории: ${totalMessages} (личные: ${personalCount}, публичные: ${publicCount})`);
             } catch(countError) {
                 // console.error('[useChat] Ошибка получения количества сообщений:', countError);
                 // Не прерываем выполнение, попробуем загрузить без total
             }
        }

        // API отдаёт newest-first (ORDER BY created_at DESC). Первая загрузка — offset 0.
        let effectiveOffset = initial ? 0 : messageLoading.value.offset;

        // Загружаем личные сообщения с ИИ
        const personalResponse = await api.get('/chat/history', { 
            params: { 
                offset: effectiveOffset, 
                limit: messageLoading.value.limit 
            } 
        });
        
        const response = {
            data: personalResponse.data
        };

        if (response.data.success && response.data.messages) {
            const loadedMessages = response.data.messages;
            const totalFromResponse = response.data.total;
            // console.log(`[useChat] Загружено ${loadedMessages.length} сообщений.`);

            if (loadedMessages.length > 0) {
                // Добавляем к существующим (в начало для истории, в конец для начальной загрузки)
                 if (initial) {
                    messages.value = loadedMessages;
                 } else {
                    messages.value = [...loadedMessages, ...messages.value];
                 }
                
                // Обновляем смещение для следующей загрузки
                // Если загружали последние, offset = total - limit + loaded
                if (initial && totalFromResponse > 0 && effectiveOffset > 0) {
                   messageLoading.value.offset = effectiveOffset + loadedMessages.length;
                } else {
                   messageLoading.value.offset += loadedMessages.length;
                }
                 // console.log(`[useChat] Новое смещение: ${messageLoading.value.offset}`);

                // Проверяем, есть ли еще сообщения для загрузки
                // Используем totalFromResponse из нового API
                if (totalFromResponse >= 0) {
                     messageLoading.value.hasMoreMessages = messageLoading.value.offset < totalFromResponse;
                } else {
                    // Если total не известен, используем hasMore из ответа
                     messageLoading.value.hasMoreMessages = response.data.hasMore || false;
                }
                 // console.log(`[useChat] Есть еще сообщения: ${messageLoading.value.hasMoreMessages}`);
            } else {
                // Если сообщений не пришло, значит, больше нет
                messageLoading.value.hasMoreMessages = false;
            }

            // guestId чистим только после process-guest (linkGuestMessagesAfterAuth / useAuth.linkMessages)
            if (authType) {
                clearGuestMessagesStorage();
            }

            // Считаем, что пользователь отправлял сообщение, если история не пуста
            if (messages.value.length > 0) {
                hasUserSentMessage.value = true;
                setToStorage('hasUserSentMessage', true);
            }

        } else {
            // console.error('[useChat] API вернул ошибку при загрузке истории:', response.data.error);
             messageLoading.value.hasMoreMessages = false; // Считаем, что больше нет при ошибке
        }
    } catch (error) {
      // console.error('[useChat] Ошибка загрузки истории сообщений:', error);
      messageLoading.value.hasMoreMessages = false; // Считаем, что больше нет при ошибке
    } finally {
      messageLoading.value.isLoadingHistory = false;
      messageLoading.value.isHistoryLoadingInProgress = false;
      if (initial) isLoading.value = false;
      if (initial) {
        // После входа: API сам отфильтрует «старых» user; гостевой ответ в полёте отбрасываем (generation).
        injectCmsSystemMessages().catch(() => {});
      }
    }
  };

  /** Счётчик, чтобы устаревший гостевой /published не подставил welcome уже после логина. */
  let cmsInjectGeneration = 0;

  function stripCmsEphemeral() {
    messages.value = messages.value.filter((m) => !m.cmsEphemeral);
  }

  /** Приветствие не кладём в ленту: на пустом чате это заголовок над полем. Аудиторию решает /published. */
  const injectCmsSystemMessages = async () => {
    const generation = ++cmsInjectGeneration;
    const startedAsGuest = !auth.isAuthenticated.value;
    try {
      const { viewer, welcome } = await fetchWebWelcome();
      if (generation !== cmsInjectGeneration) return;

      if (auth.isAuthenticated.value && viewer?.isGuest) {
        stripCmsEphemeral();
        cmsWelcome.value = null;
        return;
      }
      if (startedAsGuest && auth.isAuthenticated.value) {
        stripCmsEphemeral();
        cmsWelcome.value = null;
        return;
      }

      stripCmsEphemeral();
      cmsWelcome.value = welcome || null;
    } catch (error) {
      if (generation === cmsInjectGeneration) cmsWelcome.value = null;
    }
  };

  // --- Отправка сообщения --- 
  const handleSendMessage = async (payload) => {
    // --- НАЧАЛО ДОБАВЛЕННЫХ ЛОГОВ ---
    // console.log('[useChat] handleSendMessage called. Payload:', payload);
    // console.log('[useChat] Current auth state:', {
    //     isAuthenticated: auth.isAuthenticated.value,
    //     userId: auth.userId.value,
    //     authType: auth.authType.value,
    // });
    // --- КОНЕЦ ДОБАВЛЕННЫХ ЛОГОВ ---

    const { message: text, attachments: files, rag_hint: ragHint } = payload;
    const userMessageContent = String(text || '').trim();

    // Проверка на пустое сообщение (если нет ни текста, ни файлов)
    if (!userMessageContent && (!files || files.length === 0)) {
        // console.warn('[useChat] Попытка отправить пустое сообщение.');
        return;
    }

    isLoading.value = true;
    const tempId = generateUniqueId();
    const isGuestMessage = !auth.isAuthenticated.value;
    if (isGuestMessage) guestSendInFlight += 1;

    // Создаем локальное сообщение для отображения
    const userMessage = {
        id: tempId,
        content: userMessageContent || t('chat.attachmentsCount', { count: files.length }),
        sender_type: 'user',
        role: 'user',
        isLocal: true,
        isGuest: isGuestMessage,
        timestamp: new Date().toISOString(),
        // Генерируем инфо для отображения в Message.vue (без File объектов)
        attachments: files ? files.slice(0, 1).map(f => ({
            originalname: f.name,
            size: f.size,
            mimetype: f.type,
            kind: f.attachmentKind || detectAttachmentKind({
              filename: f.name,
              mimetype: f.type,
              hint: f.attachmentKind || ''
            }),
            url: URL.createObjectURL(f)
        })) : [],
        hasError: false
    };
    messages.value.push(userMessage);

    // Очистка ввода происходит в ChatInterface
    // newMessage.value = '';
    // attachments.value = [];

    try {
        const formData = new FormData();
        formData.append('message', userMessageContent);
        formData.append('language', userLanguage.value);
        if (ragHint) {
            formData.append('rag_hint', String(ragHint));
        }

        if (files && files.length > 0) {
            const file = files[0];
            formData.append('attachments', file, file.name);
            if (file.attachmentKind) {
                formData.append('attachment_kind', file.attachmentKind);
            }
        }

        let apiUrl = '/chat/message';
        if (isGuestMessage) {
            if (!guestId.value) {
                guestId.value = initGuestId();
                setToStorage('guestId', guestId.value);
            }
            formData.append('guestId', guestId.value);
            apiUrl = '/chat/guest-message';
            // WS только для live-обновлений — сбой сокета не должен ронять отправку
            try {
              setupGuestWebSocket();
            } catch (_) { /* ignore */ }
        }

        const response = await api.post(apiUrl, formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
            withCredentials: true
        });

        const userMsgIndex = messages.value.findIndex((m) => m.id === tempId);

        // success:true + aiResponse:null (ассистент выключен для web) — тоже успех
        if (response.data?.success) {
             // console.log('[useChat] Сообщение успешно отправлено:', response.data);
             // Обновляем локальное сообщение данными с сервера
             if (userMsgIndex !== -1) {
                const serverUserMessage = response.data.userMessage || { id: response.data.messageId };
                messages.value[userMsgIndex].id = serverUserMessage.id || tempId;
                messages.value[userMsgIndex].isLocal = false;
                messages.value[userMsgIndex].timestamp = serverUserMessage.created_at || new Date().toISOString();
                if (serverUserMessage.attachments?.length) {
                  const guestQs = isGuestMessage && guestId.value ? `?guestId=${encodeURIComponent(guestId.value)}` : '';
                  messages.value[userMsgIndex].attachments = serverUserMessage.attachments.map((att) => ({
                    ...att,
                    url: att.url ? `${att.url}${guestQs}` : att.url
                  }));
                }
             }

            // Добавляем ответ ИИ, если есть
            // Системное сообщение о согласиях уже включено в ответ ИИ
            let guestAiForStorage = null;
            if (response.data.aiResponse) {
                const suggestWalletLogin = Boolean(
                    response.data.suggestWalletLogin
                    || response.data.aiResponse.suggestWalletLogin
                );
                const aiMessage = {
                    id: `ai_${Date.now()}`,
                    content: response.data.aiResponse.response || response.data.aiResponse,
                    sender_type: 'assistant',
                    role: 'assistant',
                    timestamp: new Date().toISOString(),
                    isLocal: false,
                    isGuest: isGuestMessage,
                    suggestWalletLogin,
                    attachments: (response.data.aiResponse.attachments || []).map((att) => {
                      const guestQs = isGuestMessage && guestId.value && att.url && att.url.includes('guest-attachment') && !att.url.includes('guestId=')
                        ? `${att.url.includes('?') ? '&' : '?'}guestId=${encodeURIComponent(guestId.value)}`
                        : '';
                      return guestQs ? { ...att, url: `${att.url}${guestQs}` } : att;
                    }),
                    consentRequired: response.data.consentRequired || false,
                    missingConsents: response.data.missingConsents || [],
                    consentDocuments: response.data.consentDocuments || [],
                    autoConsentOnReply: response.data.autoConsentOnReply || false
                };
                messages.value.push(aiMessage);

                if (isGuestMessage) {
                    guestAiForStorage = {
                        id: aiMessage.id,
                        content: aiMessage.content,
                        sender_type: 'assistant',
                        role: 'assistant',
                        isGuest: true,
                        suggestWalletLogin,
                        timestamp: aiMessage.timestamp,
                        attachments: aiMessage.attachments
                    };
                }
            }

            // Добавляем системное сообщение для гостя (только если нет согласия, чтобы не дублировать)
            if (isGuestMessage && response.data.systemMessage && !response.data.consentRequired) {
                messages.value.push({
                    id: `system-${Date.now()}`,
                    content: response.data.systemMessage,
                    sender_type: 'system',
                    role: 'system',
                    timestamp: new Date().toISOString(),
                    isSystem: true,
                    telegramBotUrl: response.data.telegramBotUrl,
                    supportEmail: response.data.supportEmail
                });
            }

            // История гостя живёт только до закрытия вкладки.
            if (isGuestMessage && userMsgIndex !== -1) {
                try {
                    const storedMessages = getGuestMessagesFromStorage([]);
                    storedMessages.push({
                        id: messages.value[userMsgIndex].id,
                        content: userMessageContent,
                        sender_type: 'user',
                        role: 'user',
                        isGuest: true,
                        timestamp: messages.value[userMsgIndex].timestamp,
                        attachments: messages.value[userMsgIndex].attachments
                    });
                    if (guestAiForStorage) {
                        storedMessages.push(guestAiForStorage);
                    }
                    setToSessionStorage('guestMessages', storedMessages);
                } catch (storageError) {
                    // console.error('[useChat] Ошибка сохранения гостевого сообщения в localStorage:', storageError);
                }
            }

            hasUserSentMessage.value = true;
            setToStorage('hasUserSentMessage', true);

        } else {
            throw new Error(response.data.error || t('chat.sendApiError'));
        }

    } catch (error) {
        const aborted = error?.code === 'ERR_CANCELED'
          || error?.name === 'CanceledError'
          || error?.name === 'AbortError'
          || /abort|cancel/i.test(String(error?.message || ''));

        // Вкладка/фон Safari часто рвёт fetch после того, как сервер уже принял сообщение
        if (isGuestMessage && aborted) {
          try {
            await reloadGuestHistoryFromServer();
            const stillLocal = messages.value.some((m) => m.id === tempId);
            if (!stillLocal) {
              isLoading.value = false;
              return;
            }
          } catch (_) { /* ниже покажем ошибку */ }
        }

        const userMsgIndex = messages.value.findIndex((m) => m.id === tempId);
        if (userMsgIndex !== -1) {
            messages.value[userMsgIndex].hasError = true;
            messages.value[userMsgIndex].isLocal = false;
        }
        const code = error?.response?.data?.code;
        const serverError = error?.response?.data?.error;
        const errText = code === 'CHAT_CAP_DENIED'
          ? t('chat.capDenied')
          : (code === 'MEDIA_TOO_LARGE'
            ? t('chat.mediaTooLarge', { max: 20 })
            : (serverError || t('chat.sendMessageError')));
        messages.value.push({
            id: `error-${Date.now()}`,
            content: errText,
            sender_type: 'system',
            role: 'system',
            timestamp: new Date().toISOString(),
        });
    } finally {
        if (isGuestMessage) {
          guestSendInFlight = Math.max(0, guestSendInFlight - 1);
          if (guestSendInFlight === 0) {
            // Не делаем полный reload сразу после POST — иначе мигает лента/системное.
            // Поздние WS-события снова вызовут scheduleGuestHistoryReload.
            guestReloadDeferred = false;
          }
        }
        isLoading.value = false;
    }
  };

  // --- Управление гостевыми сообщениями --- 
  const loadGuestMessagesFromStorage = () => {
      if (!auth.isAuthenticated.value && guestId.value) {
          try {
              const storedMessages = getGuestMessagesFromStorage();
              if (storedMessages && Array.isArray(storedMessages) && storedMessages.length > 0) {
                  // console.log(`[useChat] Найдено ${storedMessages.length} сохраненных гостевых сообщений`);
                  // Добавляем только если текущий список пуст (чтобы не дублировать при HMR)
                  if(messages.value.length === 0) {
                     messages.value = storedMessages.map(m => ({
                       ...m,
                       isGuest: true,
                       attachments: Array.isArray(m.attachments)
                         ? m.attachments.map((att) => {
                             if (!att?.url || att.url.startsWith('blob:')) return att;
                             if (att.url.includes('guest-attachment') && !att.url.includes('guestId=') && guestId.value) {
                               return { ...att, url: `${att.url}${att.url.includes('?') ? '&' : '?'}guestId=${encodeURIComponent(guestId.value)}` };
                             }
                             return att;
                           })
                         : (m.attachmentsInfo || null)
                     }));
                     hasUserSentMessage.value = true;
                  }
              }
          } catch (e) {
              // console.error('[useChat] Ошибка загрузки гостевых сообщений из localStorage:', e);
              clearGuestMessagesStorage(); // Очистить при ошибке парсинга
          }
      }
  };

  // --- Связывание гостевых сообщений после аутентификации ---
  const linkGuestMessagesAfterAuth = async () => {
    const id = guestId.value || getFromStorage('guestId', '');
    if (!id) return { success: false, skipped: true };
    try {
      const response = await api.post('/chat/process-guest', { guestId: id });
      if (response.data.success) {
        removeFromStorage('guestId');
        clearGuestMessagesStorage();
        guestId.value = '';
        return {
          success: true,
          migratedMessages: response.data.migratedMessages || 0,
          conversationId: response.data.conversationId || null
        };
      }
      return { success: false, error: response.data?.error };
    } catch (error) {
      return { success: false, error: error?.message || 'process-guest failed' };
    }
  };

  // --- Watchers --- 
  // Сортировка сообщений при изменении
  watch(messages, (newMessages) => {
    // Сортируем только если массив изменился
    if (newMessages.length > 1) {
       messages.value.sort((a, b) => {
         // CMS welcome всегда выше обычной истории (не «всплывает» вниз после логина).
         if (a.cmsEphemeral && !b.cmsEphemeral) return -1;
         if (!a.cmsEphemeral && b.cmsEphemeral) return 1;
         const dateA = new Date(a.timestamp || a.created_at || 0);
         const dateB = new Date(b.timestamp || b.created_at || 0);
         return dateA - dateB;
       });
    }
  }, { deep: false }); // deep: false т.к. нас интересует только добавление/удаление элементов

 // Сброс чата при выходе пользователя
 watch(() => auth.isAuthenticated.value, (isAuth, wasAuth) => {
     if (!isAuth && wasAuth) { // Если пользователь разлогинился
         cmsInjectGeneration += 1;
         cmsWelcome.value = null;
         messages.value = [];
         messageLoading.value.offset = 0;
         messageLoading.value.hasMoreMessages = false;
         hasUserSentMessage.value = false;
         newMessage.value = '';
         attachments.value = [];
         cleanupWebSocket();
     } else if (isAuth && !wasAuth) { // Если пользователь вошел
         // Сразу снимаем гостевой welcome; актуальный inject — только после history + API с сессией.
         cmsInjectGeneration += 1;
         cmsWelcome.value = null;
         stripCmsEphemeral();
         setTimeout(() => setupChatWebSocket(), 100);
     }
 });

 // userId появляется после checkAuth — тогда и цепляем WS
 watch(() => auth.userId?.value, (uid) => {
     if (uid && auth.isAuthenticated.value) {
         setupChatWebSocket();
     }
 }, { immediate: false });

  let guestHistoryReloadTimer = null;
  /** Пока гость шлёт сообщение — не затирать ленту полным reload (мигание / пропажа пузыря). */
  let guestSendInFlight = 0;
  let guestReloadDeferred = false;

  async function reloadGuestHistoryFromServer() {
    if (auth.isAuthenticated.value || !guestId.value) return;
    if (guestSendInFlight > 0 || messages.value.some((m) => m.isLocal)) {
      guestReloadDeferred = true;
      return;
    }
    try {
      const { data } = await api.get('/chat/guest-history', {
        params: { guestId: guestId.value },
        withCredentials: true
      });
      if (!data?.success || !Array.isArray(data.messages)) return;
      if (guestSendInFlight > 0 || messages.value.some((m) => m.isLocal)) {
        guestReloadDeferred = true;
        return;
      }
      messages.value = data.messages.map((m) => ({
        ...m,
        isGuest: true,
        timestamp: m.timestamp || m.created_at
      }));
      if (messages.value.length) {
        hasUserSentMessage.value = true;
        setToSessionStorage('guestMessages', messages.value);
      }
    } catch (e) {
      // тихо: вкладка останется на localStorage до следующего события
    }
  }

  function scheduleGuestHistoryReload() {
    if (guestHistoryReloadTimer) clearTimeout(guestHistoryReloadTimer);
    guestHistoryReloadTimer = setTimeout(() => {
      guestHistoryReloadTimer = null;
      reloadGuestHistoryFromServer();
    }, 200);
  }

  function clearWsHandlers() {
    if (wsCallbacks.chatMessage) {
      websocketService.off('chat-message', wsCallbacks.chatMessage);
    }
    if (wsCallbacks.conversationUpdated) {
      websocketService.off('conversation-updated', wsCallbacks.conversationUpdated);
    }
    if (wsCallbacks.connected) {
      websocketService.off('connected', wsCallbacks.connected);
    }
    if (wsCallbacks.disconnected) {
      websocketService.off('disconnected', wsCallbacks.disconnected);
    }
    if (wsCallbacks.error) {
      websocketService.off('error', wsCallbacks.error);
    }
    if (wsCallbacks.messagesUpdated) {
      websocketService.off('messages-updated', wsCallbacks.messagesUpdated);
    }
  }

  // --- WebSocket для real-time сообщений ---
  function setupChatWebSocket() {
    const uid = auth.userId?.value ?? auth.user?.value?.id ?? null;
    if (!auth.isAuthenticated.value || !uid) return;

    clearWsHandlers();
    websocketService.connect(uid, { guestId: null });

    wsCallbacks.chatMessage = (message) => {
      const existingMessage = messages.value.find((m) => m.id === message.id);
      if (!existingMessage) {
        messages.value.push(message);
      }
    };
    wsCallbacks.conversationUpdated = () => {};
    wsCallbacks.connected = () => {};
    wsCallbacks.disconnected = () => {};
    wsCallbacks.error = () => {};
    wsCallbacks.messagesUpdated = () => {
      if (!messages.value.length) {
        loadMessages({ initial: true });
      }
    };

    websocketService.on('chat-message', wsCallbacks.chatMessage);
    websocketService.on('conversation-updated', wsCallbacks.conversationUpdated);
    websocketService.on('connected', wsCallbacks.connected);
    websocketService.on('disconnected', wsCallbacks.disconnected);
    websocketService.on('error', wsCallbacks.error);
    websocketService.on('messages-updated', wsCallbacks.messagesUpdated);
  }

  /** Live для web-гостя: guest-auth + reload истории с сервера */
  function setupGuestWebSocket() {
    if (auth.isAuthenticated.value || !guestId.value) return;

    clearWsHandlers();
    websocketService.connect(null, { guestId: guestId.value });

    wsCallbacks.chatMessage = () => {};
    wsCallbacks.conversationUpdated = () => {};
    wsCallbacks.connected = () => {};
    wsCallbacks.disconnected = () => {};
    wsCallbacks.error = () => {};
    wsCallbacks.messagesUpdated = (payload) => {
      if (payload?.guestId && guestId.value
        && String(payload.guestId).toLowerCase() !== String(guestId.value).toLowerCase()) {
        return;
      }
      scheduleGuestHistoryReload();
    };

    websocketService.on('chat-message', wsCallbacks.chatMessage);
    websocketService.on('conversation-updated', wsCallbacks.conversationUpdated);
    websocketService.on('connected', wsCallbacks.connected);
    websocketService.on('disconnected', wsCallbacks.disconnected);
    websocketService.on('error', wsCallbacks.error);
    websocketService.on('messages-updated', wsCallbacks.messagesUpdated);
  }
  
  function cleanupWebSocket() {
    if (guestHistoryReloadTimer) {
      clearTimeout(guestHistoryReloadTimer);
      guestHistoryReloadTimer = null;
    }
    if (websocketService) {
      clearWsHandlers();
      websocketService.disconnect();
      Object.keys(wsCallbacks).forEach(key => {
        wsCallbacks[key] = null;
      });
    }
  }

  const clearApplicationData = () => {
    messages.value = [];
  };

  const refreshApplicationData = () => {
    loadMessages({ initial: true });
  };

  // --- Инициализация --- 
  onMounted(() => {
    if (!auth.isAuthenticated.value && guestId.value) {
      loadGuestMessagesFromStorage();
      injectCmsSystemMessages().catch(() => {});
      setupGuestWebSocket();
      reloadGuestHistoryFromServer();
    } else if (auth.isAuthenticated.value) {
      loadMessages({ initial: true });
      setupChatWebSocket();
    } else {
      injectCmsSystemMessages().catch(() => {});
      if (guestId.value) setupGuestWebSocket();
    }

    window.addEventListener('clear-application-data', clearApplicationData);
    window.addEventListener('refresh-application-data', refreshApplicationData);

    // Логика обновления данных централизована в useAuth.js
  });
  
  onUnmounted(() => {
    cleanupWebSocket();
    window.removeEventListener('clear-application-data', clearApplicationData);
    window.removeEventListener('refresh-application-data', refreshApplicationData);
  });

  return {
    messages,
    cmsWelcome,
    newMessage,     // v-model
    attachments,    // v-model
    isLoading,
    messageLoading, // Содержит isLoadingHistory и hasMoreMessages
    userLanguage,
    hasUserSentMessage,
    loadMessages,
    handleSendMessage,
    loadGuestMessagesFromStorage, // Экспортируем на всякий случай
    linkGuestMessagesAfterAuth,   // Экспортируем для вызова после авторизации
    injectCmsSystemMessages,
  };
} 