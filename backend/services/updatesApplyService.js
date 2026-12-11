/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Единый apply: запрос на hub (HB3) → pack в папку приложения → update.sh → удаление pack.
 * Локал и VDS — один поток.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { URL } = require('url');
const logger = require('../utils/logger');
const updatesService = require('./updatesService');
const systemAgent = require('./systemAgentClient');

function getAppRoot() {
  if (systemAgent.configured()) return '/system-agent';
  const candidates = [
    process.env.DLE_APP_ROOT,
    process.env.HOST_PROJECT_ROOT,
    '/host-project',
    path.resolve(process.cwd(), '..'),
    path.resolve(__dirname, '../..'),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (
      fs.existsSync(path.join(candidate, 'update.sh'))
      && (
        fs.existsSync(path.join(candidate, 'docker-compose.yml'))
        || fs.existsSync(path.join(candidate, 'docker-compose.prod.yml'))
      )
    ) {
      return candidate;
    }
  }
  return null;
}

function getHubBaseFromSettings(settings) {
  return require('./updatesHubSettingsService').resolveHubBase(settings);
}

async function getHubBase() {
  const settings = await require('./updatesHubSettingsService').getSettings();
  return getHubBaseFromSettings(settings);
}

function httpJson(method, urlString, { body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const lib = url.protocol === 'http:' ? http : https;
    const payload = body ? JSON.stringify(body) : null;
    const req = lib.request(
      url,
      {
        method,
        headers: {
          Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...(headers || {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            data = { raw: text };
          }
  if (res.statusCode >= 400) {
            const err = new Error(data?.error || data?.message || `HTTP ${res.statusCode}`);
            err.status = res.statusCode;
            err.data = data;
            reject(err);
            return;
          }
          resolve({ status: res.statusCode, data });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function getJob(jobId) {
  if (systemAgent.configured()) {
    try {
      return await systemAgent.getUpdateJob(jobId);
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  }
  return null;
}

async function isAppRootReady() {
  if (systemAgent.configured()) {
    try {
      return await systemAgent.ready();
    } catch {
      return false;
    }
  }
  return Boolean(getAppRoot());
}

async function authorizeFromHubOrLocal({ dleContract, fromVersion, walletAddress, userId, req }) {
  const hubSettings = await require('./updatesHubSettingsService').getSettings();
  const hub = getHubBaseFromSettings(hubSettings);
  if (!hub) {
    return updatesService.authorizeDownload({
      dleContract,
      userId,
      walletAddress,
      req,
    });
  }

  const token = hubSettings.hub_service_token || '';
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const result = await httpJson('POST', `${hub}/api/updates/authorize`, {
    body: { dleContract, fromVersion },
    headers,
  });
  if (!result.data?.success || !result.data?.data?.downloadUrl) {
    const err = new Error(result.data?.error || 'Hub authorize failed');
    err.status = 502;
    throw err;
  }
  return result.data.data;
}

async function fetchHubLatest() {
  const hub = await getHubBase();
  if (!hub) {
    return updatesService.getLatestRelease();
  }
  try {
    const result = await httpJson('GET', `${hub}/api/updates/latest`);
    const d = result.data?.data;
    if (!d) return null;
    return {
      version: d.version,
      min_from: d.minFrom,
      changelog: d.changelog,
      pack_sha256: d.packSha256,
      pack_size_bytes: d.packSizeBytes,
      published_at: d.publishedAt,
    };
  } catch (error) {
    logger.warn(`[updates/apply] hub latest: ${error.message}`);
    return updatesService.getLatestRelease();
  }
}

/**
 * Скачать pack в APP_ROOT/update-packs и запустить update.sh (detached).
 */
async function startApplyHere({ dleContract, fromVersion, walletAddress, userId, req }) {
  if (!systemAgent.configured()) {
    const err = new Error('Системная служба с проверкой кворума не настроена');
    err.status = 503;
    throw err;
  }
  const auth = await authorizeFromHubOrLocal({
    dleContract,
    fromVersion,
    walletAddress,
    userId,
    req,
  });
  return systemAgent.startUpdate(auth);
}

module.exports = {
  startApplyHere,
  getJob,
  getAppRoot,
  isAppRootReady,
  getHubBase,
  fetchHubLatest,
};
