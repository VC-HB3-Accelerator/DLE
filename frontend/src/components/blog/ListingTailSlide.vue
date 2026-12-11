<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Слайд хвоста карусели объявления: text/image из about (settings.info_slides).
  Визуально как слайд «О компании» (тёмный фон 4:3). Клик по ссылке не листает карусель.
-->
<template>
  <div class="listing-tail-slide" :class="{ 'listing-tail-slide--portrait': portrait }">
    <img
      v-if="slide?.type === 'image' && portrait"
      class="listing-tail-slide__backdrop"
      :src="slide.url"
      alt=""
      aria-hidden="true"
      draggable="false"
    />
    <img
      v-if="slide?.type === 'image'"
      class="listing-tail-slide__image"
      :class="{
        'listing-tail-slide__image--rail-inset': insetRail,
        'listing-tail-slide__image--portrait': portrait,
      }"
      :src="slide.url"
      :alt="slide.alt || ''"
      draggable="false"
    />
    <div v-else-if="slide?.type === 'text'" class="listing-tail-slide__body">
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="listing-tail-slide__html" v-html="safeHtml" @click="onHtmlClick" />
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { sanitizeCmsHtml } from '@/utils/sanitizeCmsHtml';

const props = defineProps({
  /** { type: 'text', html } | { type: 'image', url, alt } */
  slide: {
    type: Object,
    required: true,
  },
  /** Справа столбик BlogMediaRail — не обрезать картинку */
  insetRail: {
    type: Boolean,
    default: false,
  },
  /** Вертикальная карточка ленты: хвост должен заполнять 9:16 кадр фоном, а не чёрными полями. */
  portrait: {
    type: Boolean,
    default: false,
  },
});

const safeHtml = computed(() => sanitizeCmsHtml(String(props.slide?.html || '')));

function onHtmlClick(e) {
  if (e.target?.closest?.('a, button')) e.stopPropagation();
}
</script>

<style scoped>
.listing-tail-slide {
  container-type: inline-size;
  position: absolute;
  inset: 0;
  background: linear-gradient(135deg, #1f2937 0%, #111827 100%);
  color: #fff;
  -webkit-font-smoothing: antialiased;
}

.listing-tail-slide--portrait {
  overflow: hidden;
  background: #111;
}

.listing-tail-slide__backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: blur(24px);
  opacity: 0.5;
  transform: scale(1.08);
}

.listing-tail-slide__image {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #111;
}

.listing-tail-slide__image--portrait {
  z-index: 1;
  background: transparent;
}

.listing-tail-slide__image--rail-inset {
  box-sizing: border-box;
  padding-right: 68px;
}

.listing-tail-slide__body {
  box-sizing: border-box;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: safe center;
  gap: 0.55em;
  padding: 6% 68px 9% 7%;
  overflow-y: auto;
  font-size: clamp(12px, 2.55cqw, 15px);
  line-height: 1.45;
  text-align: left;
}

.listing-tail-slide__html {
  display: flex;
  flex-direction: column;
  gap: 0.55em;
  color: rgba(255, 255, 255, 0.92);
}

.listing-tail-slide__html :deep(h1),
.listing-tail-slide__html :deep(h2),
.listing-tail-slide__html :deep(h3) {
  margin: 0;
  font-size: 1.25em;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.01em;
  color: #fff;
}

.listing-tail-slide__html :deep(h3) {
  font-size: 1.1em;
}

.listing-tail-slide__html :deep(p),
.listing-tail-slide__html :deep(ul),
.listing-tail-slide__html :deep(ol) {
  margin: 0;
}

.listing-tail-slide__html :deep(ul),
.listing-tail-slide__html :deep(ol) {
  padding-left: 1.25em;
}

.listing-tail-slide__html :deep(li + li) {
  margin-top: 0.35em;
}

.listing-tail-slide__html :deep(li p) {
  margin: 0;
}

.listing-tail-slide__html :deep(strong) {
  font-weight: 700;
  color: #fff;
}

.listing-tail-slide__html :deep(a) {
  color: #fff;
  text-decoration: underline;
}

.listing-tail-slide__html :deep(p > a:only-child) {
  display: inline-flex;
  align-items: center;
  margin-top: 0.25em;
  padding: 0.5em 1em;
  border-radius: var(--radius-md, 6px);
  background: var(--color-primary, #2563eb);
  font-size: 0.95em;
  font-weight: 600;
  text-decoration: none;
}

.listing-tail-slide__html :deep(img) {
  max-width: 100%;
  max-height: 40%;
  border-radius: var(--radius-md, 6px);
}
</style>
