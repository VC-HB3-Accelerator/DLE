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

const { Telegraf } = require('telegraf');
const logger = require('../utils/logger');
const encryptedDb = require('./encryptedDatabaseService');
const universalMediaProcessor = require('./UniversalMediaProcessor');
const aiProviderSettingsService = require('./aiProviderSettingsService');
const openaiProxy = require('./openaiProxy');

/**
 * TelegramBot - обработчик Telegram сообщений
 * Унифицированный интерфейс для работы с Telegram
 */
class TelegramBot {
  constructor() {
    this.name = 'TelegramBot';
    this.channel = 'telegram';
    this.bot = null;
    this.settings = null;
    this.isInitialized = false;
    this.status = 'inactive';
    this.telegrafOptions = {};
  }

  /**
   * Исходящий SOCKS (Blanc) из настроек openai / VPN-страницы.
   */
  async refreshOutboundProxy() {
    try {
      const openaiSettings = await aiProviderSettingsService.getProviderSettings('openai');
      const outbound = openaiProxy.resolveTelegrafOutbound(openaiSettings);
      this.telegrafOptions = outbound.telegram ? { telegram: outbound.telegram } : {};
      if (outbound.mode === 'direct') {
        logger.warn('[TelegramBot] outbound=direct (Blanc/SOCKS выключен)');
      } else {
        logger.warn(`[TelegramBot] outbound via ${outbound.mode} socks host=${outbound.proxyHost}`);
      }
    } catch (error) {
      this.telegrafOptions = {};
      logger.warn('[TelegramBot] Не удалось загрузить outbound proxy, direct:', error.message);
    }
  }

  createTelegraf() {
    return new Telegraf(this.settings.bot_token, this.telegrafOptions);
  }

  /**
   * Инициализация Telegram Bot
   */
  async initialize() {
    try {
      logger.info('[TelegramBot] 🚀 Инициализация Telegram Bot...');
      this.stopped = false;
      this.restartDelayMs = 0;
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      
      // Загружаем настройки из БД
      this.settings = await this.loadSettings();
      
      if (!this.settings || !this.settings.bot_token) {
        logger.warn('[TelegramBot] ⚠️ Настройки Telegram не найдены');
        this.status = 'not_configured';
        return { success: false, reason: 'not_configured' };
      }

      // Проверяем токен
      if (!this.settings.bot_token || typeof this.settings.bot_token !== 'string') {
        logger.error('[TelegramBot] ❌ Некорректный токен:', { 
          tokenExists: !!this.settings.bot_token,
          tokenType: typeof this.settings.bot_token,
          tokenLength: this.settings.bot_token?.length || 0
        });
        this.status = 'invalid_token';
        return { success: false, reason: 'invalid_token' };
      }

      // Проверяем токен через Telegram API (с таймаутом — иначе блокирует web-чат на минуты)
      try {
        await this.refreshOutboundProxy();
        logger.info('[TelegramBot] Проверяем токен через Telegram API...');
        const testBot = this.createTelegraf();
        const GETME_TIMEOUT_MS = Number(process.env.TELEGRAM_GETME_TIMEOUT_MS) || 10000;
        const me = await Promise.race([
          testBot.telegram.getMe(),
          new Promise((_, reject) => {
            setTimeout(() => {
              reject(Object.assign(new Error(`getMe timeout after ${GETME_TIMEOUT_MS}ms`), { code: 'ETIMEDOUT' }));
            }, GETME_TIMEOUT_MS);
          })
        ]);
        logger.info('[TelegramBot] ✅ Токен валиден, бот:', me.username);
        // Не вызываем stop() - может вызвать ошибку
      } catch (error) {
        logger.error('[TelegramBot] ❌ Токен невалиден или проблема с API:', {
          message: error.message,
          code: error.code,
          response: error.response?.data
        });
        this.status = 'invalid_token';
        return { success: false, reason: 'invalid_token' };
      }

      // Создаем экземпляр бота
      this.bot = this.createTelegraf();
      
      // Настраиваем обработчики
      this.setupHandlers();
      
      // Сначала помечаем как инициализированный
      this.isInitialized = true;
      this.status = 'active';
      
      // Polling в фоне; при 409 — повтор без блокировки initialize()
      this.launchWithRetry().catch((error) => {
        logger.error('[TelegramBot] Ошибка подключения к Telegram:', {
          message: error.message,
          code: error.code,
          response: error.response?.data,
          stack: error.stack
        });
        this.status = 'error';
      });

      logger.warn('[TelegramBot] ✅ Telegram Bot инициализирован (polling в фоне)');
      return { success: true };
      
    } catch (error) {
      if (error.message.includes('409: Conflict')) {
        logger.warn('[TelegramBot] ⚠️ Telegram Bot уже запущен в другом процессе');
        this.status = 'conflict';
          } else {
        logger.error('[TelegramBot] ❌ Ошибка инициализации:', error);
        this.status = 'error';
      }
      return { success: false, error: error.message };
    }
  }

