/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const FEED_VIEW_STORAGE_KEY = 'blog-feed-view';
const DESKTOP_QUERY = '(min-width: 769px)';

function readFeedView() {
  try {
    return localStorage.getItem(FEED_VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

const feedView = ref(readFeedView());
const isDesktop = ref(
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia(DESKTOP_QUERY).matches
    : true
);
let desktopMql = null;
let desktopListenerCount = 0;

function onDesktopChange(e) {
  isDesktop.value = e.matches;
}

function attachDesktopListener() {
  if (!window.matchMedia || desktopMql) return;
  desktopMql = window.matchMedia(DESKTOP_QUERY);
  isDesktop.value = desktopMql.matches;
  desktopMql.addEventListener('change', onDesktopChange);
}

function detachDesktopListener() {
  desktopMql?.removeEventListener('change', onDesktopChange);
  desktopMql = null;
}

/** Вид ленты (список / плитка) на десктопе. */
export function useBlogFeedView() {
  const canToggleView = computed(() => isDesktop.value);

  function setFeedView(view) {
    feedView.value = view === 'list' ? 'list' : 'grid';
    try {
      localStorage.setItem(FEED_VIEW_STORAGE_KEY, feedView.value);
    } catch {
      /* ignore */
    }
  }

  onMounted(() => {
    desktopListenerCount += 1;
    if (desktopListenerCount === 1) attachDesktopListener();
  });

  onBeforeUnmount(() => {
    desktopListenerCount -= 1;
    if (desktopListenerCount <= 0) {
      desktopListenerCount = 0;
      detachDesktopListener();
    }
  });

  return { feedView, setFeedView, canToggleView, isDesktop };
}
