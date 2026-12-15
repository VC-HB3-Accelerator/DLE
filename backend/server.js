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

require('dotenv').config();

// Функция для настройки NO_PROXY на основе RPC провайдеров из базы данных
async function configureNoProxyFromRpcProviders() {
  try {
    const rpcService = require('./services/rpcProviderService');
    const providers = await rpcService.getAllRpcProviders();
    
    const rpcDomains = providers
      .map(provider => provider.rpc_url)
      .filter(url => url && url.startsWith('http'))
      .map(url => {
        try {
          const urlObj = new URL(url);
          return urlObj.hostname;
        } catch (e) {
          return null;
        }
      })
      .filter(hostname => hostname)
      .filter((hostname, index, array) => array.indexOf(hostname) === index); // убираем дубликаты
    
    if (rpcDomains.length > 0) {
      const existingNoProxy = process.env.NO_PROXY || '';
      
      // Добавляем RPC домены к существующему NO_PROXY
      const newDomains = rpcDomains.filter(domain => !existingNoProxy.includes(domain));
      
      if (newDomains.length > 0) {
        process.env.NO_PROXY = existingNoProxy ? `${existingNoProxy},${newDomains.join(',')}` : newDomains.join(',');
        console.log('[Server] ✅ Добавлены RPC домены в NO_PROXY:', newDomains.join(', '));
        console.log('[Server] 📋 Обновленный NO_PROXY:', process.env.NO_PROXY);
      } else {
        console.log('[Server] ℹ️ Все RPC домены уже в NO_PROXY');
      }
    } else {
      console.warn('[Server] ⚠️ Не найдено RPC провайдеров для настройки NO_PROXY');
    }
  } catch (error) {
    console.warn('[Server] ❌ Не удалось загрузить RPC провайдеры для NO_PROXY:', error.message);
  }
}

// Экспортируем функцию для использования в других модулях
module.exports.configureNoProxyFromRpcProviders = configureNoProxyFromRpcProviders;

const { app, nonceStore } = require('./app');
const http = require('http');
const { initWSS } = require('./wsHub');
const deploymentWebSocketService = require('./services/deploymentWebSocketService');
const logger = require('./utils/logger');
// systemReadinessService удален - теперь используется WebSocket endpoint
const { initDbPool, seedAIAssistantSettings } = require('./db');
const memoryMonitor = require('./utils/memoryMonitor');

const PORT = process.env.PORT || 8000;

// console.log('Начало выполнения server.js');
// console.log('Переменная окружения PORT:', process.env.PORT);
// console.log('Используемый порт:', process.env.PORT || 8000);

const server = http.createServer(app);
initWSS(server);

