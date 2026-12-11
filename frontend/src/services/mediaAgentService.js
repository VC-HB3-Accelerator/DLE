/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import api from '@/api/axios';

export async function postMediaAgentTurn({
  message,
  history,
  files = [],
  driveIds = [],
  skillId = '',
  targetOwnerUserId = null,
  csvText = '',
  csvName = '',
  sessionId = '',
  mentions = [],
  planMode = false,
  leadModel = '',
}) {
  const body = new FormData();
  body.append('message', message || '');
  body.append('history', JSON.stringify(history || []));
  body.append('driveIds', JSON.stringify(driveIds || []));
  body.append('skillId', skillId || '');
  if (sessionId) body.append('sessionId', sessionId);
  if (mentions.length) body.append('mentions', JSON.stringify(mentions));
  if (planMode) body.append('planMode', '1');
  if (leadModel) body.append('leadModel', leadModel);
  if (targetOwnerUserId) body.append('targetOwnerUserId', String(targetOwnerUserId));
  if (csvText) {
    body.append('csvText', csvText);
    body.append('csvName', csvName || 'upload.csv');
  }
  for (const file of files) {
    if (file) body.append('examples', file);
  }
  const { data } = await api.post('/media-agent/turn', body);
  return data;
}

export async function fetchLeadModels() {
  const { data } = await api.get('/media-agent/lead-models');
  return data?.models || [];
}

export async function fetchModelPrices() {
  const { data } = await api.get('/media-agent/model-prices');
  return data?.prices || [];
}

export async function saveModelPrices(prices) {
  const { data } = await api.put('/media-agent/model-prices', { prices });
  return data?.prices || [];
}

export async function saveSessionSettings(id, settings) {
  const { data } = await api.patch(`/media-agent/sessions/${encodeURIComponent(id)}/settings`, settings);
  return data?.session || null;
}

export async function searchMentions(q, sessionId = '') {
  const params = { q };
  if (sessionId) params.sessionId = sessionId;
  const { data } = await api.get('/media-agent/mentions', { params });
  return data?.items || [];
}

export async function searchMediaAgentSessions(q) {
  const { data } = await api.get('/media-agent/sessions/search', { params: { q } });
  return data?.results || [];
}

export async function fetchMediaAgentJobs() {
  const { data } = await api.get('/media-agent/jobs');
  return data;
}

export async function fetchMediaAgentJob(id) {
  const { data } = await api.get(`/media-agent/jobs/${encodeURIComponent(id)}`);
  return data;
}

export async function cancelMediaAgentJob(id) {
  const { data } = await api.post(`/media-agent/jobs/${encodeURIComponent(id)}/cancel`);
  return data;
}

export async function fetchMediaAgentStatus() {
  const { data } = await api.get('/media-agent/status');
  return data;
}

export async function fetchOrchInstanceTools() {
  const { data } = await api.get('/media-agent/instance-tools', {
    headers: { 'Cache-Control': 'no-store' },
  });
  return data;
}

export async function saveOrchInstanceTools(body) {
  const { data } = await api.put('/media-agent/instance-tools', body, {
    headers: { 'Cache-Control': 'no-store' },
  });
  return data;
}

export async function fetchOrchAgents() {
  const { data } = await api.get('/media-agent/agents');
  return data;
}

export async function saveOrchAgent(agent) {
  const body = {
    title: agent.title,
    description: agent.description,
    prompt: agent.prompt,
    tools: agent.tools,
    enabled: agent.enabled,
  };
  const { data } = agent.id
    ? await api.put(`/media-agent/agents/${encodeURIComponent(agent.id)}`, body)
    : await api.post('/media-agent/agents', body);
  return data;
}

export async function deleteOrchAgent(id) {
  const { data } = await api.delete(`/media-agent/agents/${encodeURIComponent(id)}`);
  return data;
}

export async function fetchMediaAgentSkills() {
  const { data } = await api.get('/media-agent/skills');
  return data;
}

export async function installMediaAgentSkill(id) {
  const { data } = await api.post('/media-agent/skills/install', { id });
  return data;
}

export async function uploadMediaAgentSkill(file) {
  const body = new FormData();
  body.append('file', file);
  const { data } = await api.post('/media-agent/skills/upload', body);
  return data;
}

export async function deleteMediaAgentSkill(id) {
  const { data } = await api.delete(`/media-agent/skills/${encodeURIComponent(id)}`);
  return data;
}

export async function startListingPool({ brand, model, target = 8 }) {
  const { data } = await api.post('/media-agent/listing-pool/start', { brand, model, target });
  return data;
}

export async function fetchListingPool(id) {
  const { data } = await api.get(`/media-agent/listing-pool/${encodeURIComponent(id)}`);
  return data;
}

export async function dropListingPoolPhoto(poolId, file) {
  const { data } = await api.delete(
    `/media-agent/listing-pool/${encodeURIComponent(poolId)}/photos/${encodeURIComponent(file)}`
  );
  return data;
}

export async function dropListingPoolPhotos(poolId, files) {
  const { data } = await api.post(`/media-agent/listing-pool/${encodeURIComponent(poolId)}/drop`, {
    files,
  });
  return data;
}

export async function fetchListingBatches() {
  const { data } = await api.get('/media-agent/listing-batch');
  return data;
}

export async function uploadListingCsv(file) {
  const body = new FormData();
  body.append('csv', file);
  const { data } = await api.post('/media-agent/listing-batch/csv', body);
  return data;
}

