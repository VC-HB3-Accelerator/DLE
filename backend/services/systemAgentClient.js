const http = require('http');
const { URL } = require('url');

const BASE_URL = String(process.env.SYSTEM_AGENT_URL || '').replace(/\/$/, '');
const TOKEN = String(process.env.SYSTEM_AGENT_TOKEN || '');

function configured() {
  return Boolean(BASE_URL && TOKEN);
}

function request(method, pathname, body = null) {
  return new Promise((resolve, reject) => {
    if (!configured()) {
      reject(Object.assign(new Error('Системная служба не настроена'), { status: 503 }));
      return;
    }
    const url = new URL(`${BASE_URL}${pathname}`);
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = http.request(url, {
      method,
      timeout: 30000,
      headers: {
        Accept: 'application/json',
        'X-System-Agent-Token': TOKEN,
        ...(payload ? {
          'Content-Type': 'application/json',
          'Content-Length': payload.length,
        } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        let data = {};
        try {
          data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          data = {};
        }
        if (res.statusCode >= 400 || data.success === false) {
          reject(Object.assign(
            new Error(data.error || `Системная служба вернула HTTP ${res.statusCode}`),
            { status: res.statusCode }
          ));
          return;
        }
        resolve(data);
      });
    });
    req.on('timeout', () => req.destroy(new Error('Системная служба не ответила вовремя')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function ready() {
  const result = await request('GET', '/ready');
  return result.ready === true;
}

async function startUpdate(payload) {
  const result = await request('POST', '/updates/apply', payload);
  return result.data;
}

async function getUpdateJob(jobId) {
  const result = await request('GET', `/updates/jobs/${encodeURIComponent(jobId)}`);
  return result.data;
}

async function getGiteaStatus() {
  const result = await request('GET', '/gitea');
  return result.data;
}

async function setGiteaEnabled(enabled) {
  const result = await request('POST', '/gitea', { enabled: enabled === true });
  return result.data;
}

async function dispatchVds({ method, path, query, body, settings }) {
  const result = await request('POST', '/vds/dispatch', {
    method,
    path,
    query: query || {},
    body: body || {},
    settings: settings || null,
  });
  return result.data;
}

async function getGovernanceAction(actionId) {
  const result = await request(
    'GET',
    `/governance/actions/${encodeURIComponent(actionId)}`
  );
  return result.data;
}

module.exports = {
  configured,
  request,
  ready,
  startUpdate,
  getUpdateJob,
  getGiteaStatus,
  setGiteaEnabled,
  dispatchVds,
  getGovernanceAction,
};
