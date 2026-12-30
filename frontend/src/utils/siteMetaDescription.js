/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Title / meta из API GET /settings/sidebar-notice
 * → domainDescription, ogImageUrl, hideOgImage.
 */

import { fetchSidebarNotice } from '@/services/sidebarNoticeService';
import { buildPageTitle, siteNameFromHeaderTitle } from '@/utils/sitePageTitle';

const DEFAULT_OG_IMAGE = '/og-default.png';

function isDefaultOgImage(url) {
  const value = String(url || '').trim();
  if (!value) return true;
  return value === DEFAULT_OG_IMAGE || value.endsWith('/og-default.png');
}

let cached = null;

function updateOrCreateMeta(name, content, attribute = 'name') {
  let meta = document.querySelector(`meta[${attribute}="${name}"]`);
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute(attribute, name);
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', content);
}

function removeMeta(name, attribute = 'name') {
  const meta = document.querySelector(`meta[${attribute}="${name}"]`);
  if (meta) meta.remove();
}

function applyFavicon(href) {
  const url = String(href || '').trim() || '/favicon.ico';
  const links = document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]');
  if (links.length) {
    links.forEach((link) => {
      link.setAttribute('href', url);
      if (url.endsWith('.png') || url.includes('/uploads/')) {
        link.setAttribute('type', 'image/png');
      } else if (url.endsWith('.ico')) {
        link.setAttribute('type', 'image/x-icon');
      }
    });
    return;
  }
  const link = document.createElement('link');
  link.setAttribute('rel', 'icon');
  link.setAttribute('href', url);
  if (url.endsWith('.png') || url.includes('/uploads/')) {
    link.setAttribute('type', 'image/png');
  }
  document.head.appendChild(link);
}

function resolveOgImage(state) {
  if (state?.hideOgImage) {
    return { url: '', hidden: true };
  }
  const custom = String(state?.ogImageUrl || '').trim();
  if (!custom || isDefaultOgImage(custom)) {
    return { url: '', hidden: false };
  }
  return { url: custom, hidden: false };
}

function hasPageSpecificMeta(pathname) {
  const path = String(pathname || '').replace(/\/+$/, '');
  return path.startsWith('/obyavleniya/')
    || path.startsWith('/content/published/')
    || /^\/store\/[^/]+$/.test(path);
}

function applySiteMeta(state) {
  const custom = String(state?.description || '').trim();
  const headerTitle = String(state?.headerTitle || '').trim();
  const headerDescription = String(state?.headerDescription || '').trim();
  const title = buildPageTitle(headerTitle, headerDescription, custom);
  const siteName = siteNameFromHeaderTitle(headerTitle, custom);
  const og = resolveOgImage(state);
  const preservePageMeta = hasPageSpecificMeta(window.location.pathname);

  if (!preservePageMeta) {
    updateOrCreateMeta('description', custom);
    updateOrCreateMeta('og:description', custom, 'property');
    updateOrCreateMeta('twitter:description', custom);
    updateOrCreateMeta('og:title', title, 'property');
    updateOrCreateMeta('twitter:title', title);
  }
  updateOrCreateMeta('og:site_name', siteName, 'property');

  // Фавикон ставит useSiteBrand — с ?v=, тем же адресом, что у логотипа шапки (иначе файл качается дважды)
  if (!preservePageMeta && (og.hidden || !og.url)) {
    removeMeta('og:image', 'property');
    removeMeta('twitter:image');
    updateOrCreateMeta('twitter:card', 'summary');
  } else if (!preservePageMeta) {
    updateOrCreateMeta('og:image', og.url, 'property');
    updateOrCreateMeta('twitter:image', og.url);
    updateOrCreateMeta('twitter:card', 'summary_large_image');
  }

  if (window.location.pathname === '/' || window.location.pathname === '') {
    document.title = title;
  }

  return custom;
}

export function applySiteMetaDescription(text, extras = {}) {
  const custom = String(text || '').trim();
  cached = {
    description: custom,
    headerTitle: extras.headerTitle !== undefined
      ? String(extras.headerTitle || '').trim()
      : (cached?.headerTitle || ''),
    headerDescription: extras.headerDescription !== undefined
      ? String(extras.headerDescription || '').trim()
      : (cached?.headerDescription || ''),
    isCustom: Boolean(custom),
    ogImageUrl: extras.ogImageUrl !== undefined
      ? String(extras.ogImageUrl || '').trim()
      : (cached?.ogImageUrl || ''),
    hideOgImage: extras.hideOgImage !== undefined
      ? Boolean(extras.hideOgImage)
      : Boolean(cached?.hideOgImage),
  };
  return applySiteMeta(cached);
}

export function applySiteMetaState(state) {
  cached = {
    description: String(state?.description || state?.domainDescription || '').trim(),
    headerTitle: String(state?.headerTitle || '').trim(),
    headerDescription: String(state?.headerDescription || '').trim(),
    isCustom: Boolean(String(state?.description || state?.domainDescription || '').trim()),
    ogImageUrl: String(state?.ogImageUrl || '').trim(),
    hideOgImage: Boolean(state?.hideOgImage),
  };
  return applySiteMeta(cached);
}

export async function loadSiteMetaDescription() {
  if (cached != null) {
    applySiteMeta(cached);
    return cached.description;
  }
  try {
    const data = await fetchSidebarNotice();
    cached = {
      description: String(data?.domainDescription || '').trim(),
      headerTitle: String(data?.headerTitle || '').trim(),
      headerDescription: String(data?.headerDescription || '').trim(),
      isCustom: Boolean(String(data?.domainDescription || '').trim()),
      ogImageUrl: String(data?.ogImageUrl || '').trim(),
      hideOgImage: Boolean(data?.hideOgImage),
    };
  } catch {
    cached = {
      description: '',
      headerTitle: '',
      headerDescription: '',
      isCustom: false,
      ogImageUrl: '',
      hideOgImage: false,
    };
  }
  applySiteMeta(cached);
  return cached.description;
}

export function setCachedSiteMetaDescription(text, extras = {}) {
  return applySiteMetaDescription(text, extras);
}

export { applyFavicon, hasPageSpecificMeta, DEFAULT_OG_IMAGE, isDefaultOgImage };
