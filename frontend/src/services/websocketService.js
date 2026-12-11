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

/**
 * WebSocket сервис для реального времени обновлений
 */

class WebSocketService {
  constructor() {
    // console.log('🔌 [WebSocket] Конструктор вызван');
    this.ws = null;
    this.isConnected = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.reconnectDelay = 1000; // 1 секунда
    this.listeners = new Map();
    /** Глобальные подписки (оверлей звонков): disconnect() их не очищает. */
    this.persistentListeners = new Map();
    this.userId = null;
    this.guestId = null;
    // console.log('🔌 [WebSocket] Конструктор завершен');
  }

  // Подключение к WebSocket серверу
  connect(userId = null, options = {}) {
    // console.log('🔌 [WebSocket] Попытка подключения, userId:', userId);
    if (options && Object.prototype.hasOwnProperty.call(options, 'guestId')) {
      this.guestId = options.guestId || null;
    }
    if (userId != null) {
      this.userId = userId;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (this.userId) {
        this.send({ type: 'auth', userId: this.userId });
      }
      if (this.guestId) {
        this.send({ type: 'guest-auth', guestId: this.guestId });
      }
      return;
    }
    
    try {
      // Определяем WebSocket URL
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      // Подключаемся к бэкенду через Vite proxy
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      
      // console.log('🔌 [WebSocket] Подключение к:', wsUrl);
      // console.log('🔌 [WebSocket] Текущий хост:', window.location.host);
      
      this.ws = new WebSocket(wsUrl);
      
      this.ws.onopen = () => {
        // console.log('✅ [WebSocket] Подключение установлено');
        this.isConnected = true;
        this.reconnectAttempts = 0;
        
        // Аутентификация пользователя / подписка web-гостя
        if (this.userId) {
          this.send({
            type: 'auth',
            userId: this.userId
          });
        }
        if (this.guestId) {
          this.send({
            type: 'guest-auth',
            guestId: this.guestId
          });
        }
        
        this.emit('connected');
      };
      
      this.ws.onclose = (event) => {
        // console.log('🔌 [WebSocket] Соединение закрыто:', event.code, event.reason);
        this.isConnected = false;
        this.emit('disconnected', event);
        
        // Попытка переподключения
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
          this.reconnectAttempts++;
          // console.log(`🔄 [WebSocket] Попытка переподключения ${this.reconnectAttempts}/${this.maxReconnectAttempts}`);
          
          setTimeout(() => {
            this.connect(this.userId, { guestId: this.guestId });
          }, this.reconnectDelay * this.reconnectAttempts);
        } else {
          // console.error('❌ [WebSocket] Превышено максимальное количество попыток переподключения');
          this.emit('reconnect-failed');
        }
      };
      
      this.ws.onerror = (error) => {
        // console.error('❌ [WebSocket] Ошибка соединения:', error);
        this.emit('error', error);
      };
      
      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          // console.log('📨 [WebSocket] Получено сообщение:', data);
          // console.log('📨 [WebSocket] Тип сообщения:', data.type);
          this.handleMessage(data);
        } catch (error) {
          // console.error('❌ [WebSocket] Ошибка парсинга сообщения:', error);
        }
      };
      
    } catch (error) {
      // console.error('❌ [WebSocket] Ошибка создания соединения:', error);
      this.emit('error', error);
    }
  }

  // Отправка сообщения
  send(data) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    } else {
      // console.warn('⚠️ [WebSocket] Соединение не установлено, сообщение не отправлено:', data);
    }
  }

  // Обработка входящих сообщений
  handleMessage(data) {
    switch (data.type) {
      case 'auth-success':
        // console.log('✅ [WebSocket] Аутентификация успешна для пользователя:', data.userId);
        this.emit('auth-success', data);
        break;

      case 'guest-auth-success':
        this.emit('guest-auth-success', data);
        break;

      case 'guest-auth-error':
        this.emit('guest-auth-error', data);
        break;
        
      case 'chat-message':
        // console.log('💬 [WebSocket] Новое сообщение чата:', data.message);
        this.emit('chat-message', data.message);
        break;
        
      case 'conversation-updated':
        // console.log('📝 [WebSocket] Обновление диалога:', data.conversationId);
        this.emit('conversation-updated', data.conversationId);
        break;
        
      case 'messages-updated':
        // console.log('📨 [WebSocket] Обновление сообщений');
        this.emit('messages-updated', data);
        break;
        
      case 'contacts-updated':
        // console.log('👥 [WebSocket] Обновление контактов');
        this.emit('contacts-updated');
        break;
        
      case 'tags-updated':
        // console.log('🔔 [websocketService] Получено сообщение tags-updated:', data);
                  // console.log('🔔 [websocketService] Количество слушателей tags-updated:', this.listeners.get('tags-updated')?.length || 0);
        this.emit('tags-updated', data);
        break;
        
      case 'lead-event':
        this.emit('lead-event', data);
        break;

      case 'auth-revoked':
        this.emit('auth-revoked', data);
        break;

      case 'table-updated': {
        const tableId = String(data.tableId);
        const subscribers = tableUpdateSubscribers[tableId] || tableUpdateSubscribers[data.tableId] || [];
        subscribers.forEach(cb => cb(data));
        break;
      }

      case 'inbound-call-ringing':
      case 'inbound-call-taken':
      case 'inbound-call-cancelled':
      case 'inbound-call-state':
      case 'inbound-calls-journal-updated':
      case 'conference-invites-updated':
      case 'new-message-notice':
      case 'inbox-unread-changed':
      case 'messages-read':
        this.emit(data.type, data);
        break;
        
      default:
        // console.log('❓ [WebSocket] Неизвестный тип сообщения:', data.type);
        this.emit('unknown-message', data);
    }
  }

  // Подписка на события
  on(event, callback) {
    // console.log('🔌 [WebSocket] Подписка на событие:', event);
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(callback);
          // console.log('🔌 [WebSocket] Количество слушателей для', event, ':', this.listeners.get(event).length);
  }

  // Отписка от событий
  off(event, callback) {
    if (this.listeners.has(event)) {
      const callbacks = this.listeners.get(event);
      const index = callbacks.indexOf(callback);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  onPersistent(event, callback) {
    if (!this.persistentListeners.has(event)) {
      this.persistentListeners.set(event, new Set());
    }
    this.persistentListeners.get(event).add(callback);
    return () => {
      this.persistentListeners.get(event)?.delete(callback);
    };
  }

  // Эмиссия событий
  emit(event, data) {
    // console.log('🔌 [WebSocket] Эмиссия события:', event, 'с данными:', data);
    const persistent = this.persistentListeners.get(event);
    if (persistent) {
      persistent.forEach((callback) => {
        try {
          callback(data);
        } catch (error) {
          // обработчик не должен ронять остальные
        }
      });
    }
    if (this.listeners.has(event)) {
      const callbacks = this.listeners.get(event);
              // console.log('🔌 [WebSocket] Количество колбэков для', event, ':', callbacks.length);
      callbacks.forEach((callback, index) => {
        try {
          // console.log('🔌 [WebSocket] Выполняем колбэк #', index, 'для события', event);
          callback(data);
        } catch (error) {
                      // console.error(`❌ [WebSocket] Ошибка в обработчике события ${event}:`, error);
        }
      });
    } else {
      // console.log('🔌 [WebSocket] Нет слушателей для события:', event);
    }
  }

  // Отключение
  disconnect() {
    this.guestId = null;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.isConnected = false;
    this.listeners.clear();
    // console.log('🔌 [WebSocket] Отключен');
  }

  /** Поднять сокет заново, если он закрыт (после disconnect() или исчерпанных попыток). */
  ensureConnected(options = {}) {
    const state = this.ws ? this.ws.readyState : null;
    if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) {
      if (options.guestId && options.guestId !== this.guestId) {
        this.connect(null, { guestId: options.guestId });
      }
      return;
    }
    this.reconnectAttempts = 0;
    this.connect(null, options.guestId ? { guestId: options.guestId } : {});
  }

  // Получение статуса соединения
  getStatus() {
    return {
      isConnected: this.isConnected,
      readyState: this.ws ? this.ws.readyState : null,
      reconnectAttempts: this.reconnectAttempts,
      userId: this.userId
    };
  }
}

