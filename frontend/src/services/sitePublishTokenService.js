/**
 * Ключ публикации новостей: /settings/security/integrations/publish
 */

import api from '../api/axios';

const BASE = '/settings/publish-token';

const sitePublishTokenService = {
  async read() {
    return (await api.get(BASE)).data;
  },
  async issue() {
    return (await api.post(BASE)).data;
  },
  async revoke() {
    return (await api.delete(BASE)).data;
  },
};

export default sitePublishTokenService;
