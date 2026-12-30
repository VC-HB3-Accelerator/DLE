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

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const session = require('express-session');
const sessionConfig = require('./config/session');
const logger = require('./utils/logger');
const rateLimit = require('express-rate-limit');
// const csurf = require('csurf'); // Закомментировано, так как не используется
const errorHandler = require('./middleware/errorHandler');
// const { version } = require('./package.json'); // Закомментировано, так как не используется
const db = require('./db'); // Добавляем импорт db
const aiAssistant = require('./services/ai-assistant'); // Добавляем импорт aiAssistant
const encryptedDb = require('./services/encryptedDatabaseService'); // Добавляем импорт encryptedDb

// Инициализация AI Assistant из БД
aiAssistant.initPromise.catch(error => {
  logger.error('[app.js] AI Assistant не инициализирован:', error.message);
});

// Загрузка домена из БД при старте backend
async function loadDomainFromDB() {
  try {
    const settings = await encryptedDb.getData('vds_settings', {}, 1);
    if (settings.length > 0 && settings[0].domain) {
      const domain = settings[0].domain;
      process.env.BASE_URL = `https://${domain}`;
      logger.info(`[app.js] Домен загружен из БД: ${process.env.BASE_URL}`);
    } else {
      logger.info('[app.js] Домен не найден в БД, используется значение по умолчанию');
    }
  } catch (error) {
    logger.error('[app.js] Ошибка загрузки домена из БД:', error);
  }
}

// Загружаем домен при старте
loadDomainFromDB();

const deploymentWebSocketService = require('./services/deploymentWebSocketService'); // WebSocket для деплоя
const fs = require('fs');
const path = require('path');
const messagesRoutes = require('./routes/messages');
const emailTrackingRoutes = require('./routes/emailTracking');
const ragRoutes = require('./routes/rag'); // Новый роут для RAG-ассистента
const monitoringRoutes = require('./routes/monitoring');
const pagesRoutes = require('./routes/pages'); // Добавляем импорт роутера страниц
const blogEngagementRoutes = require('./routes/blogEngagement');
const uploadsRoutes = require('./routes/uploads');
const ensRoutes = require('./routes/ens');
const sshRoutes = require('./routes/ssh'); // SSH роуты
const encryptionRoutes = require('./routes/encryption'); // Encryption роуты
const legalPacksRoutes = require('./routes/legalPacks');
// Factory routes removed - no longer needed

// Проверка и создание директорий для хранения данных контрактов
const ensureDirectoriesExist = () => {
  const directories = [
    path.join(__dirname, 'contracts-data'),
    path.join(__dirname, 'contracts-data/dles'),
    path.join(__dirname, 'temp'),
    path.join(__dirname, 'uploads'),
    path.join(__dirname, 'uploads/logos'),
    path.join(__dirname, 'uploads/content'),
    path.join(__dirname, 'uploads/broadcast'),
    path.join(__dirname, 'uploads/contact-files')
  ];
  
  for (const dir of directories) {
    if (!fs.existsSync(dir)) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (error) {
        logger.error(`Ошибка при создании директории ${dir}: ${error.message}`);
      }
    } else {
    }
    
    // Проверка прав на запись
    try {
      const testFile = path.join(dir, '.write-test');
      fs.writeFileSync(testFile, 'test');
      fs.unlinkSync(testFile);
    } catch (error) {
      logger.error(`Директория ${dir} недоступна для записи: ${error.message}`);
    }
  }
};

// Вызываем функцию проверки директорий при запуске сервера
ensureDirectoriesExist();

// Регистрируем коллбек для пересоздания session middleware при смене пула
db.setPoolChangeCallback(sessionConfig.reloadSessionMiddleware);

// Импорт маршрутов
const authRoutes = require('./routes/auth');
const usersRoutes = require('./routes/users');
const contactSiteParserRoutes = require('./routes/contactSiteParser');
const conferenceRoutes = require('./routes/conference');
const identitiesRoutes = require('./routes/identities');
const chatRoutes = require('./routes/chat');
const adminRoutes = require('./routes/admin');
const tokensRouter = require('./routes/tokens');
const isicRoutes = require('./routes/isic'); // Добавленный импорт
const kppRoutes = require('./routes/kpp'); // Добавленный импорт КПП кодов
const geocodingRoutes = require('./routes/geocoding'); // Добавленный импорт