async function startServer() {
  await initDbPool();
  try {
    require('./services/openaiProxy').installOrchestratorFetch();
  } catch (error) {
    console.warn('[Server] outbound proxy for orchestrator:', error.message);
  }
  try {
    const { ensureVoiceCallSchemaSafe } = require('./services/voiceCallSchema');
    await ensureVoiceCallSchemaSafe();
    require('./services/voiceCallSessionService').startWatchdog();
  } catch (error) {
    console.warn('[Server] voice call schema:', error.message);
  }
  try {
    await require('./services/inboundCallService').initialize();
  } catch (error) {
    console.warn('[Server] inbound calls:', error.message);
  }
  
  // Настройка NO_PROXY для RPC провайдеров из базы данных
  await configureNoProxyFromRpcProviders();

  // under5m — сразу после БД, до тяжёлых recover (те могут долго/виснуть)
  try {
    const under5mResume = require('./services/under5mDeleteJobService').resumeIfInterrupted();
    if (under5mResume.resumed) {
      console.log('[Server] ✅ under5m delete: продолжение прерванной сессии');
    } else {
      console.log(`[Server] under5m delete resume: ${under5mResume.reason || 'skip'}`);
    }
  } catch (error) {
    console.warn('[Server] ❌ under5m delete resume:', error.message);
  }

  try {
    const recovery = await require('./services/listingBatchService').resumeRecoverableJobs();
    console.log(`[Server] ✅ Оркестратор восстановил batch jobs: ${recovery.recovered}`);
  } catch (error) {
    console.warn('[Server] ❌ Не удалось восстановить batch jobs:', error.message);
  }

  try {
    const lead = await require('./services/orchLeadLoop').recover();
    console.log(`[Server] ✅ Ведущий агент продолжил задачи: ${lead.resumed}`);
  } catch (error) {
    console.warn('[Server] ❌ Не удалось продолжить задачи ведущего:', error.message);
  }

  try {
    require('./services/listingTermService').startExpiryScheduler();
    console.log('[Server] ✅ Снятие объявлений с истёкшим сроком запущено');
  } catch (error) {
    console.warn('[Server] ❌ Снятие объявлений с истёкшим сроком:', error.message);
  }

  try {
    require('./services/listingDraftPublishJobService').initialize();
    console.log('[Server] ✅ Очередь массовой публикации черновиков инициализирована');
  } catch (error) {
    console.warn('[Server] ❌ Очередь массовой публикации черновиков:', error.message);
  }
  try {
    require('./services/orchSchedules').startScheduler();
    console.log('[Server] ✅ Задачи ведущего по расписанию: проверка раз в минуту');
  } catch (error) {
    console.warn('[Server] ❌ Задачи ведущего по расписанию:', error.message);
  }

  try {
    require('./services/orchJobRefs').startSweepScheduler();
    console.log('[Server] ✅ Уборка старых образцов агента запущена');
  } catch (error) {
    console.warn('[Server] ❌ Уборка старых образцов агента:', error.message);
  }

  try {
    require('./services/conferenceLivekitService').startEmptyRoomSweeper();
    console.log('[Server] ✅ Автозавершение пустых конференций: проверка раз в минуту');
  } catch (error) {
    console.warn('[Server] ❌ Автозавершение пустых конференций:', error.message);
  }

  try {
    require('./services/catalogAttrProfilesService').startProfilesScheduler();
    console.log('[Server] ✅ Сводка каскада фильтров: обновление раз в час');
  } catch (error) {
    console.warn('[Server] ❌ Сводка каскада фильтров:', error.message);
  }
  
  // Инициализация AI ассистента В ФОНЕ (неблокирующая)
  seedAIAssistantSettings().catch(error => {
    console.warn('[Server] Ollama недоступен, AI ассистент будет инициализирован позже:', error.message);
  });
  
  // ⏳ НОВОЕ: Ожидание готовности Ollama перед запуском ботов
  const { waitForOllama } = require('./utils/waitForOllama');
  
  // Запускаем ожидание Ollama в фоне (не блокируем старт сервера)
  waitForOllama({
    maxWaitTime: 4 * 60 * 1000,  // 4 минуты
    retryInterval: 5000,          // 5 секунд между попытками
    required: false               // Не обязательно - запустим боты даже без Ollama
  })
    .then((ollamaReady) => {
      if (ollamaReady) {
        console.log('[Server] ✅ Ollama готов к работе');
      } else {
        console.warn('[Server] ⚠️ Ollama не готов, боты будут работать с ограниченным функционалом AI');
      }
      
      // Инициализация ботов ПОСЛЕ ожидания Ollama
      console.log('[Server] ▶️ Импортируем BotManager...');
      const botManager = require('./services/botManager');
      console.log('[Server] ▶️ Вызываем botManager.initialize()...');
      
      return botManager.initialize();
    })
    .then(async () => {
      console.log('[Server] ✅ botManager.initialize() завершен');

      const broadcastQueueService = require('./services/broadcastQueueService');
      try {
        await broadcastQueueService.initialize();
        console.log('[Server] ✅ Очередь рассылок инициализирована');
      } catch (error) {
        console.error('[Server] ❌ Ошибка инициализации очереди рассылок:', error.message);
        logger.error('[App] Ошибка инициализации очереди рассылок:', error);
      }

      try {
        const contactSiteParserService = require('./services/contactSiteParserService');
        contactSiteParserService.startScheduler();
        console.log('[Server] ✅ Планировщик парсера сайтов контактов запущен');
      } catch (error) {
        console.error('[Server] ❌ Ошибка запуска планировщика парсера сайтов:', error.message);
        logger.error('[App] Ошибка планировщика парсера сайтов:', error);
      }

      try {
        require('./services/contactParseProposeService').initialize();
        console.log('[Server] ✅ Прогоны парсера контактов: продолжение после перезапуска');
      } catch (error) {
        console.warn('[Server] ❌ Прогоны парсера контактов:', error.message);
      }

      try {
        const contactImportJobService = require('./services/contactImportJobService');
        contactImportJobService.initialize();
        console.log('[Server] ✅ Очередь импорта контактов инициализирована');
      } catch (error) {
        console.error('[Server] ❌ Ошибка инициализации очереди импорта контактов:', error.message);
        logger.error('[App] Ошибка очереди импорта контактов:', error);
      }

      try {
        const accessResolverService = require('./services/accessResolverService');
        accessResolverService.initialize();
        console.log('[Server] ✅ Access resolver (roles + CRM scope) инициализирован');
      } catch (error) {
        console.error('[Server] ❌ Ошибка инициализации access resolver:', error.message);
        logger.error('[App] Ошибка access resolver:', error);
      }

      try {
        const contactProvenanceService = require('./services/contactProvenanceService');
        contactProvenanceService.initialize();
        console.log('[Server] ✅ Contact provenance backfill запущен');
      } catch (error) {
        console.warn('[Server] contactProvenance initialize:', error.message);
      }

      try {
        require('./services/contactViewerFieldsService').initialize();
        console.log('[Server] ✅ Contact viewer fields (личные имя/комментарий) готовы');
      } catch (error) {
        console.warn('[Server] contactViewerFields initialize:', error.message);
      }

      try {
        require('./services/contactViewerTagsService').initialize();
        console.log('[Server] ✅ Contact viewer tags (личные теги) готовы');
      } catch (error) {
        console.warn('[Server] contactViewerTags initialize:', error.message);
      }

      try {
        require('./services/contactViewerFilesService').initialize();
        console.log('[Server] ✅ Contact viewer files (личные файлы) готовы');
      } catch (error) {
        console.warn('[Server] contactViewerFiles initialize:', error.message);
      }
    })
    .then(() => {
      // Запускаем AI Queue Worker после инициализации ботов
      if (process.env.USE_AI_QUEUE !== 'false') {
        const aiQueue = require('./services/ai-queue');
        aiQueue.startWorker();
        console.log('[Server] ✅ AI Queue Worker запущен');
      }
      
      // ✨ Запускаем периодическую проверку ролей пользователей
      const authService = require('./services/auth-service');
      authService.startRoleUpdateInterval();
      console.log('[Server] ✅ Периодическая проверка ролей запущена');
      
      // ✨ Выполняем немедленную проверку ролей при запуске
      authService.updateUserRolesPeriodically().catch(error => {
        console.error('[Server] ❌ Ошибка при первоначальной проверке ролей:', error);
      });
    })
    .catch(error => {
      console.error('[Server] ❌ Ошибка инициализации:', error.message);
      logger.error('[Server] Ошибка инициализации ботов:', error);
    });
  
  console.log(`✅ Server is running on port ${PORT}`);
}

