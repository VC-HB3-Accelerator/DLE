<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Карточка раздела «О компании» в рамке карточки ленты (BlogFeedCard): кадр 4:3 со слайдами,
  справа столбик действий BlogMediaRail с кнопкой полноэкранного просмотра.
  Клик: края 30% — слайды, центр — открыть страницу (как ListingMediaCarousel в ленте).
  Слайды — settings.info_slides страницы (текст TipTap или картинка, правит редактор в форме страницы);
  название карточки — заголовок первого текстового слайда.
  page — страница карточки в БД: лайки, просмотры, комментарии, «Позвонить».
  bare — на странице карточки: без рамки и своего столбика (его ставит BlogEngagementBar).
-->
<template>
  <article
    ref="cardEl"
    class="about-card"
    :class="{
      'about-card--bare': bare,
      'about-card--portrait': portrait && !bare,
    }"
  >
    <div v-if="!bare" class="about-card__top">
      <h2 class="about-card__title">
        <a class="about-card__title-link" :href="shareUrl" @click.prevent.stop="openArticle">{{
          carousel.title
        }}</a>
      </h2>
      <p v-if="truncatedSummary" class="about-card__summary">{{ truncatedSummary }}</p>
    </div>

    <div class="about-card__media-wrap">
      <div
        class="about-card__media"
        :class="hoverZoneClass"
        @click="onViewportClick"
        @mousemove="hoverZone = zoneAt($event)"
        @mouseleave="hoverZone = ''"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <div class="about-card__slide" :aria-label="`${index + 1} / ${slides.length}`">
          <img
            v-if="current?.type === 'image'"
            class="about-card__image"
            :src="current.url"
            :alt="current.alt || carousel.title"
            draggable="false"
          />
          <div v-else-if="current" class="about-card__body">
            <p v-if="index === 0 && carousel.title" class="about-card__slide-title">
              {{ carousel.title }}
            </p>
            <!-- eslint-disable-next-line vue/no-v-html -->
            <div class="about-card__html" v-html="current.html" />
          </div>
        </div>

        <div
          v-if="slides.length > 1"
          class="about-card__dots"
          role="group"
          :aria-label="t('blog.about.navigation')"
        >
          <button
            v-for="idx in slides.length"
            :key="idx"
            type="button"
            class="about-card__dot"
            :class="{ 'about-card__dot--active': idx - 1 === index }"
            :aria-label="`${idx} / ${slides.length}`"
            :aria-current="idx - 1 === index ? 'true' : undefined"
            @click.stop="index = idx - 1"
          />
        </div>
      </div>

      <BlogMediaRail
        v-if="!bare"
        collapse-overflow
        show-expand
        :show-comments="Boolean(page)"
        :show-engagement="Boolean(page)"
        :counts="reactionCounts"
        :my-reaction="myReaction"
        :comments-count="commentsCount"
        :views-count="viewsCount"
        :page-id="page?.id ?? null"
        :page-slug="page?.slug || ''"
        :owner-user-id="page?.owner_user_id ?? null"
        :is-authenticated="isAuthed"
        :article-url="shareUrl"
        :page-title="carousel.title"
        :overlay="railOverlayEffective"
        @select="handleReaction"
        @comments="openComments"
        @expand="openFullscreen"
      />
    </div>

    <Teleport to="body">
      <div
        v-if="isFullscreen"
        class="about-card-fullscreen"
        role="dialog"
        aria-modal="true"
        :aria-label="carousel.title"
        @click.self="closeFullscreen"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <button
          type="button"
          class="about-card-fullscreen__close"
          :title="t('blog.mediaRail.close')"
          :aria-label="t('blog.mediaRail.close')"
          @click.stop="closeFullscreen"
        >
          <BlogGlyph name="close" :size="22" />
        </button>

        <div
          class="about-card-fullscreen__stage"
          :class="hoverZoneClass"
          @click="onViewportClick"
          @mousemove="hoverZone = zoneAt($event)"
          @mouseleave="hoverZone = ''"
        >
          <img
            v-if="current?.type === 'image'"
            class="about-card__image"
            :src="current.url"
            :alt="current.alt || carousel.title"
            draggable="false"
          />
          <div v-else-if="current" class="about-card__body about-card__body--fullscreen">
            <p v-if="index === 0 && carousel.title" class="about-card__slide-title">
              {{ carousel.title }}
            </p>
            <!-- eslint-disable-next-line vue/no-v-html -->
            <div class="about-card__html" v-html="current.html" />
          </div>

          <div
            v-if="slides.length > 1"
            class="about-card__dots"
            role="group"
            :aria-label="t('blog.about.navigation')"
            @click.stop
          >
            <button
              v-for="idx in slides.length"
              :key="`fs-dot-${idx}`"
              type="button"
              class="about-card__dot"
              :class="{ 'about-card__dot--active': idx - 1 === index }"
              :aria-label="`${idx} / ${slides.length}`"
              :aria-current="idx - 1 === index ? 'true' : undefined"
              @click.stop="index = idx - 1"
            />
          </div>
        </div>
      </div>
    </Teleport>
  </article>
