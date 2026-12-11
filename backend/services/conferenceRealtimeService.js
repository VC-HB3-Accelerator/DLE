/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Live-состояние конференции: coach, mute, ephemeral Realtime, RAG tool.
 */

const db = require('../db');
const logger = require('../utils/logger');
const conferenceService = require('./conferenceService');
const conferenceAiAgentService = require('./conferenceAiAgentService');
const aiProviderSettingsService = require('./aiProviderSettingsService');
const multiSourceSearchService = require('./multiSourceSearchService');
const openaiProxy = require('./openaiProxy');
const conferenceKnowledgeService = require('./conferenceKnowledgeService');
const conferenceRealtimeTicketService = require('./conferenceRealtimeTicketService');
const {
  isVoiceCallRealtimeModel,
  QWEN_AUDIO_REALTIME_MODEL
} = require('./qwenRealtimeService');

/**
 * runtime state: conferenceId →
 * { agentRunning, agentMuted, interpretationRunning, pendingCommands[] }
 */
const liveState = new Map();
const closedConferences = new Set();

function getEncryptionKey() {
  const encryptionUtils = require('../utils/encryptionUtils');
  return encryptionUtils.getEncryptionKey();
}

function getState(conferenceId) {
  const id = Number(conferenceId);
  if (!liveState.has(id)) {
    liveState.set(id, {
      agentRunning: false,
      agentMuted: false,
      interpretationRunning: false,
      pendingCommands: []
    });
  }
  return liveState.get(id);
}

function pushCommand(conferenceId, command) {
  const state = getState(conferenceId);
  state.pendingCommands.push({
    ...command,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString()
  });
  return state;
}

function drainCommands(conferenceId) {
  const state = getState(conferenceId);
  const commands = state.pendingCommands.splice(0, state.pendingCommands.length);
  return commands;
}

async function assertConferenceMember(conferenceId, userId) {
  const id = Number(conferenceId);
  const uid = Number(userId);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(uid) || uid <= 0) {
    const err = new Error('Некорректный запрос');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const session = await conferenceService.getSession(id);
  const conf = session.session;
  if (!conf) {
    const err = new Error('Конференция не найдена');
    err.status = 404;
    err.expose = true;
    throw err;
  }

  const { rows } = await db.getQuery()(
    `SELECT role FROM conference_participants
     WHERE conference_id = $1 AND user_id = $2`,
    [id, uid]
  );

  const isHost = conf.created_by === uid;
  const isContact = conf.contact_user_id === uid;
  if (!rows.length && !isHost && !isContact) {
    const err = new Error('Нет доступа к этой конференции');
    err.status = 403;
    err.expose = true;
    err.code = 'NOT_PARTICIPANT';
    throw err;
  }

  const role = rows[0]?.role || (isHost ? 'host' : 'participant');
  return { session: conf, contact: session.contact, role, isHost: role === 'host' || isHost };
}

