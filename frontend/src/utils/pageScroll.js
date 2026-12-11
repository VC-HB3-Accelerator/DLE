/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Прокрутка страницы: на телефоне и обычных страницах листается колонка .main-content (BaseLayout),
 * на компьютере со страницами documentScroll — окно. Роутер сам умеет только окно.
 */

export function pageScroller() {
  if (typeof document === 'undefined') return null;
  const el = document.querySelector('.main-content');
  return el && /auto|scroll/.test(getComputedStyle(el).overflowY) ? el : null;
}

export function pageScrollTop() {
  const el = pageScroller();
  return el ? el.scrollTop : window.scrollY;
}

export function pageMaxScrollTop() {
  const el = pageScroller();
  return el ? el.scrollHeight - el.clientHeight : document.documentElement.scrollHeight - window.innerHeight;
}

export function scrollPageTo(top = 0) {
  const el = pageScroller();
  if (el) el.scrollTop = top;
  window.scrollTo(0, el ? 0 : top);
}
