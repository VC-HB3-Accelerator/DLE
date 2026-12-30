/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Бренд шапки: картинка + описание из /settings/sidebar/text (sidebar_notice).
 */

import { ref, computed, provide, inject, watch } from 'vue';
import { fetchSidebarNotice } from '@/services/sidebarNoticeService';
import { applyFavicon, isDefaultOgImage } from '@/utils/siteMetaDescription';
const SITE_BRAND_KEY = Symbol('siteBrand');

const headerTitle = ref('');
const headerDescription = ref('');
const brandImageUrl = ref('');
/** updatedAt настроек: ?v= у своей картинки, чтобы браузер не держал старый/ошибочный ответ из кэша. */
const brandVersion = ref('');
const hideBrandImage = ref(false);
const isLoading = ref(false);
let loadPromise = null;

function resolvePublicUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (raw.startsWith('http') || raw.startsWith('data:') || raw.startsWith('/')) return raw;
  if (typeof window === 'undefined') return `/${raw.replace(/^\/+/, '')}`;
  return `${window.location.origin}/${raw.replace(/^\/+/, '')}`;
}

function withBrandVersion(url) {
  if (!url || !brandVersion.value || !brandImageUrl.value || url.startsWith('data:')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(brandVersion.value)}`;
}

function customBrandImage() {
  const url = String(brandImageUrl.value || '').trim();
  if (!url || isDefaultOgImage(url)) return '';
  return url;
}

const headerLogoUrl = computed(() => {
  if (hideBrandImage.value) return '';
  const custom = customBrandImage();
  if (!custom) return '';
  return withBrandVersion(resolvePublicUrl(custom));
});

function syncFaviconFromBrand() {
  if (hideBrandImage.value) {
    applyFavicon('/favicon.ico');
    return;
  }
  const custom = customBrandImage();
  if (!custom) {
    applyFavicon('/favicon.ico');
    return;
  }
  applyFavicon(withBrandVersion(resolvePublicUrl(custom)));
}

function applyBrand(data) {
  headerTitle.value = String(data?.headerTitle || '').trim();
  headerDescription.value = String(data?.headerDescription || '').trim();
  const loadedImage = String(data?.ogImageUrl || '').trim();
  brandImageUrl.value = isDefaultOgImage(loadedImage) ? '' : loadedImage;
  brandVersion.value = String(data?.updatedAt || '').trim();
  hideBrandImage.value = Boolean(data?.hideOgImage);
  syncFaviconFromBrand();
}

async function loadSiteBrand({ force = false } = {}) {
  if (loadPromise && !force) return loadPromise;
  isLoading.value = true;
  loadPromise = (async () => {
    try {
      const data = await fetchSidebarNotice({ force });
      applyBrand(data);
      return data;
    } catch (error) {
      console.error('[useSiteBrand] load failed:', error);
      return null;
    } finally {
      isLoading.value = false;
    }
  })();
  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

function setSiteBrandLocal(partial = {}) {
  if (partial.headerTitle !== undefined) {
    headerTitle.value = String(partial.headerTitle || '').trim();
  }
  if (partial.headerDescription !== undefined) {
    headerDescription.value = String(partial.headerDescription || '').trim();
  }
  if (partial.ogImageUrl !== undefined) {
    const nextImage = String(partial.ogImageUrl || '').trim();
    brandImageUrl.value = isDefaultOgImage(nextImage) ? '' : nextImage;
  }
  if (partial.updatedAt !== undefined) {
    brandVersion.value = String(partial.updatedAt || '').trim();
  }
  if (partial.hideOgImage !== undefined) {
    hideBrandImage.value = Boolean(partial.hideOgImage);
  }
  syncFaviconFromBrand();
}

watch([brandImageUrl, hideBrandImage], () => {
  syncFaviconFromBrand();
});

const siteBrandApi = {
  headerTitle,
  headerDescription,
  brandImageUrl,
  hideBrandImage,
  headerLogoUrl,
  isLoading,
  loadSiteBrand,
  setSiteBrandLocal,
};

export function provideSiteBrand() {
  provide(SITE_BRAND_KEY, siteBrandApi);
  return siteBrandApi;
}

export function useSiteBrand() {
  return inject(SITE_BRAND_KEY, siteBrandApi);
}

// первичная загрузка
loadSiteBrand();