// Создаем единственный экземпляр
const websocketService = new WebSocketService();
  // console.log('🔌 [WebSocket] Сервис создан');

// Подписчики на обновления таблиц: tableId -> [callback]
const tableUpdateSubscribers = {};

function onTableUpdate(tableId, callback) {
  const key = String(tableId);
  if (!tableUpdateSubscribers[key]) {
    tableUpdateSubscribers[key] = [];
  }
  tableUpdateSubscribers[key].push(callback);
  // Возвращаем функцию для отписки
  return () => {
    tableUpdateSubscribers[key] = tableUpdateSubscribers[key].filter(cb => cb !== callback);
  };
}

export default {
  websocketService,
  onTableUpdate,
};
  // console.log('🔌 [WebSocket] Экспорт завершен');

// Автоматически подключаемся при загрузке модуля
  // console.log('🔌 [WebSocket] Автоматическое подключение...');
setTimeout(() => {
      // console.log('🔌 [WebSocket] Подключаемся через 1 секунду...');
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/demo/')) return;
  websocketService.connect();
}, 1000);

// Добавляем периодическую проверку состояния соединения
setInterval(() => {
  const status = websocketService.getStatus();
      // console.log('🔌 [WebSocket] Статус соединения:', status);
}, 10000); // Проверяем каждые 10 секунд 