export async function fetchListingBatch(id) {
  const { data } = await api.get(`/media-agent/listing-batch/${encodeURIComponent(id)}`);
  return data;
}

export async function tickListingBatch(id) {
  const { data } = await api.post(`/media-agent/listing-batch/${encodeURIComponent(id)}/tick`);
  return data;
}

export async function respondListingBatch(id, body) {
  const { data } = await api.post(
    `/media-agent/listing-batch/${encodeURIComponent(id)}/respond`,
    body || {}
  );
  return data;
}

export async function decideLeadStep(id, decision) {
  const { data } = await api.post(
    `/media-agent/lead/${encodeURIComponent(id)}/decision`,
    { decision }
  );
  return data;
}

export async function fetchLeadView(id) {
  const { data } = await api.get(`/media-agent/lead/${encodeURIComponent(id)}`);
  return data;
}

export async function continueLeadJob(id) {
  const { data } = await api.post(`/media-agent/lead/${encodeURIComponent(id)}/continue`);
  return data;
}

export async function answerLeadQuestion(id, { optionIds = [], text = '' } = {}) {
  const { data } = await api.post(`/media-agent/lead/${encodeURIComponent(id)}/answer`, {
    option_ids: optionIds,
    text,
  });
  return data;
}

export async function steerLeadJob(id, text) {
  const { data } = await api.post(`/media-agent/lead/${encodeURIComponent(id)}/message`, { text });
  return data;
}

export async function fetchLeadTrace(id) {
  const { data } = await api.get(`/media-agent/lead/${encodeURIComponent(id)}/trace`);
  return data;
}

export async function fetchLeadUndoPlan(id) {
  const { data } = await api.get(`/media-agent/lead/${encodeURIComponent(id)}/undo`);
  return data;
}

export async function undoLeadTurn(id) {
  const { data } = await api.post(`/media-agent/lead/${encodeURIComponent(id)}/undo`);
  return data;
}

export async function fetchMemoryNotes() {
  const { data } = await api.get('/media-agent/memory');
  return data;
}

export async function addMemoryNote(text) {
  const { data } = await api.post('/media-agent/memory', { text });
  return data;
}

export async function deleteMemoryNote(id) {
  const { data } = await api.delete(`/media-agent/memory/${encodeURIComponent(id)}`);
  return data;
}

export async function fetchOrchCapabilities() {
  const { data } = await api.get('/media-agent/orch/capabilities');
  return data?.capabilities || null;
}

export async function fetchSchedules() {
  const { data } = await api.get('/media-agent/schedules');
  return data?.schedules || [];
}

export async function createSchedule(input) {
  const { data } = await api.post('/media-agent/schedules', input);
  return data?.schedule;
}

export async function updateSchedule(id, input) {
  const { data } = await api.patch(`/media-agent/schedules/${encodeURIComponent(id)}`, input);
  return data?.schedule;
}

export async function deleteSchedule(id) {
  const { data } = await api.delete(`/media-agent/schedules/${encodeURIComponent(id)}`);
  return data;
}

export async function runScheduleNow(id) {
  const { data } = await api.post(`/media-agent/schedules/${encodeURIComponent(id)}/run`);
  return data;
}

export async function markScheduleSeen(id) {
  const { data } = await api.post(`/media-agent/schedules/${encodeURIComponent(id)}/seen`);
  return data;
}

export async function cancelLeadJob(id) {
  const { data } = await api.post(`/media-agent/lead/${encodeURIComponent(id)}/cancel`);
  return data;
}

export async function decideListingBatchPlan(id, decision) {
  const { data } = await api.post(
    `/media-agent/listing-batch/${encodeURIComponent(id)}/approval`,
    { decision }
  );
  return data;
}

export async function cancelListingBatch(id) {
  const { data } = await api.post(
    `/media-agent/listing-batch/${encodeURIComponent(id)}/cancel`
  );
  return data;
}

export async function startFreshMediaAgentSession(contactId) {
  const { data } = await api.post('/media-agent/sessions/fresh', {
    contactId: contactId || null,
  });
  return data;
}

export async function resumeMediaAgentSession(id) {
  const { data } = await api.post(`/media-agent/sessions/${encodeURIComponent(id)}/resume`);
  return data;
}

export async function createMediaAgentSession(contactId) {
  const { data } = await api.post('/media-agent/sessions', {
    contactId: contactId || null,
  });
  return data;
}

export async function fetchMediaAgentSessions(contactId) {
  const params = {};
  if (contactId) params.contactId = contactId;
  const { data } = await api.get('/media-agent/sessions', { params });
  return data;
}

export async function saveMediaAgentSession(session, contactId) {
  const { data } = await api.put(
    `/media-agent/sessions/${encodeURIComponent(session.id)}`,
    {
      contactId: contactId || null,
      title: session.title,
      skillId: session.skillId,
      messages: session.messages,
    }
  );
  return data;
}

export async function deleteMediaAgentSession(id) {
  const { data } = await api.delete(`/media-agent/sessions/${encodeURIComponent(id)}`);
  return data;
}

export async function fetchContactAiMode(contactId) {
  const { data } = await api.get(
    `/media-agent/contact-prefs/${encodeURIComponent(contactId)}`
  );
  return data;
}

export async function saveContactAiMode(contactId, aiEnabled) {
  const { data } = await api.put(
    `/media-agent/contact-prefs/${encodeURIComponent(contactId)}`,
    { aiEnabled: Boolean(aiEnabled) }
  );
  return data;
}
