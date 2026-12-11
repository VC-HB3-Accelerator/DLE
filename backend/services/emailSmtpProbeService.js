/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Проверка почты без отправки письма: синтаксис → MX → SMTP RCPT TO.
 * Для парсера/propose: не предлагать в карточку ящик, который сервер отвергает.
 */

'use strict';

const crypto = require('crypto');
const net = require('net');
const dns = require('dns');
const { promisify } = require('util');

const resolveMx = promisify(dns.resolveMx);
const SMTP_LINE_END = '\r\n';
const DEFAULT_MAIL_FROM = process.env.SMTP_PROBE_FROM || 'noreply@b2-b4.com';
const DEFAULT_HELO = process.env.SMTP_PROBE_HELO || 'b2-b4.com';
const DEFAULT_TIMEOUT_MS = Math.max(3000, Number(process.env.SMTP_PROBE_TIMEOUT_MS) || 12000);

function classifyRcptCode(code) {
  const n = Number(code);
  if (n >= 200 && n < 300) return 'valid';
  if (n === 550 || n === 551 || n === 553 || n === 554) return 'invalid';
  if (n >= 400 && n < 500) return 'tempfail';
  return 'error';
}

function destroySocket(socket) {
  if (!socket) return;
  try {
    socket.removeAllListeners();
    socket.destroy();
  } catch (_) {
    /* ignore */
  }
}

function readSmtpResponse(socket, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('SMTP read timeout'));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
    }

    function onError(err) {
      cleanup();
      reject(err);
    }

    function onData(chunk) {
      buf += chunk;
      const lines = buf.split(/\r?\n/).filter(Boolean);
      if (!lines.length) return;
      const last = lines[lines.length - 1];
      const m = /^(\d{3})[\s-]/.exec(last);
      if (!m) return;
      // многострочный ответ: последняя строка с пробелом после кода
      if (!/^\d{3} /.test(last) && lines.some((l) => /^\d{3}-/.test(l))) {
        if (!/^\d{3} /.test(last)) return;
      }
      if (!/^\d{3} /.test(last)) return;
      cleanup();
      resolve({ code: Number(m[1]), message: last.slice(4).trim() });
    }

    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function sendCommand(socket, command, timeoutMs) {
  if (command) socket.write(`${command}${SMTP_LINE_END}`);
  return readSmtpResponse(socket, timeoutMs);
}

function connectMx(host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port: 25, timeout: timeoutMs });
    socket.setEncoding('utf8');
    const onError = (err) => {
      socket.destroy();
      reject(err);
    };
    const onTimeout = () => {
      socket.destroy();
      reject(new Error('Connection timeout'));
    };
    socket.once('error', onError);
    socket.once('timeout', onTimeout);
    socket.once('connect', () => {
      socket.off('error', onError);
      socket.off('timeout', onTimeout);
      resolve(socket);
    });
  });
}

/** Заведомо несуществующий ящик: если сервер принимает и его — он принимает всё (catch-all). */
function randomMailboxOnDomain(email) {
  const domain = String(email).split('@')[1];
  return `nx-${crypto.randomBytes(6).toString('hex')}@${domain}`;
}

async function verifyOnMx(email, mxHost, options) {
  let socket;
  try {
    socket = await connectMx(mxHost, options.timeoutMs);
    await readSmtpResponse(socket, options.timeoutMs);
    await sendCommand(socket, `EHLO ${options.helo}`, options.timeoutMs);
    await sendCommand(socket, `MAIL FROM:<${options.mailFrom}>`, options.timeoutMs);
    const rcpt = await sendCommand(socket, `RCPT TO:<${email}>`, options.timeoutMs);
    let status = classifyRcptCode(rcpt.code);
    if (status === 'valid') {
      const bogus = randomMailboxOnDomain(email);
      const bogusRcpt = await sendCommand(socket, `RCPT TO:<${bogus}>`, options.timeoutMs).catch(() => null);
      if (bogusRcpt && classifyRcptCode(bogusRcpt.code) === 'valid') status = 'catch_all';
    }
    await sendCommand(socket, 'QUIT', options.timeoutMs).catch(() => {});
    destroySocket(socket);
    return {
      status,
      smtp_code: rcpt.code,
      smtp_message: rcpt.message,
      mx_host: mxHost,
      error: '',
    };
  } catch (error) {
    destroySocket(socket);
    return {
      status: 'error',
      smtp_code: '',
      smtp_message: '',
      mx_host: mxHost,
      error: error.message || String(error),
    };
  }
}

/**
 * @param {string} email
 * @param {{ timeoutMs?: number, mailFrom?: string, helo?: string }} [opts]
 * @returns {Promise<{ status: string, smtp_code?: number|string, smtp_message?: string, mx_host?: string, error?: string, email: string }>}
 */
async function probeEmail(email, opts = {}) {
  const normalized = String(email || '').trim().toLowerCase();
  const options = {
    timeoutMs: opts.timeoutMs || DEFAULT_TIMEOUT_MS,
    mailFrom: opts.mailFrom || DEFAULT_MAIL_FROM,
    helo: opts.helo || DEFAULT_HELO,
  };
  if (!normalized.includes('@') || normalized.length < 5) {
    return {
      email: normalized,
      status: 'invalid',
      smtp_code: '',
      smtp_message: '',
      mx_host: '',
      error: 'bad_format',
    };
  }
  // RCPT TO видит только наличие ящика; отказ рассылки сильнее этой проверки.
  if (!opts.ignoreStopList && await require('./emailStopListService').isListed(normalized)) {
    return {
      email: normalized,
      status: 'stop_list',
      smtp_code: '',
      smtp_message: '',
      mx_host: '',
      error: 'stop_list',
    };
  }
  const domain = normalized.split('@')[1];
  try {
    const records = await resolveMx(domain);
    if (!records?.length) {
      return {
        email: normalized,
        status: 'invalid',
        smtp_code: '',
        smtp_message: '',
        mx_host: '',
        error: 'mx_not_found',
      };
    }
    const mxHost = records.sort((a, b) => a.priority - b.priority)[0].exchange;
    const result = await verifyOnMx(normalized, mxHost, options);
    return { email: normalized, ...result };
  } catch (error) {
    return {
      email: normalized,
      status: 'error',
      smtp_code: '',
      smtp_message: '',
      mx_host: '',
      error: error.message || String(error),
    };
  }
}

/** catch_all не годится: сервер принимает любой адрес, ящик не подтверждён. */
function isAcceptableMailbox(probe) {
  return Boolean(probe && probe.status === 'valid');
}

/** Жёсткий отказ RCPT (550/551/…) — ящик мусор для рассылки. */
function isHardInvalidMailbox(probe) {
  return Boolean(probe && probe.status === 'invalid');
}

/** Временный сбой / сеть. */
function isInconclusiveMailbox(probe) {
  if (!probe) return true;
  return probe.status === 'tempfail' || probe.status === 'error' || !probe.status;
}

module.exports = {
  probeEmail,
  isAcceptableMailbox,
  isHardInvalidMailbox,
  isInconclusiveMailbox,
  classifyRcptCode,
};