const dleV2Routes = require('./routes/dleV2'); // Добавляем импорт DLE v2 маршрутов
const settingsRoutes = require('./routes/settings'); // Добавляем импорт маршрутов настроек
const tablesRoutes = require('./routes/tables'); // Добавляем импорт таблиц
const countriesRoutes = require('./routes/countries'); // Добавляем импорт маршрутов стран
const russianClassifiersRoutes = require('./routes/russian-classifiers'); // Добавляем импорт российских классификаторов
const ollamaRoutes = require('./routes/ollama'); // Добавляем импорт Ollama маршрутов
const aiQueueRoutes = require('./routes/ai-queue'); // Добавляем импорт AI Queue маршрутов
const tagsRoutes = require('./routes/tags'); // Добавляем импорт маршрутов тегов
const blockchainRoutes = require('./routes/blockchain'); // Добавляем импорт blockchain маршрутов
const dleCoreRoutes = require('./routes/dleCore'); // Основные функции DLE
const dleProposalsRoutes = require('./routes/dleProposals'); // Функции предложений
const dleModulesRoutes = require('./routes/dleModules'); // Функции модулей
const dleMultichainRoutes = require('./routes/dleMultichain'); // Мультичейн функции
const moduleDeploymentRoutes = require('./routes/moduleDeployment'); // Деплой модулей
const dleTokensRoutes = require('./routes/dleTokens'); // Функции токенов
const dleAnalyticsRoutes = require('./routes/dleAnalytics'); // Аналитика и история
const compileRoutes = require('./routes/compile'); // Компиляция контрактов
const { router: dleHistoryRoutes } = require('./routes/dleHistory'); // Расширенная история
const systemRoutes = require('./routes/system'); // Добавляем импорт маршрутов системного мониторинга
const consentRoutes = require('./routes/consent'); // Добавляем импорт маршрутов согласий
const systemMessagesRoutes = require('./routes/systemMessages');
const vitalsRoutes = require('./routes/vitals');
const trafficAnalyticsRoutes = require('./routes/trafficAnalytics');
const vdsRoutes = require('./routes/vds'); // Добавляем импорт маршрутов VDS управления
const updatesRoutes = require('./routes/updates'); // Приём обновлений с hub HB3

const app = express();

// Публичные SEO endpoints не должны зависеть от сессий/БД сессий (только GET/HEAD).
// Иначе при таймаутах session store Google/гости получают 499 и фронт падает в error-state.
function isPublicSeoEndpoint(url = '', method = 'GET') {
  const httpMethod = (method || 'GET').toUpperCase();
  if (httpMethod !== 'GET' && httpMethod !== 'HEAD') {
    return false;
  }

  const path = (url || '').split('?')[0];

  return (
    path.startsWith('/v/') ||
    path.startsWith('/api/v/') ||
    path.startsWith('/api/pages/blog/') ||
    path === '/api/pages/blog/all' ||
    path === '/api/blog/feed-filters' ||
    path.startsWith('/api/pages/published/') ||
    path === '/api/settings/footer-dle' ||
    path === '/api/settings/region-urls' ||
    path === '/api/settings/sidebar-notice' ||
    path === '/api/pages/public/robots.txt'
  );
}

// Указываем хост явно
app.set('host', '0.0.0.0');
app.set('port', process.env.PORT || 8000);
// Настраиваем trust proxy: в продакшне доверяем nginx (1 прокси), в dev - не доверяем
const isProduction = process.env.NODE_ENV === 'production';
app.set('trust proxy', isProduction ? 1 : false);

// Настройка CORS
const corsOrigins = process.env.NODE_ENV === 'production' 
  ? [
      'http://localhost:9000',    // Локальный Docker nginx
      'https://localhost:9443',    // Локальный Docker nginx HTTPS
      // Добавьте ваш продакшн домен здесь для VDS
      // 'https://yourdomain.com',
    ]
  : [
      'http://localhost:5173',     // Vite dev server
      'http://127.0.0.1:5173',
    ];

app.use(
  cors({
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie', 'X-Site-Publish-Token'],
  })
);

