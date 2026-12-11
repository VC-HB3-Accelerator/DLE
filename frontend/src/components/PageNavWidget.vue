<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  
  This software is proprietary and confidential.
  Unauthorized copying, modification, or distribution is prohibited.
  
  For licensing inquiries: info@hb3-accelerator.com
  Website: https://hb3-accelerator.com
  GitHub: https://github.com/VC-HB3-Accelerator
-->

<template>
  <div
    v-if="visible"
    ref="widgetEl"
    class="page-nav-widget"
    :class="{
      'page-nav-widget--shifted': sidebarOpen,
      'page-nav-widget--dragging': dragging,
    }"
    :style="widgetStyle"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @click.capture="onClickCapture"
  >
    <button
      v-if="showTop"
      type="button"
      class="page-nav-widget__btn"
      :aria-label="topLabel"
      :title="topLabel"
      @click="scrollToTop"
    >
      <UiGlyph name="arrow-up" :size="22" />
    </button>
    <button
      v-if="showClose"
      type="button"
      class="page-nav-widget__btn"
      :aria-label="backLabel"
      :title="backLabel"
      @click="closePage"
    >
      <UiGlyph name="arrow-left" :size="22" />
    </button>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { usePageClose } from '../composables/usePageClose';
import { getFromStorage, setToStorage } from '../utils/storage';
import UiGlyph from './UiGlyph.vue';

const props = defineProps({
  /** Колонка .main-content: на mobile и обычных страницах крутится она, а не окно */
  scrollContainer: { default: null },
  sidebarOpen: { type: Boolean, default: false },
});

const MOBILE_QUERY = '(max-width: 768px)';
const CHAT_INPUT_SELECTOR = '.chat-container .chat-input';
const CHAT_GAP = 12;
/** Высота зоны виджета у нижнего края: поле чата выше неё виджет не перекрывает */
const WIDGET_ZONE = 140;
const POS_STORAGE_KEY = 'page-nav-widget-pos';
/** Сдвиг меньше порога — обычное нажатие кнопки, больше — перетаскивание */
const DRAG_THRESHOLD = 6;
const EDGE_MARGIN = 4;
const CLICK_SUPPRESS_MS = 400;

const { t } = useI18n();
const route = useRoute();
const { showClose, closePage } = usePageClose();

const backLabel = computed(() => t('common.back'));
const topLabel = computed(() => t('common.scrollTop'));

const showTop = ref(false);
const chatLift = ref(0);
const isMobile = ref(false);

const visible = computed(() => {
  if (props.sidebarOpen && isMobile.value) return false;
  return showClose.value || showTop.value;
});

const widgetEl = ref(null);
const viewport = ref({ w: 0, h: 0 });
const widgetSize = ref({ w: 48, h: 48 });
/** Своё место пользователя в долях экрана: x — левый край, b — нижний отступ */
const savedPos = ref(readSavedPos());
const dragging = ref(false);
const dragPx = ref(null);

function readSavedPos() {
  const raw = getFromStorage(POS_STORAGE_KEY);
  if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.b)) return { x: raw.x, b: raw.b };
  return null;
}

function clampPx(left, bottom) {
  const { w: vw, h: vh } = viewport.value;
  const { w, h } = widgetSize.value;
  return {
    left: Math.min(Math.max(left, EDGE_MARGIN), Math.max(EDGE_MARGIN, vw - w - EDGE_MARGIN)),
    bottom: Math.min(Math.max(bottom, EDGE_MARGIN), Math.max(EDGE_MARGIN, vh - h - EDGE_MARGIN)),
  };
}

const widgetStyle = computed(() => {
  let px = dragPx.value;
  if (!px && savedPos.value && viewport.value.w) {
    px = clampPx(savedPos.value.x * viewport.value.w, savedPos.value.b * viewport.value.h);
  }
  if (!px) return { '--page-nav-lift': `${chatLift.value}px` };
  return { left: `${px.left}px`, bottom: `${px.bottom}px`, right: 'auto' };
});

let dragStart = null;
let suppressClickUntil = 0;

function measureWidget() {
  const el = widgetEl.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  widgetSize.value = { w: rect.width, h: rect.height };
  return rect;
}

function onPointerDown(e) {
  if (e.button !== undefined && e.button !== 0) return;
  const rect = measureWidget();
  if (!rect) return;
  dragStart = {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    left: rect.left,
    bottom: window.innerHeight - rect.bottom,
  };
}

function onPointerMove(e) {
  if (!dragStart || e.pointerId !== dragStart.id) return;
  const dx = e.clientX - dragStart.x;
  const dy = e.clientY - dragStart.y;
  if (!dragging.value) {
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    dragging.value = true;
    /* Захват только после порога: иначе click уйдёт контейнеру, а не кнопке */
    widgetEl.value?.setPointerCapture?.(e.pointerId);
  }
  e.preventDefault();
  dragPx.value = clampPx(dragStart.left + dx, dragStart.bottom - dy);
}

function onPointerUp(e) {
  if (!dragStart || e.pointerId !== dragStart.id) return;
  if (dragging.value && dragPx.value) {
    const { w: vw, h: vh } = viewport.value;
    const pos = { x: dragPx.value.left / vw, b: dragPx.value.bottom / vh };
    savedPos.value = pos;
    setToStorage(POS_STORAGE_KEY, pos);
    suppressClickUntil = performance.now() + CLICK_SUPPRESS_MS;
    widgetEl.value?.releasePointerCapture?.(e.pointerId);
  }
  dragging.value = false;
  dragPx.value = null;
  dragStart = null;
}

