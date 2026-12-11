<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Карусель: свайп на мобилке; клик/тап по фото: левые 30% — назад, правые 30% — вперёд (по кругу),
  центр — событие open (лента открывает карточку). Без стрелок.
  prop autoplay (мс) — автосмена фото, пока карточка на экране; пауза под курсором, при касании,
  на скрытой вкладке и при «уменьшить движение»; видео не пролистывается.
  prop tailSlides — слайды после фото/видео (text/image из about); автосмена на них не заходит.
-->
<template>
  <div
    v-if="slides.length"
    ref="rootEl"
    class="listing-carousel"
    :class="{
      'listing-carousel--portrait': portrait,
      'listing-carousel--fullscreen-open': isFullscreen,
      'listing-carousel--tail': current?.type === 'tail',
    }"
    @click.stop
    @touchstart.passive="onTouchStart"
    @touchend.passive="onTouchEnd($event); scheduleAutoplay()"
    @pointerenter="onPointerHover($event, true)"
    @pointerleave="onPointerHover($event, false)"
  >
    <div
      class="listing-carousel__viewport"
      :class="hoverZoneClass"
      @click="onViewportClick"
      @mousemove="onViewportMove"
      @mouseleave="hoverZone = ''"
    >
      <img
        v-if="portrait && current.type === 'image'"
        :key="`bg-${current.url}`"
        :src="backdropSrc"
        alt=""
        aria-hidden="true"
        class="listing-carousel__backdrop"
        draggable="false"
        decoding="async"
      >
      <picture v-if="current.type === 'image'" :key="current.url" class="listing-carousel__picture">
        <source v-if="currentSrcset" type="image/webp" :srcset="currentSrcset" :sizes="effectiveSizes">
        <img
          :src="displayImageSrc"
          :alt="alt"
          class="listing-carousel__media"
          draggable="false"
          :loading="firstEager ? 'eager' : 'lazy'"
          :fetchpriority="firstEager ? 'high' : undefined"
          decoding="async"
        >
      </picture>
      <video
        v-else-if="current.type === 'video' && !isFullscreen"
        :key="current.url"
        :src="absUrl(current.url)"
        class="listing-carousel__media"
        controls
        playsinline
        preload="metadata"
        @click.stop
      />
      <ListingTailSlide
        v-else-if="current.type === 'tail'"
        :slide="current.slide"
        :inset-rail="insetTailForRail && !portrait"
        :portrait="portrait"
      />
      <img
        v-if="showOverlayWm"
        :src="watermarkUrl"
        alt=""
        class="listing-carousel__wm"
        draggable="false"
      >
    </div>

    <div
      v-if="slides.length > 1"
      class="listing-carousel__dots"
      :class="{ 'listing-carousel__dots--rail-inset': insetTailForRail && current.type === 'tail' }"
    >
      <button
        v-for="(slide, idx) in slides"
        :key="`${idx}-${slide.url}`"
        type="button"
        class="listing-carousel__dot"
        :class="{ 'listing-carousel__dot--active': idx === index }"
        :aria-label="t('content.listingGallery.carouselSlide', { n: idx + 1 })"
        :aria-current="idx === index ? 'true' : undefined"
        @click.stop="index = idx"
      />
    </div>

    <Teleport to="body">
      <div
        v-if="isFullscreen"
        class="listing-carousel-fullscreen"
        role="dialog"
        aria-modal="true"
        :aria-label="alt || t('blog.mediaRail.expand')"
        @click.self="closeFullscreen"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <button
          type="button"
          class="listing-carousel-fullscreen__close"
          :title="t('blog.mediaRail.close')"
          :aria-label="t('blog.mediaRail.close')"
          @click.stop="closeFullscreen"
        >
          <BlogGlyph name="close" :size="22" />
        </button>

        <div
          id="listing-carousel-fullscreen-rail"
          class="listing-carousel-fullscreen__rail"
          @click.stop
        />

        <div
          class="listing-carousel-fullscreen__stage"
          :class="hoverZoneClass"
          @click="onFullscreenStageClick"
          @mousemove="onViewportMove"
          @mouseleave="hoverZone = ''"
        >
          <picture v-if="current.type === 'image'" :key="`fs-${current.url}`" class="listing-carousel-fullscreen__picture">
            <source v-if="currentSrcset" type="image/webp" :srcset="currentSrcset" sizes="100vw">
            <img
              :src="absUrl(current.url)"
              :alt="alt"
              class="listing-carousel-fullscreen__media"
              draggable="false"
              decoding="async"
            >
          </picture>
          <video
            v-else-if="current.type === 'video'"
            :key="`fs-${current.url}`"
            :src="absUrl(current.url)"
            class="listing-carousel-fullscreen__media"
            controls
            playsinline
            preload="metadata"
            @click.stop
          />
          <!-- Ссылки хвоста ведут со страницы — окно закрываем до их обработчика -->
          <div
            v-else-if="current.type === 'tail'"
            class="listing-carousel-fullscreen__info"
            @click.capture="onTailClick"
          >
            <ListingTailSlide :slide="current.slide" />
          </div>
          <img
            v-if="showOverlayWm"
            :src="watermarkUrl"
            alt=""
            class="listing-carousel__wm"
            draggable="false"
          >
        </div>

        <div v-if="slides.length > 1" class="listing-carousel-fullscreen__dots" @click.stop>
          <button
            v-for="(slide, idx) in slides"
            :key="`fs-dot-${idx}-${slide.url}`"
            type="button"
            class="listing-carousel__dot"
            :class="{ 'listing-carousel__dot--active': idx === index }"
            :aria-label="t('content.listingGallery.carouselSlide', { n: idx + 1 })"
            :aria-current="idx === index ? 'true' : undefined"
            @click.stop="index = idx"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useSiteBrand } from '@/composables/useSiteBrand';