  /**
   * Загрузка настроек из БД
   */
  async loadSettings() {
    try {
      const settings = await encryptedDb.getData('telegram_settings', {}, 1);
      if (!settings.length) {
        return null;
      }
      return settings[0];
    } catch (error) {
      logger.error('[TelegramBot] Ошибка загрузки настроек:', error);
      throw error;
    }
  }

  /**
   * Настройка обработчиков команд и сообщений
   */
  setupHandlers() {
    // Без catch Telegraf пробрасывает ошибку обработчика в цикл polling — бот молча перестаёт получать сообщения
    this.bot.catch((error, ctx) => {
      logger.error('[TelegramBot] Ошибка обработчика:', {
        message: error?.message,
        updateType: ctx?.updateType,
        chatId: ctx?.chat?.id,
        stack: error?.stack,
      });
    });

    // Обработчик команды /start — deep-link login (TZ_TELEGRAM_DEEPLINK_AUTH)
    this.bot.command('start', async (ctx) => {
      try {
        const fromText = String(ctx.message?.text || '')
          .replace(/^\/start(?:@\w+)?\s*/i, '')
          .trim();
        const payload = (ctx.startPayload || fromText || '').trim();
        const telegramId = ctx.from?.id != null ? String(ctx.from.id) : null;
        // warn: LOG_LEVEL по умолчанию warn — иначе /start не видно в docker logs
        logger.warn(`[TelegramBot] /start payload=${payload ? `${payload.slice(0, 6)}…` : '(empty)'} text=${String(ctx.message?.text || '').slice(0, 40)}`);

        if (!payload) {
          // Органический /start: welcome CMS (если есть), иначе подсказка про вход
          try {
            const systemMessages = require('./systemMessagesService');
            const viewer = { isGuest: true, userId: null, role: 'guest', createdAt: null, tagIds: [] };
            const welcome = await systemMessages.getActiveWelcome({ channel: 'telegram', viewer });
            if (welcome) {
              const lang = String(ctx.from?.language_code || 'ru').toLowerCase().startsWith('en') ? 'en' : 'ru';
              const formatted = systemMessages.formatWelcomeText(welcome, { locale: lang, channel: 'telegram' });
              const keyboard = systemMessages.telegramInlineKeyboard(welcome, lang);
              await ctx.reply(formatted.text || formatted.title || 'Welcome', keyboard
                ? { reply_markup: { inline_keyboard: keyboard } }
                : undefined);
              if (telegramId) {
                await systemMessages.tryRecordDelivery(welcome.id, 'telegram', String(telegramId));
              }
              return;
            }
          } catch (welcomeErr) {
            logger.warn('[TelegramBot] welcome on empty /start:', welcomeErr.message);
          }
          await ctx.reply(
            'Чтобы войти, откройте бота именно ссылкой с сайта (кнопка «Открыть бота»), а не через уже открытый чат.'
          );
          return;
        }

        const telegramLoginService = require('./telegramLoginService');
        const result = await telegramLoginService.completeFromStart(payload, telegramId);
        logger.warn(`[TelegramBot] /start login ok=${!!result.ok}`);
        await ctx.reply(result.message || (result.ok ? 'Готово. Можно вернуться на сайт.' : 'Ошибка входа.'));

        if (result.ok && telegramId) {
          try {
            const systemMessages = require('./systemMessagesService');
            const db = require('../db');
            const { rows } = await db.getQuery()(
              `SELECT u.id, u.role, u.created_at FROM users u
               JOIN user_identities ui ON ui.user_id = u.id
               WHERE decrypt_text(ui.provider_encrypted, $2) = 'telegram'
                 AND decrypt_text(ui.provider_id_encrypted, $2) = $1
               LIMIT 1`,
              [String(telegramId), require('../utils/encryptionUtils').getEncryptionKey()]
            );
            const user = rows[0];
            const viewer = user
              ? await systemMessages.buildViewerFromUserId(user.id)
              : { isGuest: true, userId: null, role: 'guest', createdAt: null, tagIds: [] };
            const welcome = await systemMessages.getActiveWelcome({ channel: 'telegram', viewer });
            if (welcome && !(await systemMessages.hasDelivery(welcome.id, 'telegram', String(telegramId)))) {
              const lang = String(ctx.from?.language_code || 'ru').toLowerCase().startsWith('en') ? 'en' : 'ru';
              const formatted = systemMessages.formatWelcomeText(welcome, { locale: lang, channel: 'telegram' });
              const keyboard = systemMessages.telegramInlineKeyboard(welcome, lang);
              await ctx.reply(formatted.text || formatted.title || 'Welcome', keyboard
                ? { reply_markup: { inline_keyboard: keyboard } }
                : undefined);
              await systemMessages.tryRecordDelivery(welcome.id, 'telegram', String(telegramId));
            }
          } catch (welcomeErr) {
            logger.warn('[TelegramBot] welcome after login:', welcomeErr.message);
          }
        }
      } catch (error) {
        logger.error('[TelegramBot] /start error:', error);
        try {
          await ctx.reply('Произошла ошибка при входе. Попробуйте снова с сайта.');
        } catch (_) {
          /* ignore */
        }
      }
    });

    // Callback кнопок CMS welcome
    this.bot.on('callback_query', async (ctx) => {
      try {
        const data = String(ctx.callbackQuery?.data || '');
        if (!data.startsWith('sysmsg:')) {
          await ctx.answerCbQuery();
          return;
        }
        const parts = data.split(':');
        const slug = parts[1];
        const branchId = parts[2];
        const systemMessages = require('./systemMessagesService');
        const msg = await systemMessages.getBySlug(slug);
        if (!msg) {
          await ctx.answerCbQuery('—');
          return;
        }
        const lang = String(ctx.from?.language_code || 'ru').toLowerCase().startsWith('en') ? 'en' : 'ru';
        const { branches } = systemMessages.formatWelcomeText(msg, { locale: lang, channel: 'telegram' });
        const branch = branches.find((b) => b.id === branchId);
        await ctx.answerCbQuery();
        if (branch?.payload) {
          const fakeCtx = {
            ...ctx,
            message: {
              message_id: ctx.callbackQuery?.message?.message_id,
              text: branch.payload,
              from: ctx.from,
              chat: ctx.chat || ctx.callbackQuery?.message?.chat,
              date: Math.floor(Date.now() / 1000),
            },
            updateType: 'message',
          };
          await this.handleMessage(fakeCtx);
        }
      } catch (error) {
        logger.error('[TelegramBot] callback_query sysmsg:', error);
        try {
          await ctx.answerCbQuery();
        } catch (_) {
          /* ignore */
        }
      }
    });

    // Обработчик команды /connect - подключение кошелька
    this.bot.command('connect', async (ctx) => {
      try {
        logger.info('[TelegramBot] 📨 Получена команда /connect');
        const telegramId = ctx.from.id.toString();
        
        const identityLinkService = require('./IdentityLinkService');
        const linkData = await identityLinkService.generateLinkToken('telegram', telegramId);
        
        await ctx.reply(
          `🔗 *Подключите Web3 кошелек для полного доступа*\n\n` +
          `Перейдите по ссылке:\n${linkData.linkUrl}\n\n` +
          `⏱ Ссылка действительна 1 час`,
          { parse_mode: 'Markdown' }
        );
        
        logger.info('[TelegramBot] Отправлена ссылка для подключения кошелька');
      } catch (error) {
        logger.error('[TelegramBot] Ошибка команды /connect:', error);
        ctx.reply('Произошла ошибка при создании ссылки. Попробуйте позже.');
      }
    });

    // Обработчик текстовых сообщений
    this.bot.on('text', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получено текстовое сообщение');
      await this.handleTextMessage(ctx);
    });

