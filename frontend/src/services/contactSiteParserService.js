/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import api from '../api/axios';

export default {
  async getSettings() {
    const { data } = await api.get('/contact-site-parser/settings', { withCredentials: true });
    return data;
  },
  async saveSettings(payload = {}) {
    const { data } = await api.put('/contact-site-parser/settings', payload, { withCredentials: true });
    return data;
  },
  async getModels(provider) {
    const { data } = await api.get('/contact-site-parser/models', {
      params: provider ? { provider } : undefined,
      withCredentials: true
    });
    return data;
  },
  async startProposeRun({ userIds, mode = 'legacy' } = {}) {
    const { data } = await api.post('/contact-site-parser/propose-runs', { userIds, mode }, { withCredentials: true });
    return data;
  },
  async listProposeRuns({ limit = 20 } = {}) {
    const { data } = await api.get('/contact-site-parser/propose-runs', {
      params: { limit, _ts: Date.now() },
      withCredentials: true,
      headers: { 'Cache-Control': 'no-cache' },
    });
    return data;
  },
  async getProposeRun(runId) {
    const { data } = await api.get(`/contact-site-parser/propose-runs/${runId}`, {
      params: { _ts: Date.now() },
      withCredentials: true,
    });
    return data;
  },
  async cancelProposeRun(runId) {
    const { data } = await api.post(`/contact-site-parser/propose-runs/${runId}/cancel`, {}, { withCredentials: true });
    return data;
  },
  async deleteProposeRun(runId) {
    const { data } = await api.delete(`/contact-site-parser/propose-runs/${runId}`, { withCredentials: true });
    return data;
  },
  async listProposals(params = {}) {
    const { data } = await api.get('/contact-site-parser/proposals', {
      params: { ...params, _ts: Date.now() },
      withCredentials: true,
      headers: { 'Cache-Control': 'no-cache' },
    });
    return data;
  },
  async acceptProposals(payload = {}) {
    const { data } = await api.post('/contact-site-parser/proposals/accept', payload, { withCredentials: true });
    return data;
  },
  async rejectProposals(payload = {}) {
    const { data } = await api.post('/contact-site-parser/proposals/reject', payload, { withCredentials: true });
    return data;
  },
};