import BlogGlyph from './BlogGlyph.vue';
import ListingTailSlide from './ListingTailSlide.vue';
import { listingVariantUrl } from '@/utils/cmsMediaUrl';

const props = defineProps({
  media: {
    type: Object,
    default: null,
  },
  photos: {
    type: Array,
    default: null,
  },
  video: {
    type: String,
    default: null,
  },
  alt: {
    type: String,
    default: '',
  },
  /** Клик по центру фото открывает карточку (лента); иначе центр ничего не делает. */
  openOnCenter: {
    type: Boolean,
    default: false,
  },
  /** Интервал автосмены фото, мс; 0 — без автосмены. */
  autoplay: {
    type: Number,
    default: 0,
  },
  /** Карусель в первом экране (страница объявления): первое фото без отложенной загрузки. */
  eager: {
    type: Boolean,
    default: false,
  },
  /** Первое фото ленты: не тянуть 1200w на Retina (LCP 480). 0 — обычный srcset. */
  lcpMaxWidth: {
    type: Number,
    default: 0,
  },
  /** Ширина карусели на странице — по ней браузер выбирает размер из srcset. */
  sizes: {
    type: String,
    default: '(max-width: 840px) 100vw, 800px',
  },
  /** Вертикальная плитка: фото целиком (contain), поля — размытой копией фото. */
  portrait: {
    type: Boolean,
    default: false,
  },
  /** Слайды хвоста после фото/видео: { type:'text', html } | { type:'image', url, alt }. */
  tailSlides: {
    type: Array,
    default: () => [],
  },
  /** Картинки хвоста и точки не заезжают под BlogMediaRail */
  insetTailForRail: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(['open']);

const SIDE_ZONE = 0.3;
/** Как VARIANT_WIDTHS в backend/services/mediaWatermarkService.js: другие ширины сервер не отдаёт. */
const VARIANT_WIDTHS = [480, 800, 1200];

const { t } = useI18n();
const hoverZone = ref('');
const { headerLogoUrl, hideBrandImage } = useSiteBrand();
const index = ref(0);
const touchStartX = ref(null);
const touchStartY = ref(null);
const suppressClick = ref(false);

const watermarkUrl = computed(() => {
  if (hideBrandImage?.value) return '';
  return headerLogoUrl?.value || '';
});

const slides = computed(() => {
  const photos = Array.isArray(props.media?.photos)
    ? props.media.photos
    : (Array.isArray(props.photos) ? props.photos : []);
  const video = props.media?.video ?? props.video ?? null;
  const out = [];
  for (const url of photos) {
    if (url) out.push({ type: 'image', url: String(url) });
  }
  if (video) out.push({ type: 'video', url: String(video) });
  if (out.length) {
    (Array.isArray(props.tailSlides) ? props.tailSlides : []).forEach((slide, i) => {
      if (!slide || typeof slide !== 'object') return;
      if (slide.type === 'image' && slide.url) {
        out.push({
          type: 'tail',
          url: `tail-image:${i}:${slide.url}`,
          slide: { type: 'image', url: String(slide.url), alt: String(slide.alt || '') },
        });
      } else if (slide.type === 'text' && slide.html) {
        out.push({
          type: 'tail',
          url: `tail-text:${i}`,
          slide: { type: 'text', html: String(slide.html) },
        });
      }
    });
  }
  return out;
});

const current = computed(() => slides.value[index.value] || slides.value[0] || null);
const canAdvance = computed(() => slides.value.length > 1);
const firstEager = computed(() => props.eager && index.value === 0);
const lcpThumb = computed(
  () => firstEager.value && props.lcpMaxWidth > 0 && VARIANT_WIDTHS.includes(props.lcpMaxWidth)
);
const effectiveSizes = computed(() =>
  lcpThumb.value ? `${props.lcpMaxWidth}px` : props.sizes
);

const displayImageSrc = computed(() => {
  const raw = current.value?.type === 'image' ? current.value.url : '';
  if (!raw) return '';
  const url = absUrl(raw);
  return lcpThumb.value ? listingVariantUrl(url, props.lcpMaxWidth) : url;
});

const backdropSrc = computed(() => {
  const raw = current.value?.type === 'image' ? current.value.url : '';
  return raw ? listingVariantUrl(absUrl(raw), 480) : '';
});

/** Уменьшенные WebP только у фото из медиатеки (/v/<id>); у остальных — исходный файл. */
const currentSrcset = computed(() => {
  const url = current.value?.type === 'image' ? absUrl(current.value.url) : '';
  if (!/\/v\/[A-Za-z0-9_-]+/.test(url)) return '';
  /* ?wm=1: только JPEG src — webp srcset провоцирует cold sharp на каждом слайде */
  if (/[?&]wm=/.test(url)) return '';
  const sep = url.includes('?') ? '&' : '?';
  if (lcpThumb.value) {
    const v = listingVariantUrl(url, props.lcpMaxWidth);
    return `${v} ${props.lcpMaxWidth}w`;
  }
  return VARIANT_WIDTHS.map((w) => `${url}${sep}w=${w}&fm=webp ${w}w`).join(', ');
});

/** Видео и картинки без ?wm=1 (svg/uploads) — оверлей; JPEG /v/?wm=1 уже вшит на сервере. */
const showOverlayWm = computed(() => {
  if (!watermarkUrl.value || !current.value) return false;
  if (current.value.type === 'video') return true;
  if (current.value.type !== 'image') return false;
  return !/[?&]wm=/.test(String(current.value.url || ''));
});

watch(slides, (list) => {
  if (index.value >= list.length) index.value = Math.max(0, list.length - 1);
}, { deep: true });

function absUrl(url) {
  if (!url) return '';
  if (String(url).startsWith('http') || String(url).startsWith('data:') || String(url).startsWith('blob:')) {
    return url;
  }
  if (typeof window === 'undefined') return url;
  return `${window.location.origin}${String(url).startsWith('/') ? '' : '/'}${url}`;
}

function prev() {
  const n = slides.value.length;
  if (n < 2) return;
  index.value = (index.value - 1 + n) % n;
}

function next() {
  const n = slides.value.length;
  if (n < 2) return;
  index.value = (index.value + 1) % n;
}

/** prev | next | center по позиции курсора; одно фото — всегда center. */
function zoneAt(e) {
  if (!canAdvance.value) return 'center';
  const rect = e.currentTarget?.getBoundingClientRect?.();
  if (!rect || !rect.width) return 'center';
  const x = (e.clientX - rect.left) / rect.width;
  if (x < SIDE_ZONE) return 'prev';
  if (x > 1 - SIDE_ZONE) return 'next';
  return 'center';
}

const hoverZoneClass = computed(() => {
  if (!current.value || current.value.type === 'video') return '';
  if (hoverZone.value === 'prev') return 'listing-carousel__viewport--prev';
  if (hoverZone.value === 'next') return 'listing-carousel__viewport--next';
  if (hoverZone.value === 'center' && props.openOnCenter) return 'listing-carousel__viewport--open';
  return '';
});

function onViewportMove(e) {
  hoverZone.value = zoneAt(e);
}

function onViewportClick(e) {
  if (suppressClick.value) {
    suppressClick.value = false;
    return;
  }
  if (!current.value || current.value.type === 'video') return;
  const zone = zoneAt(e);
  if (zone === 'prev') prev();
  else if (zone === 'next') next();
  else if (props.openOnCenter) emit('open');
}

function onTouchStart(e) {
  stopAutoplay();
  const t0 = e.changedTouches?.[0] || e.touches?.[0];
  if (!t0) return;
  touchStartX.value = t0.clientX;
  touchStartY.value = t0.clientY;
}

function onTouchEnd(e) {
  if (touchStartX.value == null || !canAdvance.value) {
    touchStartX.value = null;
    touchStartY.value = null;
    return;
  }
  const t0 = e.changedTouches?.[0];
  if (!t0) return;
  const dx = t0.clientX - touchStartX.value;
  const dy = t0.clientY - touchStartY.value;
  touchStartX.value = null;
  touchStartY.value = null;

  // Горизонтальный свайп сильнее вертикального
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
  suppressClick.value = true;
  if (dx < 0) next(); // влево → следующее
  else prev(); // вправо → предыдущее
}

/* Автосмена: только фото, только видимая карточка; следующее фото грузится заранее */
const rootEl = ref(null);
const inView = ref(false);
const hovered = ref(false);
const pageHidden = ref(false);
const reducedMotion = ref(false);
const isFullscreen = ref(false);
const preloaded = new Set();
let autoplayTimer = null;
let observer = null;
let fullscreenSourceEl = null;

function openFullscreen() {
  if (slides.value.length) isFullscreen.value = true;
}

function closeFullscreen() {
  isFullscreen.value = false;
}

function onFullscreenStageClick(e) {
  if (suppressClick.value) {
    suppressClick.value = false;
    return;
  }
  if (!current.value || current.value.type === 'video') return;
  const zone = zoneAt(e);
  if (zone === 'prev') prev();
  else if (zone === 'next') next();
}

function onTailClick(e) {
  if (e.target?.closest?.('a, button')) closeFullscreen();
}

function onFullscreenKeydown(e) {
  if (e.key === 'Escape') closeFullscreen();
  else if (e.key === 'ArrowLeft') prev();
  else if (e.key === 'ArrowRight') next();
  else return;
  e.preventDefault();
}

function markFullscreenSource(on) {
  if (on) {
    fullscreenSourceEl = rootEl.value?.closest?.('.blog-feed-card__media-wrap, .article-media-wrap') || null;
    fullscreenSourceEl?.classList.add('is-carousel-fullscreen-source');
  } else {
    fullscreenSourceEl?.classList.remove('is-carousel-fullscreen-source');
    fullscreenSourceEl = null;
  }
}

function setFullscreenListeners(on) {
  if (typeof window === 'undefined') return;
  if (on) {
    window.addEventListener('keydown', onFullscreenKeydown);
    document.body.classList.add('listing-carousel-fullscreen-open');
    markFullscreenSource(true);
    document.body.style.overflow = 'hidden';
  } else {
    window.removeEventListener('keydown', onFullscreenKeydown);
    document.body.classList.remove('listing-carousel-fullscreen-open');
    markFullscreenSource(false);
    document.body.style.overflow = '';
  }
}

watch(isFullscreen, setFullscreenListeners);
/* Другое объявление в том же компоненте — окно прежнего не оставляем */
watch(() => [props.media, props.photos, props.video], closeFullscreen);

defineExpose({ openFullscreen, closeFullscreen });

const imageIndexes = computed(() => slides.value.flatMap((s, i) => (s.type === 'image' ? [i] : [])));

const autoplayActive = computed(() => props.autoplay > 0 && !reducedMotion.value
  && !isFullscreen.value
  && imageIndexes.value.length > 1 && current.value?.type === 'image'
  && inView.value && !hovered.value && !pageHidden.value);

function nextImageIndex() {
  const list = imageIndexes.value;
  return list[(list.indexOf(index.value) + 1) % list.length];
}

function preload(url) {
  const src = absUrl(url);
  if (!src || preloaded.has(src)) return;
  preloaded.add(src);
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
}

function stopAutoplay() {
  clearTimeout(autoplayTimer);
  autoplayTimer = null;
}

function scheduleAutoplay() {
  stopAutoplay();
  if (!autoplayActive.value) return;
  const target = nextImageIndex();
  preload(slides.value[target]?.url);
  autoplayTimer = setTimeout(() => {
    index.value = target;
  }, props.autoplay);
}

watch([autoplayActive, index, slides], scheduleAutoplay);

function onPointerHover(e, on) {
  if (e.pointerType === 'mouse') hovered.value = on;
}

function onVisibilityChange() {
  pageHidden.value = document.hidden;
}

watch(rootEl, (el) => {
  observer?.disconnect();
  observer = null;
  inView.value = false;
  if (!el || props.autoplay <= 0 || typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver(([entry]) => {
    inView.value = entry.isIntersecting;
  }, { threshold: 0.6 });
  observer.observe(el);
});

onMounted(() => {
  if (props.autoplay <= 0) return;
  reducedMotion.value = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  pageHidden.value = document.hidden;
  document.addEventListener('visibilitychange', onVisibilityChange);
});

onBeforeUnmount(() => {
  stopAutoplay();
  observer?.disconnect();
  observer = null;
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (isFullscreen.value) setFullscreenListeners(false);
});
</script>

<style scoped>
.listing-carousel {
  position: relative;
  width: 100%;
  background: #111;
  overflow: hidden;
  touch-action: pan-y;
  user-select: none;
}

.listing-carousel__viewport {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  display: flex;
  align-items: center;
  justify-content: center;
}

.listing-carousel--portrait .listing-carousel__viewport {
  aspect-ratio: 9 / 16;
}

.listing-carousel__viewport--prev {
  cursor: w-resize;
}

.listing-carousel__viewport--next {
  cursor: e-resize;
}

.listing-carousel__viewport--open {
  cursor: pointer;
}

.listing-carousel__picture {
  display: block;
  width: 100%;
  height: 100%;
}

.listing-carousel__media {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  pointer-events: none;
}

.listing-carousel__viewport video.listing-carousel__media {
  pointer-events: auto;
}

.listing-carousel__backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: blur(18px) brightness(0.8);
  transform: scale(1.15);
  pointer-events: none;
}

.listing-carousel--portrait .listing-carousel__picture {
  position: relative;
}

.listing-carousel--portrait .listing-carousel__media {
  object-fit: contain;
}

.listing-carousel__wm {
  position: absolute;
  left: 50%;
  top: 50%;
  right: auto;
  bottom: auto;
  transform: translate(-50%, -50%);
  width: 20%;
  max-width: 120px;
  min-width: 48px;
  height: auto;
  opacity: 0.02;
  pointer-events: none;
  z-index: 3;
  object-fit: contain;
}

.listing-carousel__dots {
  position: absolute;
  left: 50%;
  bottom: 8px;
  display: flex;
  gap: 2px;
  justify-content: center;
  max-width: calc(100% - 24px);
  padding: 3px 6px;
  box-sizing: border-box;
  border-radius: 999px;
  background: rgba(17, 24, 39, 0.28);
  backdrop-filter: blur(6px);
  overflow: hidden;
  transform: translateX(-50%);
  z-index: 2;
}

.listing-carousel__dots--rail-inset {
  max-width: calc(100% - 92px);
  transform: translateX(calc(-50% - 34px));
}

.listing-carousel__dots .listing-carousel__dot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 9px;
  height: 12px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.listing-carousel__dots .listing-carousel__dot::before {
  content: '';
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.5);
}

.listing-carousel__dots .listing-carousel__dot--active::before {
  width: 6px;
  height: 6px;
  background: #fff;
}

.listing-carousel-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 10060;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 20px;
  box-sizing: border-box;
  background: rgba(10, 12, 16, 0.94);
  user-select: none;
  touch-action: pan-y;
}