// Настройка сессии (используем геттер, чтобы всегда был актуальный middleware)
app.use((req, res, next) => {
  const requestUrl = req.originalUrl || req.url || '';
  if (isPublicSeoEndpoint(requestUrl, req.method)) {
    req.session = req.session || {};
    return next();
  }

  try {
    sessionConfig.sessionMiddleware(req, res, (err) => {
      // Обрабатываем ошибки сессий (например, таймауты подключения к БД)
      if (err) {
        // Если это ошибка таймаута БД для сессии - не блокируем запрос
        if (err.message && err.message.includes('timeout exceeded when trying to connect')) {
          logger.warn('[app.js] Timeout БД для сессии, продолжаем без сессии:', req.sessionID);
          // Создаем пустую сессию и продолжаем запрос
          // НО сохраняем sessionID, чтобы запрос мог продолжиться
          if (!req.session) {
            req.session = {};
          }
          // Сохраняем sessionID для дальнейшего использования
          if (req.sessionID) {
            req.session.id = req.sessionID;
          }
          // НЕ передаем ошибку дальше - это не критичная ошибка
          // Но запрос может продолжиться - роуты сами проверят аутентификацию
          return next();
        }
        
        logger.error('[app.js] Ошибка session middleware:', err);
        // Для других ошибок тоже продолжаем выполнение без сессии
        if (!res.headersSent && !res.destroyed) {
          req.session = req.session || {}; // Создаем пустую сессию, если ее нет
        }
        // Только для критичных ошибок передаем дальше
        if (err.name !== 'Error' || !err.message || !err.message.includes('timeout')) {
          return next(err);
        }
      }
      // Если ошибки нет - продолжаем нормально
      next();
    });
  } catch (error) {
    logger.error('[app.js] Критическая ошибка session middleware:', error);
    // Продолжаем выполнение без сессии
    req.session = {};
    next();
  }
});

// Добавим middleware для проверки сессии
app.use(async (req, res, next) => {
  const requestUrl = req.originalUrl || req.url || '';
  if (isPublicSeoEndpoint(requestUrl, req.method)) {
    return next();
  }

  // console.log('Request cookies:', req.headers.cookie);
  // console.log('Session ID:', req.sessionID);

  // Проверяем сессию в базе данных (только если нет ошибок подключения)
  if (req.sessionID) {
    try {
    const result = await db.getQuery()('SELECT sess FROM session WHERE sid = $1', [req.sessionID]);
    // console.log('Session from DB:', result.rows[0]?.sess);
    } catch (error) {
      // Логируем ошибку, но не блокируем запрос
      if (error.message && error.message.includes('timeout exceeded')) {
        logger.warn('[app.js] Timeout при проверке сессии в БД:', req.sessionID);
      } else {
        logger.error('[app.js] Ошибка при проверке сессии в БД:', error);
      }
    }
  }
  
  next();
});

app.use(require('./middleware/sitePublishToken').attachSitePublishToken);

// Логирование запросов (только для отладки)
if (process.env.NODE_ENV === 'development') {
  app.use((req, res, next) => {
    // console.log('[APP] Глобальный лог:', req.method, req.originalUrl); // Убрано
    // logger.info(`${req.method} ${req.url}`); // Убрано
    next();
  });
}

// Middleware для подстановки req.user из сессии
app.use((req, res, next) => {
  if (req.session && req.session.userId) {
    req.user = {
      id: req.session.userId,
      userAccessLevel: req.session.userAccessLevel || { level: 'user', tokenCount: 0, hasAccess: false },
      address: req.session.address,
    };
  }
  next();
});

// Парсеры тела: 256 МБ только для импорта (контакты до 100k строк, товары) и только вошедшим
const BIG_BODY_PATH_PREFIXES = ['/api/users/import', '/api/store/products/import'];
const jsonDefault = express.json({ limit: '10mb' });
const jsonBig = express.json({ limit: '256mb' });
const urlencodedDefault = express.urlencoded({ extended: true, limit: '10mb' });
const urlencodedBig = express.urlencoded({ extended: true, limit: '256mb' });
const isBigBodyRequest = (req) =>
  Boolean(req.session?.authenticated) && BIG_BODY_PATH_PREFIXES.some((p) => req.path.startsWith(p));
app.use((req, res, next) => (isBigBodyRequest(req) ? jsonBig : jsonDefault)(req, res, next));
app.use((req, res, next) => (isBigBodyRequest(req) ? urlencodedBig : urlencodedDefault)(req, res, next));

