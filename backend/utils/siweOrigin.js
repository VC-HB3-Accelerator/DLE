const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function originError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = status < 500;
  return error;
}

function parseHttpOrigin(value) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    throw originError(400, 'Invalid SIWE origin');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw originError(400, 'Invalid SIWE origin');
  }
  return {
    origin: url.origin,
    domain: url.host,
    hostname: url.hostname,
  };
}

function resolveTrustedSiweOrigin(req, env = process.env) {
  if (env.NODE_ENV === 'production') {
    if (!env.BASE_URL) {
      throw originError(503, 'SIWE origin is not configured');
    }
    let trusted;
    try {
      trusted = parseHttpOrigin(env.BASE_URL);
    } catch {
      throw originError(503, 'SIWE origin configuration is invalid');
    }
    if (trusted.origin !== String(env.BASE_URL).replace(/\/+$/, '')) {
      throw originError(503, 'SIWE origin configuration must not contain a path');
    }
    return trusted;
  }

  const requestOrigin = req.get('origin')
    || `${req.protocol || 'http'}://${req.get('host') || 'localhost:9000'}`;
  const trusted = parseHttpOrigin(requestOrigin);
  if (!LOCAL_HOSTS.has(trusted.hostname)) {
    throw originError(400, 'Development SIWE is allowed only on localhost');
  }
  return trusted;
}

function assertTrustedSiweRequest(req, trusted) {
  const requestHost = String(req.get('host') || '').toLowerCase();
  if (!requestHost || requestHost !== trusted.domain.toLowerCase()) {
    throw originError(400, 'SIWE host does not match configured origin');
  }
  const requestOrigin = req.get('origin');
  if (requestOrigin && parseHttpOrigin(requestOrigin).origin !== trusted.origin) {
    throw originError(400, 'SIWE request origin does not match configured origin');
  }
}

module.exports = {
  parseHttpOrigin,
  resolveTrustedSiweOrigin,
  assertTrustedSiweRequest,
};
