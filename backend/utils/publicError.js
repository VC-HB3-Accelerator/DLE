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
 * Текст ошибки клиенту — только у ошибки с кодом 4xx и пометкой expose === true
 * (её ставит наш код: httpError() или err.expose = true рядом с err.status = 4xx;
 * так же помечает ошибки http-errors / body-parser).
 * Код 4xx без пометки — чужой (axios, SDK провайдеров ИИ и т.п.): считаем внутренней
 * ошибкой, 500 и постоянный текст. Исходную ошибку вызывающий пишет в лог.
 */

function errorStatus(error) {
  const status = Number(error?.status ?? error?.statusCode);
  if (!Number.isInteger(status) || status < 400 || status > 599) return 500;
  if (status < 500 && error.expose !== true) return 500;
  return status;
}

function publicErrorMessage(error, fallback, status = errorStatus(error)) {
  if (status >= 500) return fallback;
  return (error && error.message) || fallback;
}

function httpError(status, message, extra = {}) {
  const error = new Error(message);
  Object.assign(error, extra);
  error.status = status;
  error.expose = status < 500;
  return error;
}

module.exports = { errorStatus, publicErrorMessage, httpError };