</template>

<script setup>
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { useI18n } from 'vue-i18n';
  import { useRouter } from 'vue-router';
  import eventBus from '../../utils/eventBus';
  import blogEngagementService from '../../services/blogEngagementService';
  import { emptyReactionCounts } from '../../constants/blogReactions';
  import { LISTINGS_PATH, listingPath } from '../../constants/listingsPath';
  import { isAuthenticated as authIsAuthenticated } from '../../composables/useAuth';
  import { useNotifications } from '../../composables/useNotifications';
  import { sanitizeCmsHtml } from '../../utils/sanitizeCmsHtml';
  import BlogGlyph from './BlogGlyph.vue';
  import BlogMediaRail from './BlogMediaRail.vue';

  const props = defineProps({
    /** { title, slides: [{ type: 'text', html } | { type: 'image', url, alt }] } */
    carousel: { type: Object, required: true },
    /** Строка ленты /pages/blog/all: id, slug, owner_user_id, reactions, views_count, comments_count */
    page: { type: Object, default: null },
    bare: { type: Boolean, default: false },
    portrait: { type: Boolean, default: false },
    railOverlay: { type: Boolean, default: false },
  });

  const SIDE_ZONE = 0.3;

  const { t } = useI18n();
  const router = useRouter();
  const { showErrorMessage } = useNotifications();
  const index = ref(0);
  const hoverZone = ref('');
  const touchStartX = ref(null);
  const touchStartY = ref(null);
  const suppressClick = ref(false);
  const isFullscreen = ref(false);
  const cardEl = ref(null);
  let viewObserver = null;

  const isAuthed = computed(() => Boolean(authIsAuthenticated.value));
  const reactionCounts = ref(emptyReactionCounts());
  const myReaction = ref(null);
  const viewsCount = ref(0);
  const commentsCount = ref(0);

  const shareUrl = computed(() => {
    const path = props.page?.slug ? listingPath(props.page.slug) : `${LISTINGS_PATH}?section=about`;
    return typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
  });
  const railOverlayEffective = computed(() => Boolean(props.portrait || props.railOverlay));

  function textFromHtml(html) {
    return String(html || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  const truncatedSummary = computed(() => {
    const fromPage = String(props.page?.summary || '').trim();
    const fromSlide = textFromHtml(slides.value.find((slide) => slide.type === 'text')?.html || '');
    const text = fromPage || fromSlide;
    if (!text || text === props.carousel.title) return '';
    if (text.length <= 160) return text;
    return `${text.slice(0, 157)}…`;
  });

  function applyEngagement(data) {
    if (!data) return;
    myReaction.value = data.myReaction || null;
    if (data.reactions) reactionCounts.value = { ...emptyReactionCounts(), ...data.reactions };
    if (data.viewsCount != null) viewsCount.value = data.viewsCount;
    if (data.commentsCount != null) commentsCount.value = data.commentsCount;
  }

  watch(
    () => [props.page?.id, isAuthed.value],
    async () => {
      const p = props.page;
      if (!p?.id || props.bare) return;
      reactionCounts.value = { ...emptyReactionCounts(), ...(p.reactions || {}) };
      if (!p.reactions && p.likes_count) reactionCounts.value.heart = p.likes_count;
      viewsCount.value = p.views_count || 0;
      commentsCount.value = p.comments_count || 0;
      myReaction.value = null;
      try {
        applyEngagement(await blogEngagementService.getEngagementSummary(p.id));
      } catch {
        /* ignore */
      }
      observeView();
    },
    { immediate: true }
  );

  /** Просмотр — когда карточка видна почти наполовину, как в BlogFeedCard */
  function observeView() {
    const el = cardEl.value;
    if (!el || viewObserver || !props.page?.id) return;
    if (typeof IntersectionObserver === 'undefined') {
      recordView();
      return;
    }
    viewObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        recordView();
        viewObserver?.disconnect();
      },
      { threshold: 0.45 }
    );
    viewObserver.observe(el);
  }

  async function recordView() {
    try {
      const result = await blogEngagementService.recordView(props.page.id);
      if (result?.viewsCount != null) viewsCount.value = result.viewsCount;
    } catch {
      /* ignore */
    }
  }

  onMounted(() => {
    if (!props.bare) observeView();
  });

  async function handleReaction(type) {
    if (!props.page?.id) return;
    if (!isAuthed.value) {
      showErrorMessage(t('blog.comments.loginHint'));
      eventBus.emit('open-auth-sidebar');
      return;
    }
    try {
      const result = await blogEngagementService.toggleReaction(props.page.id, type);
      myReaction.value = result.myReaction || null;
      reactionCounts.value = { ...emptyReactionCounts(), ...(result.reactions || {}) };
    } catch (e) {
      console.error('[AboutInfoCarousel] reaction:', e);
    }
  }

  function openComments() {
    const slug = props.page?.slug;
    if (!slug) return;
    router.push({ name: 'blog-article', params: { slug }, query: { scroll: 'comments' } });
  }

  /** Как ListingMediaCarousel openOnCenter → открыть страницу карточки */
  function openArticle() {
    const slug = props.page?.slug;
    if (!slug || props.bare) return;
    closeFullscreen();
    router.push({ name: 'blog-article', params: { slug } });
  }

  const slides = computed(() =>
    (Array.isArray(props.carousel.slides) ? props.carousel.slides : [])
      .filter((slide) => (slide?.type === 'image' ? slide.url : slide?.type === 'text'))
      .map((slide) =>
        slide.type === 'image'
          ? slide
          : { ...slide, html: sanitizeCmsHtml(String(slide.html || '')) }
      )
  );
  const count = computed(() => slides.value.length);
  const current = computed(() => slides.value[index.value] || slides.value[0] || null);

  watch(count, (n) => {
    if (index.value >= n) index.value = Math.max(0, n - 1);
  });

  function go(delta) {
    if (count.value < 2) return;
    index.value = (index.value + delta + count.value) % count.value;
  }

  function openFullscreen() {
    isFullscreen.value = true;
  }

  function closeFullscreen() {
    isFullscreen.value = false;
  }

  function onFullscreenKeydown(e) {
    if (!isFullscreen.value) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeFullscreen();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      go(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      go(1);
    }
  }

  function setFullscreenListeners(open) {
    if (typeof window === 'undefined') return;
    if (open) {
      window.addEventListener('keydown', onFullscreenKeydown);
      document.body.style.overflow = 'hidden';
    } else {
      window.removeEventListener('keydown', onFullscreenKeydown);
      document.body.style.overflow = '';
    }
  }

  watch(isFullscreen, setFullscreenListeners);

  onBeforeUnmount(() => {
    if (isFullscreen.value) setFullscreenListeners(false);
    viewObserver?.disconnect();
    viewObserver = null;
  });

  defineExpose({ openFullscreen, closeFullscreen });

  function zoneAt(e) {
    if (count.value < 2) return 'center';
    const rect = e.currentTarget?.getBoundingClientRect?.();
    if (!rect?.width) return 'center';
    const x = (e.clientX - rect.left) / rect.width;
    if (x < SIDE_ZONE) return 'prev';
    if (x > 1 - SIDE_ZONE) return 'next';
    return 'center';
  }

  const hoverZoneClass = computed(() => {
    if (hoverZone.value === 'prev') return 'about-card__media--prev';
    if (hoverZone.value === 'next') return 'about-card__media--next';
    return '';
  });

  /** Ссылка в тексте слайда: свои адреса — роутером в этой вкладке (TipTap ставит всем target=_blank), чужие — браузер */
  function followSlideLink(e) {
    const link = e.target?.closest?.('a[href]');
    if (!link) return false;
    const url = new URL(link.getAttribute('href') || '', window.location.href);
    if (url.origin === window.location.origin && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault();
      closeFullscreen();
      router.push(`${url.pathname}${url.search}${url.hash}`);
    }
    return true;
  }

  function onViewportClick(e) {
    if (suppressClick.value) {
      suppressClick.value = false;
      return;
    }
    if (followSlideLink(e)) return;
    const zone = zoneAt(e);
    if (zone === 'prev') go(-1);
    else if (zone === 'next') go(1);
    else if (!isFullscreen.value) openArticle();
  }

  function onTouchStart(e) {
    const touch = e.changedTouches?.[0] || e.touches?.[0];
    if (!touch) return;
    touchStartX.value = touch.clientX;
    touchStartY.value = touch.clientY;
  }

  function onTouchEnd(e) {
    const touch = e.changedTouches?.[0];
    const startX = touchStartX.value;
    const startY = touchStartY.value;
    touchStartX.value = null;
    touchStartY.value = null;
    if (!touch || startX == null || count.value < 2) return;
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
    suppressClick.value = true;
    go(dx < 0 ? 1 : -1);
  }
