/**
 * Ключ скана: /settings/security/integrations/scan
 */

import api from '../api/axios';

const BASE = '/settings/scan-keys';

const scanKeysService = {
  async read() {
    return (await api.get(BASE)).data;
  },
  async save(payload) {
    return (await api.put(BASE, payload)).data;
  },
  async test(payload) {
    return (await api.post(`${BASE}/test`, payload || {})).data;
  },
};

export default scanKeysService;