/** Совпадает с FEED_PAGE_SIZE в BlogView.vue — иначе прогретый ключ кеша не попадёт в запрос ленты. */
const FEED_WARM_PAGE_SIZE = 24;
/** BlogView / боты на /obyavleniya: limit + cursor=start, без section. */
const FEED_WARM_MAIN_PATH = `/api/pages/blog/all?limit=${FEED_WARM_PAGE_SIZE}&cursor=start`;

function warmHttpGet(path, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path, timeout: timeoutMs }, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', resolve);
    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
  });
}

/** Параллельный прогрев без очереди «по одному» (разделы — только в фоне). */
async function warmHttpPool(paths, concurrency = 8) {
  const list = paths.filter(Boolean);
  if (!list.length) return 0;
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, list.length) }, async () => {
    while (index < list.length) {
      const path = list[index];
      index += 1;
      await warmHttpGet(path);
    }
  });
  await Promise.all(workers);
  return list.length;
}

/** Сразу после listen: одна тяжёлая порция «Все разделы» в SWR-кеш (боты / главная лента). */
async function warmFeedCritical() {
  // До прогрева каруселей: иначе slow-path по сырым таблицам, пока scheduler ещё не стартовал
  try {
    const flags = await require('./services/catalogAttrProfilesService').syncFlagsFromDb();
    console.log(
      `[Server] catalogProfiles flags: ready=${flags.ready} countsReady=${flags.countsReady}`
    );
  } catch (error) {
    logger.warn('[Server] catalogProfiles sync:', error.message);
  }
  const t0 = Date.now();
  await warmHttpGet(FEED_WARM_MAIN_PATH);
  const ms = Date.now() - t0;
  console.log(`[Server] Критический прогрев ленты (${FEED_WARM_MAIN_PATH}): ${ms}ms`);
  await Promise.all([
    warmHttpGet('/api/catalog/feed-carousels'),
    warmHttpGet('/api/catalog/filters?scope=blog&only_used=1'),
    warmHttpGet('/api/catalog/filters/available?scope=blog'),
    warmHttpGet('/api/settings/sidebar-notice'),
  ]);
  return ms;
}

