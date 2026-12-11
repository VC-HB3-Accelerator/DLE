/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * API интеграции (/settings/security/integrations/api): ключи внешних сервисов.
 */

import api from '../api/axios';

const BASE = '/settings/integrations';

const apiIntegrationsService = {
  /** @returns {Promise<{ items: object[], templates: object[] }>} */
  async list() {
    return (await api.get(BASE)).data;
  },
  async create(payload) {
    return (await api.post(BASE, payload)).data;
  },
  async update(id, payload) {
    return (await api.put(`${BASE}/${id}`, payload)).data;
  },
  async remove(id) {
    return (await api.delete(`${BASE}/${id}`)).data;
  },
  /** @returns {Promise<{ ok: boolean, message: string }>} */
  async test(id) {
    return (await api.post(`${BASE}/${id}/test`)).data;
  },
};

export default apiIntegrationsService;