.listing-carousel-fullscreen__close {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 42px;
  height: 42px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 50%;
  background: rgba(17, 17, 17, 0.75);
  color: #fff;
  cursor: pointer;
}

.listing-carousel-fullscreen__close:hover {
  background: rgba(255, 255, 255, 0.16);
}

.listing-carousel-fullscreen__rail {
  position: fixed;
  top: 50%;
  right: max(18px, env(safe-area-inset-right, 0px));
  z-index: 4;
  pointer-events: none;
  transform: translateY(-50%);
}

.listing-carousel-fullscreen__stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: min(1200px, 100%);
  height: min(86vh, 900px);
  overflow: hidden;
  border-radius: var(--radius-lg, 8px);
  background: #111;
}

.listing-carousel-fullscreen__picture {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.listing-carousel-fullscreen__media {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.listing-carousel-fullscreen__info {
  position: relative;
  width: min(880px, 100%);
  max-height: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  border-radius: var(--radius-lg, 8px);
}

.listing-carousel-fullscreen__dots {
  display: flex;
  justify-content: center;
  margin-top: 10px;
}

.listing-carousel-fullscreen__dots .listing-carousel__dot {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.listing-carousel-fullscreen__dots .listing-carousel__dot::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.45);
}

.listing-carousel-fullscreen__dots .listing-carousel__dot--active::before {
  background: #fff;
}

@media (max-width: 768px) {
  .listing-carousel__viewport {
    width: 100%;
    aspect-ratio: 4 / 3;
  }

  .listing-carousel-fullscreen {
    padding: 12px;
  }

  .listing-carousel-fullscreen__stage {
    width: 100%;
    height: min(80vh, 640px);
  }

  .listing-carousel-fullscreen__dots {
    margin-top: 6px;
    gap: 1px;
  }

  .listing-carousel-fullscreen__dots .listing-carousel__dot {
    width: 14px;
    height: 14px;
  }

  .listing-carousel-fullscreen__dots .listing-carousel__dot::before {
    width: 4px;
    height: 4px;
  }

  .listing-carousel-fullscreen__dots .listing-carousel__dot--active::before {
    width: 5px;
    height: 5px;
  }
}
</style>
