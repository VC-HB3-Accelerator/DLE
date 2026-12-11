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
import { listingPath } from '../constants/listingsPath';

/** Публичные страницы и лента: общий таймаут api — 10 мин (под деплой); без своего — бесконечная загрузка */
/** Публичная лента: короче дефолтных 10 мин axios — иначе при cold SQL крутится «Загрузка…». */
const PUBLIC_PAGE_TIMEOUT_MS = 12000;

export default {
  // Админские методы (требуют аутентификации и прав админа)
  async getPages(params = {}) {
    const res = await api.get('/pages', { params });
    return res.data;
  },
  async approvePage(id) {
    const res = await api.post(`/pages/${id}/approve`);
    return res.data;
  },
  async returnPage(id, note = '') {
    const res = await api.post(`/pages/${id}/return`, { note });
    return res.data;
  },
  async createPage(data, isFormData = false) {
    const config = isFormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined;
    const res = await api.post('/pages', data, config);
    return res.data;
  },
  async getPage(id) {
    const res = await api.get(`/pages/${id}`);
    return res.data;
  },
  async updatePage(id, data, isFormData = false) {
    console.log('[pagesService] updatePage:', { id, isFormData });
    try {
      const config = isFormData ? { headers: { 'Content-Type': 'multipart/form-data' } } : undefined;
      const res = await api.patch(`/pages/${id}`, data, config);
      console.log('[pagesService] updatePage успешно:', res.data);
      return res.data;
    } catch (error) {
      console.error('[pagesService] updatePage ошибка:', error);
      console.error('[pagesService] updatePage ошибка response:', error.response?.data);
      throw error;
    }
  },
  async deletePage(id) {
    const res = await api.delete(`/pages/${id}`);
    return res.data;
  },
  /** Черновики объявлений автора: { items, total, counts: { all, expired }, limit, offset }. */
  async getListingDrafts({ limit = 50, offset = 0, expired = false } = {}) {
    const res = await api.get('/pages/listing-drafts', {
      params: { limit, offset, ...(expired ? { expired: 1 } : {}) },
    });
    return res.data;
  },
  /** Запустить фоновую публикацию; selectionMode=all выбирает текущий фильтр на сервере. */
  async publishListingDrafts({
    ids = [],
    excludedIds = [],
    selectionMode = 'explicit',
    expired = false,
    listingTermDays,
  } = {}) {
    const res = await api.post('/pages/listing-drafts/publish', {
      ids,
      excluded_ids: excludedIds,
      selection_mode: selectionMode,
      expired,
      listing_term_days: listingTermDays,
    });
    return res.data;
  },
  async getListingDraftPublishJob(id) {
    const res = await api.get(`/pages/listing-drafts/publish-jobs/${encodeURIComponent(id)}`);
    return res.data;
  },
  async cancelListingDraftPublishJob(id) {
    const res = await api.post(`/pages/listing-drafts/publish-jobs/${encodeURIComponent(id)}/cancel`);
    return res.data;
  },
  // Публичные методы (доступны всем пользователям)
  async getPublicPages(params = {}) {
    const queryParams = new URLSearchParams();
    if (params.category) queryParams.append('category', params.category);
    if (params.parent_id !== undefined) queryParams.append('parent_id', params.parent_id);
    if (params.search) queryParams.append('search', params.search);
    
    const url = `/pages/public/all${queryParams.toString() ? '?' + queryParams.toString() : ''}`;
    const res = await api.get(url);
    console.log('[pagesService] getPublicPages response:', {
      status: res.status,
      dataLength: Array.isArray(res.data) ? res.data.length : 'not array',
      dataType: typeof res.data,
      firstItem: Array.isArray(res.data) && res.data.length > 0 ? res.data[0] : null
    });
    return res.data;
  },
  /** Документы /content/published (без статей блога). */
  async getPublishedPagesList() {
    const res = await api.get('/pages/published/all');
    return Array.isArray(res.data) ? res.data : [];
  },
  async getBlogPages(params = {}) {
    // Все фасеты каталога (section + динамические ключи Тип/Бренд/…) должны уходить в query.
    // Раньше передавались только legacy group/category/… — фильтры в UI не работали.
    const queryParams = new URLSearchParams();
    for (const [key, raw] of Object.entries(params || {})) {
      if (raw == null || raw === '') continue;
      if (typeof raw === 'object') continue;
      queryParams.append(key, String(raw));
    }

    const url = `/pages/blog/all${queryParams.toString() ? '?' + queryParams.toString() : ''}`;
    const res = await api.get(url);
    if (!Array.isArray(res.data)) {
      const errMsg = res.data?.error || 'Invalid blog pages response';
      const err = new Error(errMsg);
      err.response = res;
      throw err;
    }
    return res.data;
  },
  /** Порция ленты: новая прокрутка использует непрозрачный cursor вместо растущего OFFSET. */
  async getBlogFeedPage(params = {}, { limit, cursor = null } = {}) {
    const queryParams = new URLSearchParams();
    for (const [key, raw] of Object.entries(params || {})) {
      if (raw == null || raw === '') continue;
      if (typeof raw === 'object') continue;
      queryParams.append(key, String(raw));
    }
    queryParams.append('limit', String(limit));
    queryParams.append('cursor', cursor || 'start');
    const res = await api.get(`/pages/blog/all?${queryParams.toString()}`, { timeout: PUBLIC_PAGE_TIMEOUT_MS });
    const data = res.data;
    if (!data || !Array.isArray(data.items)) {
      const err = new Error(data?.error || 'Invalid blog pages response');
      err.response = res;
      throw err;
    }
    return data;
  },
  async getBlogPageBySlug(slug) {
    const res = await api.get(`/pages/blog/${encodeURIComponent(slug)}`, {
      timeout: PUBLIC_PAGE_TIMEOUT_MS,
      // Axios в Node follow'ит 301; в браузере без Location JSON ок.
      validateStatus: (status) => (status >= 200 && status < 300) || status === 301
    });
    if (res.status === 301 || res.data?.redirect) {
      return {
        redirect: true,
        redirectSlug: res.data.redirectSlug,
        redirectPath: res.data.redirectPath || listingPath(res.data.redirectSlug),
        page: res.data.page || null
      };
    }
    return res.data;
  },
  /** Слайды хвоста карусели объявлений (about-карточки с listing_carousel_tail). */
  async getListingCarouselTail() {
    const res = await api.get('/pages/blog/listing-carousel-tail', {
      timeout: PUBLIC_PAGE_TIMEOUT_MS,
    });
    return Array.isArray(res.data?.slides) ? res.data.slides : [];
  },
  /** Похожая техника (тот же «Тип») для карточки блога. */
  async getBlogSimilar(slug, limit = 6) {
    const res = await api.get(`/pages/blog/${encodeURIComponent(slug)}/similar`, { params: { limit } });
    return Array.isArray(res.data) ? res.data : [];
  },
  async getPublishedPageBySlug(slug) {
    console.log('[pagesService] getPublishedPageBySlug:', slug);
    const res = await api.get(`/pages/published/${encodeURIComponent(slug)}`, {
      timeout: PUBLIC_PAGE_TIMEOUT_MS,
      validateStatus: (status) => (status >= 200 && status < 300) || status === 301
    });
    console.log('[pagesService] getPublishedPageBySlug response:', {
      status: res.status,
      hasData: !!res.data,
      id: res.data?.id || res.data?.page?.id,
      title: res.data?.title || res.data?.page?.title,
      redirect: !!res.data?.redirect
    });
    if (res.status === 301 || res.data?.redirect) {
      return {
        redirect: true,
        redirectSlug: res.data.redirectSlug,
        redirectPath: res.data.redirectPath || `/content/published/${res.data.redirectSlug}`,
        page: res.data.page || null
      };
    }
    return res.data;
  },
  async getPublicPagesStructure() {
    const res = await api.get('/pages/public/structure');
    return res.data;
  },
  async getPublicPageNavigation(id) {
    const res = await api.get(`/pages/public/${id}/navigation`);
    return res.data;
  },
  async getInternalPages() {
    const res = await api.get('/pages/internal/all');
    return res.data;
  },
  async getPublicPage(id) {
    const res = await api.get(`/pages/public/${id}`, { timeout: PUBLIC_PAGE_TIMEOUT_MS });
    return res.data;
  },
  async getCategories() {
    const res = await api.get('/pages/categories');
    return res.data;
  },
  async createCategory(name, display_name, description, order_index) {
    const res = await api.post('/pages/categories', {
      name,
      display_name,
      description,
      order_index
    });
    return res.data;
  },
  async deleteCategory(name) {
    const res = await api.delete(`/pages/categories/${encodeURIComponent(name)}`);
    return res.data;
  },
}; 