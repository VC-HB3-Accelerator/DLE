/**
 * Ключ публикации: пускает бота без cookie-сессии только на новости, картинки и создание раздела.
 * Сессию в хранилище не пишет.
 */

const sitePublishTokenService = require('../services/sitePublishTokenService');
const { getLinkedWallet } = require('../services/wallet-service');

function requestPath(req) {
  const raw = String(req.originalUrl || req.url || '');
  return raw.split('?')[0];
}

function isAllowedPublishRequest(req) {
  const method = String(req.method || '').toUpperCase();
  const path = requestPath(req);

  if (method === 'POST' && path === '/api/pages') return true;
  if ((method === 'PATCH' || method === 'GET') && /^\/api\/pages\/\d+$/.test(path)) return true;

  if (method === 'POST' && path === '/api/uploads/media') return true;
  if (method === 'POST' && path === '/api/uploads/media/init') return true;
  if (method === 'PUT' && /^\/api\/uploads\/media\/[^/]+\/parts\/\d+$/.test(path)) return true;
  if (method === 'GET' && /^\/api\/uploads\/media\/[^/]+\/status$/.test(path)) return true;
  if (method === 'POST' && /^\/api\/uploads\/media\/[^/]+\/complete$/.test(path)) return true;
  if (method === 'POST' && /^\/api\/uploads\/media\/[^/]+\/abort$/.test(path)) return true;

  if (method === 'GET' && path === '/api/catalog/filters') return true;
  if (method === 'GET' && path === '/api/catalog/filters/available') return true;
  if (method === 'GET' && path === '/api/catalog/sections') return true;
  if (method === 'GET' && path === '/api/catalog/admin/taxonomy') return true;
  if (method === 'POST' && path === '/api/catalog/admin/sections') return true;
  return false;
}

const SESSION_COOKIE_PREFIX = 'sessionId=';

function dropSessionCookie(res) {
  const setHeader = res.setHeader.bind(res);
  res.setHeader = (name, value) => {
    if (String(name).toLowerCase() !== 'set-cookie') return setHeader(name, value);
    const list = (Array.isArray(value) ? value : [value])
      .filter((c) => !String(c).startsWith(SESSION_COOKIE_PREFIX));
    if (!list.length) {
      res.removeHeader('Set-Cookie');
      return res;
    }
    return setHeader(name, list);
  };
}

async function applyPublishSession(req, userId) {
  if (!req.session) req.session = {};
  req.session.authenticated = true;
  req.session.userId = userId;
  req.session.authType = 'site_publish_token';
  try {
    const wallet = await getLinkedWallet(userId);
    if (wallet) req.session.address = wallet;
  } catch (_) { /* картинка всё равно пишется с owner_user_id */ }
  req.sitePublishAuth = { userId };
  if (typeof req.session.save === 'function') {
    req.session.save = (cb) => {
      if (typeof cb === 'function') cb();
    };
  }
  req.session.touch = () => {};
}

async function attachSitePublishToken(req, res, next) {
  try {
    const raw = sitePublishTokenService.extractRawToken(req);
    if (!raw || !raw.startsWith(sitePublishTokenService.TOKEN_PREFIX)) {
      return next();
    }
    if (req.session?.authenticated && req.session?.userId && req.session?.authType !== 'site_publish_token') {
      return next();
    }
    const verified = await sitePublishTokenService.verify(raw);
    if (!verified) {
      return res.status(401).json({ error: 'Ключ публикации недействителен или отозван' });
    }
    if (!isAllowedPublishRequest(req)) {
      return res.status(403).json({ error: 'Этот ключ умеет только публиковать новости, грузить картинки и создавать раздел' });
    }
    await applyPublishSession(req, verified.userId);
    dropSessionCookie(res);
    return next();
  } catch (error) {
    return res.status(500).json({ error: 'Не удалось проверить ключ публикации' });
  }
}

module.exports = {
  attachSitePublishToken,
  isAllowedPublishRequest,
};