// Rate limiting. req.ip — адрес клиента из X-Forwarded-For nginx (trust proxy 1).
// Пре-рендер и внутренние сервисы ходят напрямую (localhost / сеть Docker) — их не ограничиваем.
const isInternalIp = (ip = '') => {
  const v4 = String(ip).replace(/^::ffff:/, '');
  return v4 === '::1' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(v4);
};
const rateLimitKey = (req) => (req.session?.authenticated && req.session?.userId
  ? `user:${req.session.userId}`
  : `ip:${req.ip}`);

// Не считаем чтение и безвредные POST каждой страницы (метрики скорости, чтение данных DLE)
const API_LIMIT_FREE_POSTS = new Set(['/vitals', '/traffic/view', '/blockchain/read-dle-info']);
// Просмотры карточек ленты — свой лимит в routes/blogEngagement.js
const API_LIMIT_FREE_POST_RE = /^\/blog\/pages\/\d+\/view$/;
const apiWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: (req) => (req.session?.authenticated ? 3000 : 300),
  keyGenerator: rateLimitKey,
  skip: (req) => req.method === 'GET'
    || req.method === 'HEAD'
    || req.method === 'OPTIONS'
    || API_LIMIT_FREE_POSTS.has(req.path)
    || API_LIMIT_FREE_POST_RE.test(req.path)
    || isInternalIp(req.ip),
  message: {
    error: 'Слишком много запросов, попробуйте позже',
    retryAfter: '15 минут'
  },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', apiWriteLimiter);

