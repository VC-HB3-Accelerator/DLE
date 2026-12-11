/**
 * Адрес RPC для логов без секретов.
 * У некоторых провайдеров ключ API лежит в пути (https://host/v1/<ключ>),
 * поэтому в лог идут только протокол и хост, путь заменяется на /***.
 */

function rpcUrlForLog(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '(пусто)';
  try {
    const u = new URL(s);
    const hasPath = u.pathname && u.pathname !== '/';
    return `${u.protocol}//${u.host}${hasPath ? '/***' : ''}`;
  } catch {
    return '(неверный URL)';
  }
}

module.exports = { rpcUrlForLog };