function onClickCapture(e) {
  if (performance.now() < suppressClickUntil) {
    e.preventDefault();
    e.stopPropagation();
  }
}

let mql = null;
let rafId = 0;
let chatObserver = null;
let observedInput = null;
let routeTimer = null;

/** Последний крупный прокручиваемый блок страницы (например .blog-page на mobile) */
let pageScroller = null;

function isPageScroller(el) {
  if (!(el instanceof Element) || el === props.scrollContainer) return false;
  if (el.closest('.chat-container')) return false;
  return el.clientHeight >= window.innerHeight * 0.4;
}

function onScroll(e) {
  if (isPageScroller(e.target)) pageScroller = e.target;
  scheduleUpdate();
}

function currentScroll() {
  const win = window.scrollY || document.documentElement.scrollTop || 0;
  const inner = props.scrollContainer?.scrollTop || 0;
  const own = pageScroller?.isConnected ? pageScroller.scrollTop : 0;
  return Math.max(win, inner, own);
}

function observeChatInput(input) {
  if (input === observedInput) return;
  chatObserver?.disconnect();
  observedInput = input;
  if (input && typeof ResizeObserver !== 'undefined') {
    chatObserver = chatObserver || new ResizeObserver(scheduleUpdate);
    chatObserver.observe(input);
  }
}

function measureChatLift() {
  const input = document.querySelector(CHAT_INPUT_SELECTOR);
  observeChatInput(input);
  if (!input || !input.getClientRects().length) return 0;
  const rect = input.getBoundingClientRect();
  const vh = window.innerHeight;
  if (rect.top >= vh || rect.bottom < vh - WIDGET_ZONE) return 0;
  return Math.max(0, Math.round(vh - rect.top + CHAT_GAP));
}

function update() {
  rafId = 0;
  viewport.value = { w: window.innerWidth, h: window.innerHeight };
  showTop.value = currentScroll() > window.innerHeight;
  chatLift.value = measureChatLift();
  measureWidget();
}

function scheduleUpdate() {
  if (rafId) return;
  rafId = requestAnimationFrame(update);
}

function onMediaChange() {
  isMobile.value = Boolean(mql?.matches);
  scheduleUpdate();
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' });
  props.scrollContainer?.scrollTo?.({ top: 0, behavior: 'smooth' });
  if (pageScroller?.isConnected) pageScroller.scrollTo({ top: 0, behavior: 'smooth' });
}

watch([showTop, showClose, visible], () => nextTick(measureWidget));

watch(
  () => route.fullPath,
  () => {
    if (!pageScroller?.isConnected) pageScroller = null;
    nextTick(scheduleUpdate);
    clearTimeout(routeTimer);
    routeTimer = setTimeout(scheduleUpdate, 400);
  },
);

onMounted(() => {
  mql = window.matchMedia(MOBILE_QUERY);
  isMobile.value = mql.matches;
  mql.addEventListener('change', onMediaChange);
  /* capture: scroll не всплывает, а крутиться может окно, .main-content или лента чата */
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('resize', scheduleUpdate, { passive: true });
  scheduleUpdate();
});

onBeforeUnmount(() => {
  mql?.removeEventListener('change', onMediaChange);
  document.removeEventListener('scroll', onScroll, { capture: true });
  pageScroller = null;
  window.removeEventListener('resize', scheduleUpdate);
  if (rafId) cancelAnimationFrame(rafId);
  clearTimeout(routeTimer);
  chatObserver?.disconnect();
  chatObserver = null;
  observedInput = null;
});
</script>

<style scoped>
.page-nav-widget {
  --page-nav-base: 20px;
  position: fixed;
  right: max(20px, env(safe-area-inset-right, 0px));
  bottom: calc(var(--page-nav-base) + env(safe-area-inset-bottom, 0px) + var(--page-nav-lift, 0px));
  z-index: 900;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: bottom 0.15s ease, right 0.2s ease;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

.page-nav-widget--dragging {
  transition: none;
}

.page-nav-widget--dragging .page-nav-widget__btn {
  cursor: grabbing;
  transform: scale(1.06);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.28);
}

.page-nav-widget__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  margin: 0;
  padding: 0;
  border: 1px solid #000;
  border-radius: 50%;
  background: var(--color-brand-yellow);
  color: #000;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
  cursor: pointer;
  box-sizing: border-box;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.page-nav-widget__btn:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.24);
}

.page-nav-widget__btn:focus-visible {
  outline: 2px solid #000;
  outline-offset: 2px;
}

@media (min-width: 769px) {
  .page-nav-widget--shifted {
    right: calc(var(--sidebar-panel-width-narrow) + 20px);
  }
}

@media (min-width: 1200px) {
  .page-nav-widget--shifted {
    right: calc(var(--sidebar-panel-width) + 20px);
  }
}

@media (max-width: 768px) {
  .page-nav-widget {
    --page-nav-base: 16px;
    right: max(12px, env(safe-area-inset-right, 0px));
    gap: 8px;
  }
}
</style>