// Строгий rate limiting для изменения настроек; чтение не считаем — каждая страница делает 9–12 GET /api/settings
const strictLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  keyGenerator: rateLimitKey,
  skip: (req) => req.method === 'GET'
    || req.method === 'HEAD'
    || req.method === 'OPTIONS'
    || isInternalIp(req.ip),
  message: {
    error: 'Превышен лимит попыток, попробуйте позже',
    retryAfter: '15 минут'
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiting для RPC настроек
const rpcSettingsLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  limit: 120,
  keyGenerator: rateLimitKey,
  skip: (req) => isInternalIp(req.ip),
  message: {
    error: 'Слишком много запросов к RPC настройкам, попробуйте позже',
    retryAfter: '1 минута'
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Статическая раздача загруженных файлов (для dev и prod)
// Каталог CMS media не отдаём напрямую — только через GET-хендлер (Range / auth-мета).
app.use('/uploads/content/media', (req, res) => {
  res.status(404).end();
});
// Личные файлы контактов доступны только через ACL-route /api/users/:id/files/:fileId.
app.use(['/uploads/contact-viewer-files', '/uploads/contact-files', '/uploads/broadcast'], (req, res) => {
  res.status(404).end();
});
// Файлы агента (образцы задач, пакеты, сценарии) — только через /api/media-agent с проверкой владельца.
app.use(['/uploads/media-agent', '/uploads/agent-skills'], (req, res) => {
  res.status(404).end();
});
// Записи входящих звонков — только редакторам через /api/inbound-calls/:id/recording.
app.use('/uploads/inbound-calls', (req, res) => {
  res.status(404).end();
});
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
// НЕ используем /api/uploads для статики, так как там роутер для медиа-файлов из БД
// app.use('/api/uploads', express.static(path.join(__dirname, 'uploads')));

// Настройка безопасности
app.use(
  helmet({
    contentSecurityPolicy: isProduction ? {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: ["'self'", "ws:", "wss:"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'", "blob:", "data:"],
        frameSrc: ["'none'"],
      },
    } : false, // Отключаем CSP для разработки
  })
);

// Маршруты API
app.use('/api/tables', tablesRoutes); // ДОЛЖНО БЫТЬ ВЫШЕ!
// app.use('/api', identitiesRoutes);
app.use('/api/auth', authRoutes); // Rate limiting временно отключен для тестирования
app.use('/api/users', usersRoutes);
app.use('/api/contact-site-parser', contactSiteParserRoutes);
app.use('/api/conference', conferenceRoutes);
app.use('/api/crm-calendar', require('./routes/crmCalendar'));
app.use('/api/chat', chatRoutes);
app.use('/api/ai-calls', require('./routes/aiCalls'));
app.use('/api/inbound-calls', require('./routes/inboundCalls'));
app.use('/api/store', require('./routes/store'));
app.use('/api/catalog', require('./routes/catalog'));
app.use('/api/admin', adminRoutes);
app.use('/api/tokens', tokensRouter);
app.use('/api/isic', isicRoutes); // Добавленное использование роута
app.use('/api/kpp', kppRoutes); // Добавленное использование роута КПП кодов
app.use('/api/geocoding', geocodingRoutes); // Добавленное использование роута

app.use('/api/dle-v2', dleV2Routes); // Добавляем маршрут DLE v2
// Применяем разные rate limiters к разным частям настроек
app.use('/api/settings/integrations', strictLimiter, require('./routes/apiIntegrations'));
app.use('/api/settings/scan-keys', strictLimiter, require('./routes/scanKeys'));
app.use('/api/settings/publish-token', strictLimiter, require('./routes/sitePublishToken'));
app.use('/api/settings/rpc', rpcSettingsLimiter, settingsRoutes); // Мягкий rate limiting для RPC
app.use('/api/settings', strictLimiter, settingsRoutes); // Строгий rate limiting для остальных настроек
app.use('/api/countries', countriesRoutes); // Добавляем маршрут стран
app.use('/api/russian-classifiers', russianClassifiersRoutes); // Добавляем маршрут российских классификаторов
app.use('/api/ollama', strictLimiter, ollamaRoutes); // Строгий rate limiting для Ollama
app.use('/api/ai-queue', aiQueueRoutes); // Добавляем маршрут AI Queue
app.use('/api/tags', tagsRoutes); // Добавляем маршрут тегов
app.use('/api/blockchain', blockchainRoutes); // Добавляем маршрут blockchain
app.use('/api/dle-core', dleCoreRoutes); // Основные функции DLE
app.use('/api/dle-core', dleMultichainRoutes); // Мультичейн функции (используем тот же префикс)
app.use('/api/dle-multichain', dleMultichainRoutes); // FE Analytics: /dle-multichain/get-supported-chains
app.use('/api/dle-proposals', dleProposalsRoutes); // Функции предложений
app.use('/api/dle-modules', dleModulesRoutes); // Функции модулей
app.use('/api/module-deployment', moduleDeploymentRoutes); // Деплой модулей
app.use('/api/dle-tokens', dleTokensRoutes); // Функции токенов
app.use('/api/dle-analytics', dleAnalyticsRoutes); // Аналитика и история
app.use('/api/dle-multichain-execution', require('./routes/dleMultichainExecution')); // Мультиконтрактное исполнение
app.use('/api/dle-history', dleHistoryRoutes); // Расширенная история
app.use('/api/messages', messagesRoutes);
app.use('/api/email', emailTrackingRoutes);
app.use('/api/identities', identitiesRoutes);
app.use('/api/rag', ragRoutes); // Подключаем роут
app.use('/api/monitoring', monitoringRoutes);
app.use('/api/pages', pagesRoutes); // Обработка favicon.ico - возвращаем 204 No Content чтобы избежать 404 в логах
app.use('/api/legal-packs', legalPacksRoutes);
app.use('/api/blog', blogEngagementRoutes);
app.get('/favicon.ico', (req, res) => {
  res.status(204).end();
});

// Подключаем роутер страниц
app.use('/api/uploads', uploadsRoutes); // Загрузка файлов (логотипы) - ДОЛЖНО БЫТЬ ПЕРЕД статической раздачей
const mediaAgentRoutes = require('./routes/mediaAgent');
app.use('/api/media-agent', mediaAgentRoutes);
app.get('/api/v/:publicId', (req, res) => {
  const contentMediaStore = require('./services/contentMediaStore');
  return contentMediaStore.sendPublicFile(req, res);
});
app.head('/api/v/:publicId', (req, res) => {
  const contentMediaStore = require('./services/contentMediaStore');
  return contentMediaStore.sendPublicFile(req, res);
});
app.get('/v/:publicId', (req, res) => {
  const contentMediaStore = require('./services/contentMediaStore');
  return contentMediaStore.sendPublicFile(req, res);
});
app.head('/v/:publicId', (req, res) => {
  const contentMediaStore = require('./services/contentMediaStore');
  return contentMediaStore.sendPublicFile(req, res);
});
app.use('/api/consent', consentRoutes); // Добавляем маршрут согласий
app.use('/api/system-messages', systemMessagesRoutes);
app.use('/api/vitals', vitalsRoutes);
app.use('/api/traffic', trafficAnalyticsRoutes);
app.use('/api/system', systemRoutes); // Добавляем маршрут системного мониторинга
app.use('/api/vds', vdsRoutes); // Добавляем маршрут VDS управления
app.use('/api/updates', updatesRoutes); // Приём обновлений с hub
app.use('/api/ens', ensRoutes); // ENS utilities
app.use('/api', sshRoutes); // SSH роуты
app.use('/api', encryptionRoutes); // Encryption роуты
// API ключи удалены
// app.use('/api/factory', factoryRoutes); // Factory routes removed - no longer needed
app.use('/api/compile-contracts', compileRoutes); // Компиляция контрактов

const nonceStore = new Map(); // или любая другая реализация хранилища nonce

// Значение для маскирования чувствительных данных
const redactedValue = '***********';

// Логируем переменные окружения для отладки
// console.log('NODE_ENV:', process.env.NODE_ENV);
// console.log('PORT:', process.env.PORT);
// console.log('POSTGRES_HOST:', process.env.POSTGRES_HOST);
// console.log('POSTGRES_PORT:', process.env.POSTGRES_PORT);
// console.log('POSTGRES_DB:', process.env.POSTGRES_DB);
// console.log('POSTGRES_USER:', redactedValue);
// console.log('POSTGRES_PASSWORD:', redactedValue);
// console.log('TELEGRAM_BOT_TOKEN:', redactedValue);
// console.log('TELEGRAM_BOT_USERNAME:', process.env.TELEGRAM_BOT_USERNAME);
// console.log('OPENAI_API_KEY:', redactedValue);
// console.log('SESSION_SECRET:', process.env.SESSION_SECRET); // Убираем вывод секретного ключа
// console.log('EMAIL_USER:', process.env.EMAIL_USER);
// console.log('EMAIL_PASSWORD:', redactedValue);

// console.log('typeof errorHandler:', typeof errorHandler, errorHandler.name);

// Готовность к приёму запросов: обязательная БД должна отвечать.
// В отличие от /api/health этот маршрут возвращает 503 при отказе БД
// и используется проверкой состояния контейнера.
app.get('/api/ready', async (req, res) => {
  let timeoutHandle;
  try {
    await Promise.race([
      db.query('SELECT 1'),
      new Promise((_, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error('Database readiness timeout')),
          5000
        );
      }),
    ]);
    clearTimeout(timeoutHandle);
    return res.status(200).json({ status: 'ready' });
  } catch (error) {
    clearTimeout(timeoutHandle);
    logger.warn('[app.js] Readiness check failed:', error.message);
    return res.status(503).json({ status: 'not_ready' });
  }
});

