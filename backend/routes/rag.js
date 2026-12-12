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
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { ragAnswer, generateLLMResponse } = require('../services/ragService');
const db = require('../db');

const ragAnswerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов к ассистенту, попробуйте позже' },
});

/** Без сессии — только таблицы базы знаний; личная таблица — только владельцу. */
async function canReadTable(tableId, sessionUserId) {
  const id = Number(tableId);
  if (!Number.isInteger(id) || id <= 0) return false;
  const { rows } = await db.getQuery()(
    'SELECT created_by, is_rag_source_id FROM user_tables WHERE id = $1',
    [id]
  );
  const row = rows[0];
  if (!row) return false;
  if (Number(row.is_rag_source_id) === 1) return true;
  const me = Number(sessionUserId);
  return Number.isInteger(me) && me > 0 && Number(row.created_by) === me;
}

router.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'RAG service is running' });
});

router.post('/answer', ragAnswerLimiter, async (req, res) => {
  const { tableId, question, product, systemPrompt, priority, date, rules, history, model, language } = req.body;
  const isAuthed = Boolean(req.session?.authenticated && req.session?.userId);
  try {
    if (!(await canReadTable(tableId, req.session?.userId))) {
      return res.status(404).json({ error: 'Таблица не найдена' });
    }
    const ragResult = await ragAnswer({ tableId, userQuestion: question, product });
    const llmResponse = await generateLLMResponse({
      userQuestion: question,
      context: ragResult.context,
      clarifyingAnswer: ragResult.clarifyingAnswer,
      objectionAnswer: ragResult.objectionAnswer,
      answer: ragResult.answer,
      systemPrompt: isAuthed ? systemPrompt : undefined,
      product,
      priority: priority || ragResult.priority,
      date: date || ragResult.date,
      rules: isAuthed ? rules : undefined,
      history,
      model: isAuthed ? model : undefined,
      language
    });
    res.json({ ...ragResult, llmResponse });
  } catch (e) {
    console.error('[RAG] Error in /answer route:', e);
    res.status(500).json({ error: 'Ошибка получения ответа' });
  }
});

module.exports = router; 