    // Обработчик документов
    this.bot.on('document', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получен документ');
      await this.handleMessage(ctx);
    });

    // Обработчик фото
    this.bot.on('photo', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получено фото');
      await this.handleMessage(ctx);
    });

    // Обработчик аудио
    this.bot.on('audio', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получено аудио');
      await this.handleMessage(ctx);
    });

    this.bot.on('voice', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получен voice');
      await this.handleMessage(ctx);
    });

    this.bot.on('video_note', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получен video_note');
      await this.handleMessage(ctx);
    });

    // Обработчик видео
    this.bot.on('video', async (ctx) => {
      logger.info('[TelegramBot] 📨 Получено видео');
      await this.handleMessage(ctx);
    });
  }

  /**
   * Обработка текстовых сообщений
   */
  async handleTextMessage(ctx) {
    const text = ctx.message.text.trim();
    
    // Пропускаем команды
    if (text.startsWith('/')) return;

    // Обрабатываем как обычное сообщение
    await this.handleMessage(ctx);
  }

  /**
   * Извлечение данных из Telegram сообщения
   * @param {Object} ctx - Telegraf context
   * @returns {Object} - Стандартизированные данные сообщения
   */
  async extractMessageData(ctx) {
    try {
      const telegramId = ctx.from.id.toString();
      let content = '';
      if (ctx.message.text) {
        content = ctx.message.text.trim();
      } else if (ctx.message.caption) {
        content = ctx.message.caption.trim();
      }

      const mediaFiles = [];
      let fileId, fileName, mimeType, fileSize, fileData;
      let kindHint = '';
      const { MEDIA_MAX_BYTES, detectAttachmentKind, mediaPlaceholder, isMediaTooLarge } = require('../utils/chatMedia');

        if (ctx.message.document) {
          fileId = ctx.message.document.file_id;
          fileName = ctx.message.document.file_name;
          mimeType = ctx.message.document.mime_type;
          fileSize = ctx.message.document.file_size;
        } else if (ctx.message.photo && ctx.message.photo.length > 0) {
          const photo = ctx.message.photo[ctx.message.photo.length - 1];
          fileId = photo.file_id;
          fileName = 'photo.jpg';
          mimeType = 'image/jpeg';
          fileSize = photo.file_size;
        } else if (ctx.message.audio) {
          fileId = ctx.message.audio.file_id;
          fileName = ctx.message.audio.file_name || 'audio.ogg';
          mimeType = ctx.message.audio.mime_type || 'audio/ogg';
          fileSize = ctx.message.audio.file_size;
        } else if (ctx.message.voice) {
          fileId = ctx.message.voice.file_id;
          fileName = 'voice.ogg';
          mimeType = ctx.message.voice.mime_type || 'audio/ogg';
          fileSize = ctx.message.voice.file_size;
          kindHint = 'audio';
        } else if (ctx.message.video_note) {
          fileId = ctx.message.video_note.file_id;
          fileName = 'video_note.mp4';
          mimeType = 'video/mp4';
          fileSize = ctx.message.video_note.file_size;
          kindHint = 'video_note';
        } else if (ctx.message.video) {
          fileId = ctx.message.video.file_id;
          fileName = ctx.message.video.file_name || 'video.mp4';
          mimeType = ctx.message.video.mime_type || 'video/mp4';
          fileSize = ctx.message.video.file_size;
        }
        
      // Если есть файл, загружаем его и обрабатываем
      if (fileId) {
        try {
          if (isMediaTooLarge(fileSize || 0)) {
            await ctx.reply(`Файл слишком большой (лимит ${Math.round(MEDIA_MAX_BYTES / (1024 * 1024))} МБ).`);
            return {
              channel: 'telegram',
              identifier: `telegram:${telegramId}`,
              content: content || mediaPlaceholder(kindHint || 'document'),
              attachments: [],
              metadata: { mediaRejected: 'MEDIA_TOO_LARGE', maxBytes: MEDIA_MAX_BYTES }
            };
          }
          const file = await ctx.telegram.getFile(fileId);
          const fileUrl = `https://api.telegram.org/file/bot${this.settings.token}/${file.file_path}`;
          const response = await openaiProxy.externalFetch(fileUrl);
          fileData = Buffer.from(await response.arrayBuffer());
          if (isMediaTooLarge(fileData.length)) {
            await ctx.reply(`Файл слишком большой (лимит ${Math.round(MEDIA_MAX_BYTES / (1024 * 1024))} МБ).`);
            return {
              channel: 'telegram',
              identifier: `telegram:${telegramId}`,
              content: content || '[file]',
              attachments: [],
              metadata: { mediaRejected: 'MEDIA_TOO_LARGE' }
            };
          }
          const kind = detectAttachmentKind({ filename: fileName, mimetype: mimeType, hint: kindHint });
          mediaFiles.push({
            filename: fileName,
            mimetype: mimeType,
            size: fileData.length,
            data: fileData,
            kind
          });
        } catch (fileError) {
          logger.error('[TelegramBot] Ошибка загрузки файла:', fileError);
        }
      }

      const firstAtt = mediaFiles[0] || null;
      return {
        channel: 'telegram',
        identifier: `telegram:${telegramId}`,
        content: content || (firstAtt ? mediaPlaceholder(firstAtt.kind) : ''),
        attachments: mediaFiles,
        metadata: {
          telegramUsername: ctx.from.username,
          telegramFirstName: ctx.from.first_name,
          telegramLastName: ctx.from.last_name,
          messageId: ctx.message.message_id,
          chatId: ctx.chat.id,
          hasMedia: mediaFiles.length > 0,
          attachment_kind: firstAtt?.kind || null
        }
      };
    } catch (error) {
      logger.error('[TelegramBot] Ошибка извлечения данных из сообщения:', error);
      throw error;
    }
  }

  /**
   * Загрузка файла из Telegram
   * @param {Object} attachment - Данные вложения
   * @returns {Promise<Buffer>} - Буфер с данными файла
   */
  async downloadAttachment(attachment) {
    try {
      const fileLink = await attachment.ctx.telegram.getFileLink(attachment.fileId);
      const res = await openaiProxy.externalFetch(fileLink.href);
      if (typeof res.buffer === 'function') return res.buffer();
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      logger.error('[TelegramBot] Ошибка загрузки файла:', error);
      return null;
    }
  }

  /**
   * Обработка сообщения через процессор
   * @param {Object} ctx - Telegraf context
   * @param {Function} processor - Функция обработки сообщения
   */
  async handleMessage(ctx, processor = null) {
    try {
      await ctx.replyWithChatAction('typing');
      
      // Извлекаем данные из сообщения
      const messageData = await this.extractMessageData(ctx);

      if (messageData?.metadata?.mediaRejected) {
        return;
      }

      if (ctx.message?.reply_to_message) {
        try {
          if (await require('./broadcastChatRelayService').handleTelegramReply(ctx, messageData)) return;
        } catch (broadcastErr) {
          logger.error('[TelegramBot] Ответ на рассылку:', broadcastErr);
          await ctx.reply('Не удалось сохранить ответ в беседу. Откройте карточку на сайте.');
          return;
        }
      }

      try {
        const chatRoleCapabilitiesService = require('./chatRoleCapabilitiesService');
        const identityService = require('./identity-service');
        const telegramId = ctx.from?.id != null ? String(ctx.from.id) : '';
        let tgRole = 'guest';
        if (telegramId) {
          const linked = await identityService.findUserByIdentity('telegram', telegramId);
          if (linked?.role) tgRole = linked.role;
        }
        let caps;
        try {
          caps = await chatRoleCapabilitiesService.getCaps(tgRole);
        } catch (capErr) {
          logger.warn('[TelegramBot] caps unavailable:', capErr.message);
          await ctx.reply('Права чата временно недоступны. Попробуйте позже.');
          return;
        }
        const firstAtt = (messageData.attachments || [])[0] || null;
        const check = chatRoleCapabilitiesService.assertChatCap(caps, {
          text: messageData.content,
          mimetype: firstAtt?.mimetype || '',
          filename: firstAtt?.filename || '',
          hint: firstAtt?.kind === 'video_note' ? 'video_note' : ''
        });
        if (!check.ok) {
          await ctx.reply('Этот тип сообщения недоступен.');
          return;
        }
      } catch (capGateErr) {
        logger.warn('[TelegramBot] cap gate:', capGateErr.message);
        await ctx.reply('Этот тип сообщения недоступен.');
        return;
      }

      logger.info(`[TelegramBot] Обработка сообщения от пользователя: ${messageData.identifier}`);

      // Загружаем вложения если есть
      for (const attachment of messageData.attachments || []) {
        if (attachment.data) continue;
        const buffer = await this.downloadAttachment(attachment);
        if (buffer) {
          attachment.data = buffer;
          delete attachment.ctx;
        }
      }

      // Используем установленный процессор или переданный
      const messageProcessor = processor || this.messageProcessor;
      
      if (!messageProcessor) {
        await ctx.reply('Сообщение получено и будет обработано.');
          return;
        }

      // Обрабатываем сообщение через унифицированный процессор
      // Системное сообщение о согласиях будет добавлено к ответу ИИ внутри процессора
      const result = await messageProcessor(messageData);

      // Отправляем ответ пользователю
      // Системное сообщение о согласиях уже включено в ответ ИИ (если нужно)
      if (result.success && result.aiResponse) {
        const text = result.aiResponse.response || '';
        const aiMedia = result.aiMedia;
        if (aiMedia?.kind === 'audio' && (aiMedia.buffer || aiMedia.data)) {
          try {
            await ctx.replyWithVoice({ source: aiMedia.buffer || aiMedia.data, filename: aiMedia.filename || 'voice.wav' });
            if (text) await ctx.reply(text);
          } catch (voiceErr) {
            logger.warn('[TelegramBot] sendVoice fallback text:', voiceErr.message);
            if (text) await ctx.reply(text);
          }
        } else if ((aiMedia?.kind === 'video_note' || aiMedia?.kind === 'video') && (aiMedia.buffer || aiMedia.data)) {
          try {
            if (aiMedia.kind === 'video_note') {
              await ctx.replyWithVideoNote({ source: aiMedia.buffer || aiMedia.data });
            } else {
              await ctx.replyWithVideo({ source: aiMedia.buffer || aiMedia.data });
            }
            if (text) await ctx.reply(text);
          } catch (vnErr) {
            logger.warn('[TelegramBot] video out fallback text:', vnErr.message);
            if (text) await ctx.reply(text);
          }
        } else if (text) {
          await ctx.reply(text);
        }
      } else if (result.success) {
        await ctx.reply('Сообщение получено');
      } else {
        await ctx.reply('Произошла ошибка при обработке сообщения');
      }

      } catch (error) {
      logger.error('[TelegramBot] Ошибка обработки сообщения:', error);
        try {
          await ctx.reply('Произошла ошибка при обработке вашего сообщения. Попробуйте позже.');
        } catch (replyError) {
        logger.error('[TelegramBot] Не удалось отправить сообщение об ошибке:', replyError);
      }
    }
  }

  /**
   * Запуск polling с повтором при 409.
   * Telegraf.launch() резолвится только при остановке — поэтому не await'им «успешное» соединение.
   */
  async launchWithRetry({ maxAttempts = 8, delayMs = 2500 } = {}) {
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (!this.bot) {
          await this.refreshOutboundProxy();
          this.bot = this.createTelegraf();
          this.setupHandlers();
        }
        await this.startPollingOrThrow();
        return;
      } catch (error) {
        lastError = error;
        const isConflict = error?.code === 409 || /409|Conflict/i.test(error?.message || '');
        if (!isConflict || attempt === maxAttempts) {
          throw error;
        }
        logger.warn(`[TelegramBot] 409 Conflict, повтор ${attempt}/${maxAttempts} через ${delayMs}ms`);
        try {
          if (this.bot) {
            await this.bot.stop('409-retry').catch(() => {});
          }
        } catch (_) {
          /* ignore */
        }
        this.bot = null;
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw lastError;
  }

  /**
   * Стартует polling; резолвит после короткого окна без ошибки,
   * реджектит при быстрой ошибке (в т.ч. 409).
   */
  startPollingOrThrow({ warmupMs = 4000 } = {}) {
    const bot = this.bot;
    return new Promise((resolve, reject) => {
      let settled = false;
      logger.warn('[TelegramBot] Запуск polling...');
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.status = 'active';
        logger.warn('[TelegramBot] ✅ Polling активен');
        resolve();
      }, warmupMs);

      bot
        .launch({
          dropPendingUpdates: true,
          allowedUpdates: ['message', 'callback_query']
        })
        .then(() => {
          // штатная остановка
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
          this.status = 'inactive';
          logger.warn('[TelegramBot] Polling остановлен');
        })
        .catch((error) => {
          if (settled) {
            logger.error('[TelegramBot] ❌ Polling упал после старта:', {
              message: error.message,
              code: error.code
            });
            this.status = 'error';
            if (this.bot === bot) this.schedulePollingRestart(error);
            return;
          }
          settled = true;
          clearTimeout(timer);
          logger.error('[TelegramBot] ❌ Ошибка запуска:', {
            message: error.message,
            code: error.code,
            response: error.response?.data,
            stack: error.stack
          });
          reject(error);
        });
    });
  }

  /**
   * Перезапуск polling после падения: 30 с, удвоение до 5 мин, сброс после успешного старта.
   * Не перезапускаем после stop() и при 401 (токен отозван — повтор бесполезен).
   */
  schedulePollingRestart(error) {
    if (this.stopped || this.restartTimer) return;
    if (error?.code === 401) {
      this.status = 'invalid_token';
      logger.error('[TelegramBot] Токен отклонён Telegram (401) — polling не перезапускаем');
      return;
    }
    const delayMs = this.restartDelayMs || 30000;
    this.restartDelayMs = Math.min(delayMs * 2, 5 * 60 * 1000);
    logger.warn(`[TelegramBot] Перезапуск polling через ${Math.round(delayMs / 1000)} с`);
    this.restartTimer = setTimeout(async () => {
      this.restartTimer = null;
      if (this.stopped) return;
      // Старый экземпляр уже остановлен падением; Telegraf.stop() на нём бросает «Bot is not running!»
      this.bot = null;
      try {
        await this.launchWithRetry();
        if (!this.stopped) this.restartDelayMs = 0;
      } catch (restartError) {
        logger.error('[TelegramBot] Перезапуск polling не удался:', {
          message: restartError.message,
          code: restartError.code,
        });
        this.status = 'error';
        this.schedulePollingRestart(restartError);
      }
    }, delayMs);
    this.restartTimer.unref?.();
  }

  /**
   * @deprecated use startPollingOrThrow / launchWithRetry
   */
  async launch() {
    return this.startPollingOrThrow();
  }


  /**
   * Установка процессора сообщений
   * @param {Function} processor - Функция обработки сообщений
   */
  setMessageProcessor(processor) {
    this.messageProcessor = processor;
    logger.info('[TelegramBot] ✅ Процессор сообщений установлен');
  }

  /**
   * Проверка статуса бота
   * @returns {Object} - Статус бота
   */
  getStatus() {
    return {
      name: this.name,
      channel: this.channel,
      isInitialized: this.isInitialized,
      status: this.status,
      hasSettings: !!this.settings
    };
  }

  /**
   * Получение экземпляра бота (для совместимости)
   * @returns {Object} - Экземпляр Telegraf бота
   */
  getBot() {
    return this.bot;
  }

  /**
   * Остановка бота
   */
  async stop() {
    try {
      logger.info('[TelegramBot] 🛑 Остановка Telegram Bot...');
      this.stopped = true;
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }
      
      if (this.bot) {
        await this.bot.stop();
        this.bot = null;
      }
      
      this.isInitialized = false;
      this.status = 'inactive';
      
      logger.info('[TelegramBot] ✅ Telegram Bot остановлен');
  } catch (error) {
      logger.error('[TelegramBot] ❌ Ошибка остановки:', error);
    throw error;
  }
}
}

module.exports = TelegramBot;