// Добавляем обработчик ошибок последним
app.use(errorHandler);

// Публичная проверка жизни процесса не раскрывает внутренние сервисы и ошибки.
// Подробная диагностика доступна редактору через /api/monitoring.
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Очистка старых сессий (с обработкой таймаутов)
setInterval(
  async () => {
    try {
      // Добавляем таймаут для запроса очистки
      const cleanupPromise = db.getQuery()('DELETE FROM session WHERE expire < NOW()');
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Session cleanup timeout')), 30000)
      );
      await Promise.race([cleanupPromise, timeoutPromise]);
    } catch (error) {
      // Не логируем ошибки очистки - это не критично, и они могут засорять логи
      // Таймауты при очистке сессий - нормальная ситуация при перегрузке БД
      if (!error.message || !error.message.includes('timeout')) {
        logger.warn('[app.js] Session cleanup error (non-timeout):', error.message);
      }
    }
  },
  15 * 60 * 1000
); // Каждые 15 минут

// Инициализация сервиса настроек БД для динамического обновления подключений
const initializeDbSettingsService = async () => {
  try {
    const dbSettingsService = require('./services/dbSettingsService');
    await dbSettingsService.initialize();
    // logger.info('[App] Сервис настроек БД инициализирован'); // Убрано избыточное логирование
  } catch (error) {
    logger.error('[App] Ошибка инициализации сервиса настроек БД:', error);
  }
};

// Инициализируем сервис настроек БД при запуске
if (process.env.NODE_ENV !== 'migration') {
  initializeDbSettingsService();
  
  // Загружаем RPC URL из базы данных
  const { loadRpcFromDatabase } = require('./utils/loadRpcFromDatabase');
  loadRpcFromDatabase().catch(error => {
    logger.error('[App] Ошибка загрузки RPC URL из базы данных:', error);
  });

}

module.exports = { app, nonceStore };