async function listCoachRules(conferenceId) {
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       id, created_by, created_at,
       decrypt_text(body_encrypted, $2) AS body
     FROM conference_coach_rules
     WHERE conference_id = $1
     ORDER BY created_at ASC`,
    [conferenceId, encryptionKey]
  );
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    created_by: r.created_by,
    created_at: r.created_at
  }));
}

async function addCoachRule(conferenceId, body, createdBy) {
  const text = String(body || '').trim();
  if (!text) {
    const err = new Error('Пустая coach-инструкция');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  if (text.length > 4000) {
    const err = new Error('Coach-инструкция слишком длинная');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `INSERT INTO conference_coach_rules (conference_id, body_encrypted, created_by)
     VALUES ($1, encrypt_text($2, $3), $4)
     RETURNING id, created_at`,
    [conferenceId, text, encryptionKey, createdBy || null]
  );

  pushCommand(conferenceId, {
    type: 'coach',
    text,
    interrupt: true
  });

  await appendTranscript(conferenceId, 'host_coach', text);

  return {
    id: rows[0].id,
    body: text,
    created_at: rows[0].created_at
  };
}

async function listTranscript(conferenceId, { includeCoach = false } = {}) {
  const encryptionKey = getEncryptionKey();
  const { rows } = await db.getQuery()(
    `SELECT
       id, role, source, created_at,
       decrypt_text(text_encrypted, $2) AS text,
       CASE WHEN text_translated_encrypted IS NULL OR text_translated_encrypted = '' THEN NULL
            ELSE decrypt_text(text_translated_encrypted, $2) END AS text_translated
     FROM conference_transcript_items
     WHERE conference_id = $1
       AND ($3::boolean OR role <> 'host_coach')
     ORDER BY created_at ASC
     LIMIT 500`,
    [conferenceId, encryptionKey, Boolean(includeCoach)]
  );
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    text: r.text,
    text_translated: r.text_translated || null,
    created_at: r.created_at
  }));
}

async function appendTranscript(conferenceId, role, text, { translatedText = null, source = null } = {}) {
  const allowed = new Set([
    'participant',
    'agent',
    'host_coach',
    'host',
    'interpret_to_host',
    'interpret_to_primary'
  ]);
  if (!allowed.has(role)) {
    const err = new Error('Некорректная роль транскрипта');
    err.status = 400;
    err.expose = true;
    throw err;
  }
  const body = String(text || '').trim();
  if (!body) return null;

  const encryptionKey = getEncryptionKey();
  const translated = translatedText ? String(translatedText).trim().slice(0, 8000) : null;
  const itemSource = source === 'chat' ? 'chat' : null;
  const { rows } = await db.getQuery()(
    `INSERT INTO conference_transcript_items (
       conference_id, role, text_encrypted, text_translated_encrypted, source
     ) VALUES (
       $1, $2, encrypt_text($3, $4),
       CASE WHEN $5::text IS NULL OR $5::text = '' THEN NULL ELSE encrypt_text($5, $4) END,
       $6
     )
     RETURNING id, created_at`,
    [conferenceId, role, body.slice(0, 8000), encryptionKey, translated, itemSource]
  );
  return {
    id: rows[0].id,
    role,
    source: itemSource,
    text: body.slice(0, 8000),
    text_translated: translated,
    created_at: rows[0].created_at
  };
}

async function buildAgentInstructions(conf) {
  return conferenceKnowledgeService.buildAgentInstructions(conf);
}

function buildSearchToolSchema() {
  return {
    type: 'function',
    name: 'search_company_docs',
    description:
      'Search company knowledge base (RAG) for facts to answer the client. Always use before stating company-specific facts.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query in the client language or English'
        }
      },
      required: ['query']
    }
  };
}

/**
 * Выбор провайдера Realtime из настроек агента конференции.
 * @returns {{ mode: 'qwen_ws'|'openai_webrtc', providerName: string, provider: object, model?: string }}
 */
async function resolveRealtimeProvider(settings) {
  const preferred = String(settings?.provider || 'qwencloud').trim().toLowerCase();
  const configuredModel = settings?.model ? String(settings.model).trim() : null;

  const tryQwen = async () => {
    const provider = await aiProviderSettingsService.getProviderSettings('qwencloud');
    if (!provider?.api_key) return null;
    const model = configuredModel || provider.selected_model || QWEN_AUDIO_REALTIME_MODEL;
    if (configuredModel && !isVoiceCallRealtimeModel(configuredModel)) return null;
    return {
      mode: 'qwen_ws',
      providerName: 'qwencloud',
      provider,
      model
    };
  };

  const tryOpenai = async () => {
    const provider = await aiProviderSettingsService.getProviderSettings('openai');
    if (!provider?.api_key) return null;
    const model = configuredModel || provider.selected_model || 'gpt-realtime';
    return {
      mode: 'openai_webrtc',
      providerName: 'openai',
      provider,
      model
    };
  };

  if (preferred === 'openai') {
    const openai = await tryOpenai();
    if (openai) return openai;
    const qwen = await tryQwen();
    if (qwen) return qwen;
  } else {
    const qwen = await tryQwen();
    if (qwen) return qwen;
    const openai = await tryOpenai();
    if (openai) return openai;
  }

  const err = new Error('Нет ключа для голосового агента (qwencloud или openai)');
  err.status = 400;
  err.expose = true;
  err.code = 'REALTIME_KEY_MISSING';
  throw err;
}

async function createOpenAiRealtimeSession(conf, settings, provider) {
  const model = settings.model || provider.selected_model || 'gpt-realtime';
  const instructions = await buildAgentInstructions(conf);
  const voice = conf.agent_voice || 'alloy';
  const timeoutMs = Number(settings.timeout_ms) || conferenceAiAgentService.DEFAULTS.timeout_ms;
  const temperature = Number(settings.temperature);
  const maxOutputTokens = Number(settings.max_tokens);

  const sessionConfig = {
    type: 'realtime',
    model,
    instructions,
    audio: {
      output: { voice }
    },
    tools: [buildSearchToolSchema()],
    tool_choice: 'auto'
  };
  if (Number.isFinite(temperature)) {
    sessionConfig.temperature = temperature;
  }
  if (Number.isFinite(maxOutputTokens) && maxOutputTokens > 0) {
    sessionConfig.max_output_tokens = maxOutputTokens;
  }

  const body = {
    expires_after: { anchor: 'created_at', seconds: 600 },
    session: sessionConfig
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await openaiProxy.proxiedFetch(
      'https://api.openai.com/v1/realtime/client_secrets',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${provider.api_key}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller.signal
      },
      provider
    );
  } catch (e) {
    if (e?.name === 'AbortError') {
      const err = new Error(`Таймаут OpenAI Realtime (${timeoutMs} мс)`);
      err.status = 504;
      err.code = 'REALTIME_TIMEOUT';
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    logger.error('[conferenceRealtime] client_secrets error:', {
      status: response.status,
      error: payload?.error?.message || payload
    });
    const err = new Error(payload?.error?.message || 'Не удалось создать Realtime-сессию');
    err.status = 502;
    throw err;
  }

  let ephemeral =
    payload.value ||
    (typeof payload.client_secret === 'string' ? payload.client_secret : null) ||
    payload.client_secret?.value ||
    null;

  if (!ephemeral) {
    logger.error('[conferenceRealtime] unexpected client_secrets payload keys:', Object.keys(payload));
    const err = new Error('OpenAI не вернул ephemeral key');
    err.status = 502;
    throw err;
  }

  logger.info(`[conferenceRealtime] openai ephemeral conference=${conf.id} model=${model}`);

  return {
    mode: 'openai_webrtc',
    client_secret: ephemeral,
    expires_at: payload.expires_at || payload.client_secret?.expires_at || null,
    model,
    voice,
    provider: 'openai',
    guest_language: conf.guest_language,
    host_language: conf.host_language,
    conference_id: conf.id
  };
}

async function createQwenRealtimeSession(conf, resolved) {
  const ticket = conferenceRealtimeTicketService.issueTicket(conf.id, conf._actorId);
  logger.info(`[conferenceRealtime] qwen ws ticket conference=${conf.id} model=${resolved.model}`);
  return {
    mode: 'qwen_ws',
    ws_path: `/ws?conference_ticket=${encodeURIComponent(ticket)}`,
    model: resolved.model,
    provider: resolved.providerName,
    guest_language: conf.guest_language,
    host_language: conf.host_language,
    conference_id: conf.id
  };
}

async function createRealtimeSession(conferenceId, actorId) {
  const { session: conf, isHost } = await assertConferenceMember(conferenceId, actorId);
  if (!['draft', 'scheduled', 'live'].includes(conf.status)) {
    const err = new Error('Конференция не активна');
    err.status = 400;
    err.expose = true;
    throw err;
  }

  const uid = Number(actorId);
  const isPrimary = conf.contact_user_id === uid;
  if (!isHost && !isPrimary) {
    const err = new Error(
      'Realtime доступен основному участнику (контакту). Остальные — видео/чат комнаты.'
    );
    err.status = 403;
    err.expose = true;
    err.code = 'REALTIME_PRIMARY_ONLY';
    throw err;
  }

  const settings = await conferenceAiAgentService.getSettings();
  if (!settings.enabled) {
    const err = new Error('ИИ-агент конференции выключен в настройках');
    err.status = 400;
    err.expose = true;
    err.code = 'AGENT_DISABLED';
    throw err;
  }

  const resolved = await resolveRealtimeProvider(settings);
  const actorLanguage = isHost
    ? (conf.host_language || 'ru')
    : (conf.guest_language || 'en');
  const confWithActor = {
    ...conf,
    _actorId: uid,
    _agentLanguage: actorLanguage,
    _agentRole: isHost ? 'host' : 'participant'
  };

  const result = resolved.mode === 'qwen_ws'
    ? await createQwenRealtimeSession(confWithActor, resolved)
    : await createOpenAiRealtimeSession(confWithActor, settings, resolved.provider);
  if (closedConferences.has(Number(conferenceId))) {
    const err = new Error('Конференция уже завершена');
    err.status = 400;
    err.expose = true;
    err.code = 'CONFERENCE_ENDED';
    throw err;
  }
  require('./conferenceMediaProxy').openConferenceMedia(conferenceId);
  return result;
}

async function createInterpretationSession(conferenceId, actorId) {
  const { session: conf, isHost } = await assertConferenceMember(conferenceId, actorId);
  if (!['draft', 'scheduled', 'live'].includes(conf.status)) {
    const err = new Error('Конференция не активна');
    err.status = 400;
    err.expose = true;
    err.code = 'CONFERENCE_ENDED';
    throw err;
  }
  const uid = Number(actorId);
  const isPrimary = Number(conf.contact_user_id) === uid;
  if (!isHost && !isPrimary) {
    const err = new Error('Синхрон доступен редактору и основному участнику');
    err.status = 403;
    err.expose = true;
    throw err;
  }
  if (!conf.interpretation_enabled) {
    const err = new Error('Режим лайв-синхрона выключен в настройках конференции');
    err.status = 400;
    err.expose = true;
    err.code = 'INTERPRETATION_DISABLED';
    throw err;
  }
  if (!getState(conferenceId).interpretationRunning) {
    const err = new Error('Лайв-перевод не запущен');
    err.status = 400;
    err.expose = true;
    err.code = 'INTERPRETATION_NOT_RUNNING';
    throw err;
  }
  const role = isHost ? 'host' : 'primary';
  const ticket = conferenceRealtimeTicketService.issueTicket(conferenceId, actorId, role);
  return {
    mode: role === 'host' ? 'interpret_host_ws' : 'interpret_primary_ws',
    role,
    ws_path: `/ws?conference_interpret_ticket=${encodeURIComponent(ticket)}`,
    guest_language: conf.guest_language,
    host_language: conf.host_language,
    conference_id: conf.id
  };
}

/** @deprecated имя; используйте createInterpretationSession */
async function createInterpretationHostSession(conferenceId, actorId) {
  return createInterpretationSession(conferenceId, actorId);
}

/** @deprecated используйте createRealtimeSession */
async function createRealtimeClientSecret(conferenceId, actorId) {
  return createRealtimeSession(conferenceId, actorId);
}

async function startAgent(conferenceId, actorId) {
  await assertConferenceMember(conferenceId, actorId);
  const settings = await conferenceAiAgentService.getSettings();
  if (!settings.enabled) {
    const err = new Error('ИИ-агент конференции выключен в настройках');
    err.status = 400;
    err.expose = true;
    err.code = 'AGENT_DISABLED';
    throw err;
  }
  const state = getState(conferenceId);
  state.agentRunning = true;
  state.agentMuted = false;
  pushCommand(conferenceId, {
    type: 'start_presentation',
    text: 'Начните аудио-презентацию для клиента по outline и RAG. Говорите на guest_language.'
  });
  return getLiveSnapshot(conferenceId, {
    includeCoach: true,
    actorId
  });
}

async function setAgentMuted(conferenceId, muted, actorId) {
  await assertConferenceMember(conferenceId, actorId);
  const state = getState(conferenceId);
  state.agentMuted = Boolean(muted);
  pushCommand(conferenceId, {
    type: muted ? 'mute' : 'unmute'
  });
  return getLiveSnapshot(conferenceId, {
    includeCoach: true,
    actorId
  });
}

async function setInterpretationRunning(conferenceId, running, actorId) {
  const { session: conf, isHost } = await assertConferenceMember(conferenceId, actorId);
  const uid = Number(actorId);
  const isPrimary = Number(conf.contact_user_id) === uid;
  if (!isHost && !isPrimary) {
    const err = new Error('Лайв-перевод доступен редактору и основному участнику');
    err.status = 403;
    err.expose = true;
    err.code = 'INTERPRETATION_PRIMARY_ONLY';
    throw err;
  }
  if (running && !['draft', 'scheduled', 'live'].includes(conf.status)) {
    const err = new Error('Конференция не активна');
    err.status = 400;
    err.expose = true;
    err.code = 'CONFERENCE_ENDED';
    throw err;
  }
  if (running && !conf.interpretation_enabled) {
    const err = new Error('Лайв-перевод выключен в настройках конференции');
    err.status = 400;
    err.expose = true;
    err.code = 'INTERPRETATION_DISABLED';
    throw err;
  }
  if (running) {
    const qwen = await aiProviderSettingsService.getProviderSettings('qwencloud');
    if (!qwen?.api_key || !qwen?.base_url) {
      const err = new Error('Для лайв-перевода настройте ключ и Base URL Qwen Cloud');
      err.status = 400;
      err.expose = true;
      err.code = 'QWENCLOUD_INTERPRETATION_NOT_CONFIGURED';
      throw err;
    }
    if (closedConferences.has(Number(conferenceId))) {
      const err = new Error('Конференция уже завершена');
      err.status = 400;
      err.expose = true;
      err.code = 'CONFERENCE_ENDED';
      throw err;
    }
    require('./conferenceInterpretationHub').openRoom(conferenceId);
  }
  const state = getState(conferenceId);
  state.interpretationRunning = Boolean(running);
  return getLiveSnapshot(conferenceId, {
    includeCoach: isHost,
    actorId
  });
}

function clearLiveState(conferenceId) {
  liveState.delete(Number(conferenceId));
}

function markConferenceClosed(conferenceId) {
  const id = Number(conferenceId);
  closedConferences.add(id);
}

function unmarkConferenceClosed(conferenceId) {
  closedConferences.delete(Number(conferenceId));
}

function isInterpretationRunning(conferenceId) {
  return getState(conferenceId).interpretationRunning;
}

async function searchCompanyDocs(conferenceId, query, actorId) {
  await assertConferenceMember(conferenceId, actorId);
  const settings = await conferenceAiAgentService.getSettings();
  const q = String(query || '').trim();
  if (!q) {
    return { found: false, answer: 'Пустой запрос', snippets: [] };
  }

  const tableIds = settings.rag_table_ids || [];
  if (!tableIds.length) {
    return {
      found: false,
      answer: settings.generate_if_no_rag
        ? ''
        : 'В базе знаний нет выбранных RAG-таблиц. Скажите клиенту, что данных нет, и предложите уточнить у менеджера.',
      snippets: []
    };
  }

  try {
    const timeoutMs = Number(settings.timeout_ms) || conferenceAiAgentService.DEFAULTS.timeout_ms;
    const searchPromise = multiSourceSearchService.search({
      query: q,
      tableIds,
      searchInDocuments: true,
      searchMethod: 'hybrid',
      userId: actorId,
      maxResultsPerSource: 5,
      totalMaxResults: 8
    });
    const results = await Promise.race([
      searchPromise,
      new Promise((_, reject) => {
        setTimeout(() => {
          const err = new Error(`Таймаут RAG-поиска (${timeoutMs} мс)`);
          err.code = 'RAG_TIMEOUT';
          reject(err);
        }, timeoutMs);
      })
    ]);

    // search_rag_first=false не отключает tool, но пустой результат при generate_if_no_rag=false
    // уже закрыт ниже; флаг влияет на инструкции агента (buildAgentInstructions).

    const snippets = [];
    const pushFrom = (arr) => {
      for (const item of arr || []) {
        const text = item.content || item.text || item.snippet || item.chunk || '';
        if (text) {
          snippets.push(String(text).slice(0, 500));
        }
      }
    };

    if (Array.isArray(results)) {
      pushFrom(results);
    } else if (results && typeof results === 'object') {
      pushFrom(results.results);
      pushFrom(results.documents);
      pushFrom(results.tables);
      if (Array.isArray(results.merged)) pushFrom(results.merged);
      if (results.bySource) {
        Object.values(results.bySource).forEach((v) => pushFrom(Array.isArray(v) ? v : v?.results));
      }
    }

    if (!snippets.length) {
      return {
        found: false,
        answer: settings.generate_if_no_rag
          ? ''
          : 'По запросу в базе ничего не найдено. Не выдумывайте факты; предложите уточнить у менеджера.',
        snippets: [],
        search_rag_first: settings.search_rag_first !== false
      };
    }

    return {
      found: true,
      answer: snippets.join('\n---\n'),
      snippets,
      search_rag_first: settings.search_rag_first !== false
    };
  } catch (e) {
    logger.error('[conferenceRealtime] RAG search failed:', e);
    return {
      found: false,
      answer: e?.code === 'RAG_TIMEOUT'
        ? 'Поиск по базе превысил таймаут. Скажите клиенту, что сейчас не удалось найти данные.'
        : 'Ошибка поиска по базе. Скажите клиенту, что сейчас не удалось найти данные.',
      snippets: []
    };
  }
}

/**
 * Snapshot live-state. pendingCommands отдаём/drain'им только primary (contact_user_id).
 * Host и secondary в multi не должны забирать команды Realtime.
 */
async function getLiveSnapshot(
  conferenceId,
  { includeCoach = false, drain = false, actorId = null } = {}
) {
  const state = getState(conferenceId);
  let commands = [];

  if (drain && actorId != null) {
    const uid = Number(actorId);
    const { session: conf } = await conferenceService.getSession(Number(conferenceId));
    const isPrimary = conf && Number(conf.contact_user_id) === uid;
    if (isPrimary) {
      commands = drainCommands(conferenceId);
    }
  }

  const [coachRules, transcript, settings] = await Promise.all([
    includeCoach ? listCoachRules(conferenceId) : Promise.resolve([]),
    listTranscript(conferenceId, { includeCoach }),
    conferenceAiAgentService.getSettings()
  ]);

  let visibleTranscript = transcript;
  if (actorId != null) {
    const uid = Number(actorId);
    const { session: conf } = await conferenceService.getSession(Number(conferenceId));
    const isHostViewer = conf && Number(conf.created_by) === uid;
    const isPrimaryViewer = conf && Number(conf.contact_user_id) === uid;
    visibleTranscript = transcript.filter((item) => {
      if (item.role === 'interpret_to_host') return isHostViewer;
      if (item.role === 'interpret_to_primary') return isPrimaryViewer;
      return true;
    });
  }

  return {
    agentRunning: state.agentRunning,
    agentMuted: state.agentMuted,
    agentEnabled: Boolean(settings.enabled),
    interpretationRunning: state.interpretationRunning,
    pendingCommands: commands,
    coachRules: includeCoach ? coachRules : [],
    transcript: visibleTranscript
  };
}

module.exports = {
  assertConferenceMember,
  listCoachRules,
  addCoachRule,
  listTranscript,
  appendTranscript,
  buildAgentInstructions,
  resolveRealtimeProvider,
  createRealtimeSession,
  createInterpretationSession,
  createInterpretationHostSession,
  createRealtimeClientSecret,
  startAgent,
  setAgentMuted,
  setInterpretationRunning,
  isInterpretationRunning,
  searchCompanyDocs,
  getLiveSnapshot,
  drainCommands,
  clearLiveState,
  markConferenceClosed,
  unmarkConferenceClosed
};