</script>

<style scoped>
  /* Рамка и отступы — как у .blog-feed-card */
  .about-card {
    --feed-text-pad: 0px;
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
    padding: 10px;
    box-sizing: border-box;
    border: 1px solid var(--color-border, #e5e7eb);
    border-radius: var(--radius-lg, 8px);
    background: var(--color-white, #fff);
  }

  .about-card__top {
    padding: 2px var(--feed-text-pad) 10px;
  }

  .about-card__title {
    display: -webkit-box;
    margin: 0 0 6px;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    font-size: 16px;
    font-weight: 700;
    line-height: 1.35;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .about-card__title-link {
    color: var(--color-primary);
    text-decoration: underline;
    text-underline-offset: 0.15em;
    cursor: pointer;
  }

  .about-card__title-link:hover {
    color: var(--color-primary-dark, var(--color-primary));
  }

  .about-card__summary {
    display: -webkit-box;
    margin: 0;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    color: var(--theme-text);
    font-size: 14px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  /* Справа белый столбик на белой карточке: скругление там не видно, а тёмный слайд под ним просвечивает дугой */
  .about-card__media-wrap {
    position: relative;
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    border-radius: 14px;
    overflow: hidden;
  }

  /* Страница карточки: рамку и скругление задаёт .article-media-wrap */
  .about-card--bare {
    padding: 0;
    border: none;
    border-radius: 0;
    background: none;
  }

  .about-card--bare .about-card__media-wrap {
    border-radius: 0;
  }

  /* Базово как BlogFeedCard; в ленте about включаем portrait, на мобилке вернётся 4:3. */
  .about-card__media {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    background: #111;
    touch-action: pan-y;
    user-select: none;
  }

  .about-card--portrait .about-card__media {
    aspect-ratio: 9 / 16;
  }

  .about-card__media--prev {
    cursor: w-resize;
  }

  .about-card__media--next {
    cursor: e-resize;
  }

  /* Слайд: чёткая компактная типографика + правый отступ под столбик BlogMediaRail */
  .about-card__slide {
    container-type: inline-size;
    position: absolute;
    inset: 0;
    background: linear-gradient(135deg, #1f2937 0%, #111827 100%);
    color: #fff;
    -webkit-font-smoothing: antialiased;
  }

  .about-card__body {
    display: flex;
    flex-direction: column;
    justify-content: safe center;
    gap: 0.55em;
    height: 100%;
    padding: 5% 6% 8%;
    box-sizing: border-box;
    overflow-y: auto;
    font-size: clamp(11.5px, 2.55cqw, 14px);
    line-height: 1.45;
    text-align: left;
  }

  .about-card__slide-title {
    margin: 0;
    font-size: 1.25em;
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: -0.01em;
  }

  /* Текст слайда из редактора TipTap */
  .about-card__html {
    display: flex;
    flex-direction: column;
    gap: 0.55em;
    color: rgba(255, 255, 255, 0.92);
  }

  .about-card__html :deep(h1),
  .about-card__html :deep(h2),
  .about-card__html :deep(h3) {
    margin: 0;
    font-size: 1.25em;
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: -0.01em;
    color: #fff;
  }

  .about-card__html :deep(h3) {
    font-size: 1.1em;
  }

  .about-card__html :deep(p),
  .about-card__html :deep(ul),
  .about-card__html :deep(ol) {
    margin: 0;
  }

  .about-card__html :deep(ul),
  .about-card__html :deep(ol) {
    padding-left: 1.25em;
  }

  .about-card__html :deep(li + li) {
    margin-top: 0.35em;
  }

  .about-card__html :deep(li p) {
    margin: 0;
  }

  .about-card__html :deep(strong) {
    font-weight: 700;
    color: #fff;
  }

  .about-card__html :deep(a) {
    color: #fff;
    text-decoration: underline;
  }

  /* Ссылка отдельным абзацем — кнопка, как .btn-primary */
  .about-card__html :deep(p > a:only-child) {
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

  .about-card__html :deep(img) {
    max-width: 100%;
    max-height: 40%;
    border-radius: var(--radius-md, 6px);
  }

  /* Слайд-картинка: целиком, без обрезки */
  .about-card__image {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #111;
  }

  /* Точки — как у ListingMediaCarousel */
  .about-card__dots {
    position: absolute;
    right: 0;
    bottom: 2px;
    left: 0;
    z-index: 2;
    display: flex;
    justify-content: center;
  }

  .about-card__dot {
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

  .about-card__dot::before {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.45);
    content: '';
  }

  .about-card__dot--active::before {
    background: #fff;
  }

  /* Полноэкранный режим карточки */
  .about-card-fullscreen {
    position: fixed;
    inset: 0;
    z-index: 10060;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    box-sizing: border-box;
    background: rgba(10, 12, 16, 0.94);
    user-select: none;
    touch-action: pan-y;
  }

  .about-card-fullscreen__close {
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

  .about-card-fullscreen__close:hover {
    background: rgba(255, 255, 255, 0.16);
  }

  .about-card-fullscreen__stage {
    position: relative;
    width: min(880px, 100%);
    aspect-ratio: 4 / 3;
    max-height: min(84vh, 660px);
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: var(--radius-lg, 8px);
    background: linear-gradient(135deg, #1f2937 0%, #111827 100%);
    color: #fff;
    -webkit-font-smoothing: antialiased;
  }

  .about-card__body--fullscreen {
    padding: 7% 9% 10%;
    font-size: clamp(14px, 2.2vw, 18px);
    gap: 0.7em;
  }

  .about-card-fullscreen__stage .about-card__dots {
    right: 0;
    bottom: 8px;
  }

  @media (max-width: 768px) {
    .about-card__media,
    .about-card--portrait .about-card__media {
      width: 100%;
      aspect-ratio: 4 / 3;
    }
  }

  @media (max-width: 480px) {
    .about-card__media-wrap {
      border-radius: 10px;
    }

    .about-card--bare .about-card__media-wrap {
      border-radius: 0;
    }

    .about-card__body {
      padding: 5% 5% 8%;
    }

    .about-card-fullscreen {
      padding: 12px;
    }

    .about-card-fullscreen__stage {
      width: 100%;
      aspect-ratio: auto;
      min-height: 360px;
      max-height: 82vh;
    }
  }
</style>
