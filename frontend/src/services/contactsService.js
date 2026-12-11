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

import api from '../api/axios';
import { i18n } from '@/locales/index.js';

const t = (key, params) => i18n.global.t(key, params);

const EMPTY_RESULT = {
  contacts: [],
  total: 0,
  limit: 1000,
  offset: 0,
  hasMore: false
};

function parseContactsResponse(res) {
  if (res.data && res.data.success) {
    return {
      contacts: res.data.contacts || [],
      total: res.data.total ?? 0,
      limit: res.data.limit ?? 1000,
      offset: res.data.offset ?? 0,
      hasMore: res.data.hasMore ?? false
    };
  }
  return { ...EMPTY_RESULT };
}

async function fetchContactIds(params = {}) {
  const res = await api.get('/users', {
    params: {
      ...params,
      idsOnly: 1,
      limit: params.limit === undefined ? 0 : params.limit,
      offset: params.offset === undefined ? 0 : params.offset
    }
  });
  if (res.data && res.data.success) {
    return {
      ids: Array.isArray(res.data.ids) ? res.data.ids : [],
      total: Number(res.data.total) || 0
    };
  }
  return { ids: [], total: 0 };
}

export default {
  async getContacts(params = {}) {
    const res = await api.get('/users', { params });
    return parseContactsResponse(res);
  },
  async getContactIds(params = {}) {
    return fetchContactIds(params);
  },
  async updateContact(id, data) {
    const res = await api.patch(`/users/${id}`, data);
    return res.data;
  },
  async addContactIdentity(id, payload) {
    const res = await api.post(`/users/${id}/identities`, payload);
    return res.data;
  },
  async updateContactIdentity(id, identityId, payload) {
    const res = await api.patch(`/users/${id}/identities/${identityId}`, payload);
    return res.data;
  },
  async deleteContactIdentity(id, identityId) {
    const res = await api.delete(`/users/${id}/identities/${identityId}`);
    return res.data;
  },
  async requestOwnPrimaryEmailCode(identityId) {
    const res = await api.post('/users/me/primary-email/request', { identityId });
    return res.data;
  },
  async verifyOwnPrimaryEmail(code) {
    const res = await api.post('/users/me/primary-email/verify', { code });
    return res.data;
  },
  async setNotifyMessagesEmail(enabled) {
    const res = await api.post('/users/me/notify-messages-email', { enabled: Boolean(enabled) });
    return res.data;
  },
  async getIdentityChanges(id) {
    const res = await api.get(`/users/${id}/identity-changes`);
    return res.data;
  },
  async createContact(data) {
    const res = await api.post('/users/create', data);
    return res.data;
  },
  async importContacts(contacts) {
    // legacy alias → фоновый job
    return this.createImportJob(contacts);
  },
  async createImportJob(contacts) {
    const res = await api.post('/users/import-jobs', {
      contacts
    }, {
      timeout: 10 * 60 * 1000
    });
    return res.data;
  },
  async getImportJob(jobId) {
    const res = await api.get(`/users/import-jobs/${jobId}`, {
      headers: { 'Cache-Control': 'no-store' }
    });
    return res.data;
  },
  async cancelImportJob(jobId) {
    const res = await api.post(`/users/import-jobs/${jobId}/cancel`);
    return res.data;
  },
  async revokeIdentityConsent(id, provider) {
    const res = await api.post(`/users/${id}/revoke-identity-consent`, { provider });
    return res.data;
  },
  async deleteContact(id) {
    try {
      const res = await api.delete(`/users/${id}`);
      return res.data;
    } catch (err) {
      if (err.response?.status === 404) {
        return { success: true, deleted: 0, message: t('contacts.deleteConfirm.alreadyDeleted') };
      }
      throw err;
    }
  },
  async unlinkContact(id) {
    const res = await api.post(`/users/${id}/unlink`);
    return res.data;
  },
  async deleteContactsBulk(ids, { timeout = 5 * 60 * 1000 } = {}) {
    const res = await api.post('/users/bulk-delete', { ids }, { timeout });
    return res.data;
  },
  async getContactById(id) {
    const res = await api.get(`/users/${id}`);
    if (res.data && res.data.id) {
      return res.data;
    }
    return null;
  },
  async blockContact(id) {
    const res = await api.patch(`/users/${id}/block`);
    return res.data;
  },
  async unblockContact(id) {
    const res = await api.patch(`/users/${id}/unblock`);
    return res.data;
  },
  async addTagsToContact(contactId, tagIds) {
    const res = await api.patch(`/tags/user/${contactId}`, { tags: tagIds });
    return res.data;
  },
  async getContactTags(contactId) {
    const res = await api.get(`/tags/user/${contactId}`);
    return res.data.tags || [];
  },
  async removeTagFromContact(contactId, tagId) {
    const res = await api.delete(`/tags/user/${contactId}/tag/${tagId}`);
    return res.data;
  },
  async addTagsToContactsBulk(userIds = [], tagIds = []) {
    const res = await api.post('/tags/users/bulk-add', {
      userIds,
      tagIds
    });
    return res.data;
  },
  async removeTagsFromContactsBulk(userIds = [], tagIds = []) {
    const res = await api.post('/tags/users/bulk-remove', {
      userIds,
      tagIds
    });
    return res.data;
  },
  async getMyTagsDictionary() {
    const res = await api.get('/tags/my/dictionary');
    return res.data;
  },
  async createMyTag({ name, description = '' } = {}) {
    const res = await api.post('/tags/my/dictionary', { name, description });
    return res.data?.tag || res.data;
  },
  async getMyContactTags(contactId) {
    const res = await api.get(`/tags/my/contact/${contactId}`);
    return res.data?.my_tag_ids || [];
  },
  async setMyContactTags(contactId, tagIds) {
    const res = await api.patch(`/tags/my/contact/${contactId}`, { tags: tagIds });
    return res.data;
  },
  async removeMyTagFromContact(contactId, tagId) {
    const res = await api.delete(`/tags/my/contact/${contactId}/tag/${tagId}`);
    return res.data;
  },
  async addMyTagsToContactsBulk(userIds = [], tagIds = []) {
    const res = await api.post('/tags/my/contacts/bulk-add', { userIds, tagIds });
    return res.data;
  },
  async removeMyTagsFromContactsBulk(userIds = [], tagIds = []) {
    const res = await api.post('/tags/my/contacts/bulk-remove', { userIds, tagIds });
    return res.data;
  },
  async uploadContactFile(contactId, file) {
    const form = new FormData();
    form.append('file', file);
    const res = await api.post(`/users/${contactId}/files`, form, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return res.data;
  },
  async deleteContactFile(contactId, fileId) {
    const res = await api.delete(`/users/${contactId}/files/${fileId}`);
    return res.data;
  }
};

export async function getContacts(params = {}) {
  const res = await api.get('/users', { params });
  return parseContactsResponse(res);
}

export async function getContactIds(params = {}) {
  return fetchContactIds(params);
}