/** Разделы каталога — не блокируют первый ответ ленты. */
async function warmFeedSectionsBackground() {
  const paths = [];
  try {
    const catalogFilters = require('./services/catalogFiltersService');
    const { FEED_CAROUSEL_TYPE_SECTIONS } = require('./constants/feedCarousels');
    const sections = await catalogFilters.listSections({ activeOnly: true });
    paths.push('/api/catalog/feed-carousels?sections_only=1');
    for (const typeSlug of FEED_CAROUSEL_TYPE_SECTIONS) {
      paths.push(`/api/catalog/feed-carousels?section=${encodeURIComponent(typeSlug)}`);
    }
    for (const s of sections) {
      if (!s.slug) continue;
      const slug = encodeURIComponent(s.slug);
      paths.push(`/api/pages/blog/all?section=${slug}&limit=${FEED_WARM_PAGE_SIZE}&cursor=start`);
      paths.push(`/api/catalog/filters?scope=blog&only_used=1&section=${slug}`);
      paths.push(`/api/catalog/filters/available?scope=blog&section=${slug}`);
    }
    // Типичная deep-посадка (баг cold-start): прогрев L2, не полный перебор комбинаций
    const deep = new URLSearchParams({
      section: 'auto',
      Тип: 'Минивен',
      Сделка: 'Купить',
      Состояние: 'Новые',
      Наличие: 'В наличии',
      Местоположение: 'Россия',
      Бренд: '*',
      limit: String(FEED_WARM_PAGE_SIZE),
      cursor: 'start',
    });
    paths.push(`/api/pages/blog/all?${deep.toString()}`);
    paths.push('/api/catalog/filters?scope=blog&only_used=1&section=auto');
  } catch (error) {
    logger.warn('[Server] warm sections:', error.message);
    return 0;
  }
  const n = await warmHttpPool(paths, 8);
  console.log(`[Server] Фоновый прогрев каталога: ${n} URL`);
  return n;
}

server.listen(PORT, '0.0.0.0', async () => {
  // До прогрева ленты: иначе under5m ждёт 8s+ и при зависании recover не стартует
  try {
    await initDbPool();
    const under5mResume = require('./services/under5mDeleteJobService').resumeIfInterrupted();
    if (under5mResume.resumed) {
      console.log('[Server] ✅ under5m delete: продолжение прерванной сессии (pre-warm)');
    }
  } catch (error) {
    console.warn('[Server] ❌ under5m delete pre-warm resume:', error.message);
  }

  try {
    await warmFeedCritical();
  } catch (error) {
    logger.warn('[Server] critical feed warm:', error.message);
  }
  try {
    await startServer();
  } catch (error) {
    process.exit(1);
  }
  warmFeedSectionsBackground().catch((error) => logger.warn('[Server] section warm:', error.message));
});

// Обработка ошибок
process.on('unhandledRejection', (err, promise) => {
  logger.error('Unhandled Rejection:', {
    error: err.message,
    stack: err.stack,
    promise: promise
  });
  // Не завершаем процесс, так как это может быть временная ошибка подключения к БД
  // В production лучше логировать и продолжать работу
  if (process.env.NODE_ENV !== 'production') {
    console.error('Unhandled Rejection Details:', err);
  }
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception:', {
    error: err.message,
    stack: err.stack
  });
  // Для критических ошибок лучше завершить процесс после логирования
  // Но даем время на логирование
  setTimeout(() => {
    process.exit(1);
  }, 1000);
});

// Запускаем мониторинг памяти в production
if (process.env.NODE_ENV === 'production') {
  memoryMonitor.start(300000); // Каждые 5 минут
  // logger.info('[Server] Мониторинг памяти запущен в production режиме'); // Убрано избыточное логирование
}

// Обработчики для корректного завершения
process.on('SIGINT', async () => {
  console.log('[Server] Получен SIGINT, завершаем работу...');
  try {
    // ✨ Останавливаем AI Queue Worker
    if (process.env.USE_AI_QUEUE !== 'false') {
      const ragService = require('./services/ragService');
      ragService.stopQueueWorker();
      console.log('[Server] ✅ AI Queue Worker остановлен');
    }
    
    // Останавливаем боты
    const botManager = require('./services/botManager');
    if (botManager.isInitialized) {
      console.log('[Server] Останавливаем боты...');
      await botManager.stop();
    }
    memoryMonitor.stop();
    await initDbPool().then(pool => pool.end());
  } catch (error) {
    console.error('[Server] Ошибка при завершении:', error);
  }
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('[Server] Получен SIGTERM, завершаем работу...');
  try {
    // ✨ Останавливаем AI Queue Worker
    if (process.env.USE_AI_QUEUE !== 'false') {
      const ragService = require('./services/ragService');
      ragService.stopQueueWorker();
      console.log('[Server] ✅ AI Queue Worker остановлен');
    }
    
    // Останавливаем боты
    const botManager = require('./services/botManager');
    if (botManager.isInitialized) {
      console.log('[Server] Останавливаем боты...');
      await botManager.stop();
    }
    memoryMonitor.stop();
    await initDbPool().then(pool => pool.end());
  } catch (error) {
    console.error('[Server] Ошибка при завершении:', error);
  }
  process.exit(0);
});

module.exports = app;
