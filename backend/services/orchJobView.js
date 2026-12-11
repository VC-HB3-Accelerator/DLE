/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Сводка задачи для окна агента: название, шаги, статус, причина сбоя. Без аргументов и сырого плана.
 */

const MAX_STEPS = 30;

function clip(value, max) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function jobTitle(job) {
  const first = (job.lead?.messages || []).find((m) => m?.role === 'user' && typeof m.content === 'string');
  return clip(first?.content || job.brief?.title || job.title || job.kind || job.id, 80);
}

function stepView(step, index) {
  return {
    id: String(step?.id || step?.step_id || `step-${index}`),
    tool: String(step?.tool || step?.agent_id || step?.name || ''),
    agent: step?.agent || null,
    status: String(step?.status || 'pending'),
    summary: clip(step?.summary || step?.error || '', 240),
  };
}

function jobError(job, steps) {
  if (job.error) return clip(job.error, 240);
  const failed = steps.find((step) => step.status === 'failed' && step.summary);
  return failed ? failed.summary : null;
}

function jobSummary(job) {
  if (!job) return null;
  const steps = [...(job.steps || []), ...(job.child_steps || [])].slice(-MAX_STEPS).map(stepView);
  const pending = job.status === 'waiting_human' ? job.lead?.queue?.[0] : null;
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    run_mode: job.run_mode || null,
    title: jobTitle(job),
    created_at: job.created_at || null,
    updated_at: job.updated_at || job.updatedAt || null,
    steps,
    waiting_tool: pending?.tool_id || null,
    error: jobError(job, steps),
  };
}

module.exports = { jobSummary };
