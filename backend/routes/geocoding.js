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

    // backend/routes/geocoding.js
    const express = require('express');
    const router = express.Router();
    const axios = require('axios'); // Убедитесь, что axios установлен на бэкенде
    const logger = require('../utils/logger'); // Если используете логгер
    const { createSingleFlightTtlCache } = require('../utils/swrCache');
    const { canonicalQueryCacheKey } = require('../utils/cacheKeyUtils');

    const geocodingCache = createSingleFlightTtlCache({
      ttlMs: Number(process.env.GEOCODING_CACHE_TTL_MS || 10 * 60 * 1000),
      maxEntries: Number(process.env.GEOCODING_CACHE_MAX_ENTRIES || 500),
    });

    /**
     * @swagger
     * tags:
     *   name: Geocoding
     *   description: Прокси для сервисов геокодирования (например, Nominatim)
     */

    /**
     * @swagger
     * /api/geocoding/nominatim-search:
     *   get:
     *     summary: Проксирует запрос к Nominatim API (search)
     *     tags: [Geocoding]
     *     description: Перенаправляет GET запрос со всеми его query параметрами к https://nominatim.openstreetmap.org/search. Это необходимо для обхода CORS ограничений в браузере.
     *     parameters:
     *       - in: query
     *         name: q
     *         schema:
     *           type: string
     *         required: true
     *         description: Строка адреса для поиска.
     *       - in: query
     *         name: format
     *         schema:
     *           type: string
     *         required: true
     *         description: Формат ответа (например, jsonv2).
     *       - in: query
     *         name: addressdetails
     *         schema:
     *           type: integer
     *           enum: [0, 1]
     *         description: Включить детализированный адрес (0 или 1).
     *       - in: query
     *         name: limit
     *         schema:
     *           type: integer
     *         description: Максимальное количество возвращаемых результатов.
     *       # Можно добавить сюда и другие параметры Nominatim API по мере необходимости
     *     responses:
     *       200:
     *         description: Успешный ответ от Nominatim.
     *         content:
     *           application/json:
     *             schema:
     *               type: object # Или array, в зависимости от ответа Nominatim
     *       500:
     *         description: Ошибка при запросе к Nominatim или внутренняя ошибка сервера.
     */
    router.get('/nominatim-search', async (req, res) => {
      try {
        const language = String(
          req.query['accept-language']
          || req.query.accept_language
          || req.query.language
          || 'en'
        ).trim();
        const query = {
          q: String(req.query.q || '').trim(),
          format: String(req.query.format || 'json').trim(),
          addressdetails: String(req.query.addressdetails || '1').trim(),
          limit: String(req.query.limit || '5').trim(),
          'accept-language': language,
        };
        const queryParams = new URLSearchParams(query);
        // Политика OSM Nominatim требует идентифицирующий User-Agent
        // https://operations.osmfoundation.org/policies/nominatim/
        const nominatimUrl = `https://nominatim.openstreetmap.org/search?${queryParams.toString()}`;

        if (logger && typeof logger.info === 'function') {
        logger.info(`[Geocoding] Proxying request to Nominatim: ${nominatimUrl}`);
        } else {
            console.log(`[Geocoding] Proxying request to Nominatim: ${nominatimUrl}`);
        }

        const data = await geocodingCache.getOrCompute(
          canonicalQueryCacheKey(query),
          async () => {
            const nominatimResponse = await axios.get(nominatimUrl, {
              timeout: 20000,
              headers: {
                'User-Agent': 'DLE-DigitalLegalEntity/1.0 (geocoding proxy; info@hb3-accelerator.com)',
                'Accept': 'application/json',
                'Accept-Language': language,
              },
              // Не форвардить axios default browser-like agent; явный UA выше
              validateStatus: (status) => status >= 200 && status < 300,
            });
            return nominatimResponse.data;
          }
        );
        
        res.json(data);

      } catch (error) {
        let errorMessage = error.message;
        let errorStatus = 502;
        let errorDetails = null;

        if (error.response) {
            // Ошибка пришла от Nominatim (или сети)
            errorMessage = error.response.data?.message || error.response.statusText || 'Error fetching data from Nominatim';
            // Клиенту не отдаём 403 Nominatim «как есть» — это инфраструктурная ошибка прокси
            errorStatus = error.response.status === 403 ? 502 : (error.response.status || 502);
            errorDetails = error.response.data;
        } else if (error.request) {
            // Запрос был сделан, но ответ не получен
            errorMessage = 'No response received from Nominatim';
            errorStatus = 504;
        }
        // Иначе это ошибка настройки axios или другая внутренняя ошибка

        if (logger && typeof logger.error === 'function') {
            logger.error(`[Geocoding] Error proxying to Nominatim: ${errorMessage}`, { status: errorStatus, details: errorDetails, query: req.query });
        } else {
            console.error(`[Geocoding] Error proxying to Nominatim: ${errorMessage}`, { status: errorStatus, details: errorDetails, query: req.query });
        }

        res.status(errorStatus).json({ 
          message: 'Error processing geocoding request', 
          details: errorDetails || undefined
        });
      }
    });

    module.exports = router;