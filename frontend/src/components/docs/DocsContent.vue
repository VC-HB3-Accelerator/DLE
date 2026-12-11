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
  <div class="docs-content">
    <!-- Хлебные крошки; у объявлений вместо них плашки ленты (BlogView.vue), BreadcrumbList в JSON-LD остаётся -->
    <!-- Убираем последний элемент breadcrumbs, так как он дублирует заголовок страницы -->
    <nav v-if="breadcrumbs.length > 1 && !isBlogPage" class="breadcrumbs">
      <a
        v-for="(crumb, index) in breadcrumbs.slice(0, -1)"
        :key="index"
        :href="crumb.path || '#'"
        :class="['breadcrumb-item', { active: !crumb.path }]"
        @click.prevent="crumb.path && navigateTo(crumb.path)"
      >
        {{ crumb.name }}
        <UiGlyph v-if="index < breadcrumbs.slice(0, -1).length - 1" name="chevron-right" class="breadcrumb-separator" :size="10" />
      </a>
    </nav>

    <!-- Заголовок страницы -->
    <header v-if="page" class="page-header">
      <div class="page-header-top">
        <button v-if="!hideBackButton" class="back-btn" @click="$emit('back')" :title="$t('content.publicPage.backToList')">
          <UiGlyph name="arrow-left" />
          <span>{{ $t('common.back') }}</span>
        </button>
        <div class="page-header-actions">
          <button
            v-if="!isBlogPage"
            type="button"
            class="page-action-btn page-print-btn"
            @click="printAsPdf"
            :title="$t('content.docsContent.printPdfTitle')"
          >
            <UiGlyph name="file" />
            <span>{{ $t('content.docsContent.printPdf') }}</span>
          </button>
          <template v-if="canManageDocs">
            <button
              class="page-action-btn page-edit-btn"
              @click="editPage"
              :title="$t('content.publishedList.editDocument')"
            >
              <UiGlyph name="edit" />
              <span>{{ $t('common.edit') }}</span>
            </button>
            <button
              class="page-action-btn page-index-btn"
              @click="reindexPage"
              :title="$t('content.docsContent.reindexTitle')"
            >
              <UiGlyph name="search" />
              <span>{{ $t('content.docsContent.reindex') }}</span>
            </button>
            <button
              class="page-action-btn page-delete-btn"
              @click="confirmDeletePage"
              :title="$t('content.publishedList.deleteDocument')"
            >
              <UiGlyph name="trash" />
              <span>{{ $t('common.delete') }}</span>
            </button>
          </template>
        </div>
      </div>
      <h1 v-if="!titleInBox">{{ titleParts.short }}<span v-if="titleParts.tail" class="visually-hidden">{{ titleParts.tail }}</span></h1>
      <div v-if="page.summary && !isBlogPage" class="page-summary">
        {{ page.summary }}
      </div>
      <div class="page-meta">
        <span class="meta-item">
          <UiGlyph name="calendar" />
          {{ formatDate(page.listing_fresh_at || page.created_at) }}
        </span>
        <span v-if="isBlogPage && page.owner_user_id" class="meta-item">
          {{ $t('content.publicPage.authorPrefix') }}id{{ page.owner_user_id }}
        </span>
        <span v-if="page.category && !isBlogPage" class="meta-item">
          <UiGlyph name="folder" />
          {{ page.category }}
        </span>
      </div>
    </header>

    <!-- Основной контент -->
    <article v-if="page" class="page-article">
      <div v-if="page.format === 'pdf' && page.file_path" class="file-preview">
        <embed :src="page.file_path" type="application/pdf" class="pdf-embed" />
        <a class="btn btn-outline" :href="page.file_path" target="_blank" download>{{ $t('content.page.downloadPdf') }}</a>
      </div>
      <div v-else-if="page.format === 'image' && page.file_path" class="file-preview">
        <img :src="page.file_path" :alt="$t('content.page.documentAlt')" class="image-preview" />
        <a class="btn btn-outline" :href="page.file_path" target="_blank" download>{{ $t('content.page.downloadImage') }}</a>
      </div>
      <div v-else-if="page.content || listingMediaForCarousel" class="article-body">
        <!-- «О компании»: слайды карточки раздела вместо фото -->
        <div v-if="aboutCard" class="article-media-wrap article-media-wrap--about">
          <AboutInfoCarousel ref="aboutCarouselRef" :carousel="aboutCard" bare />
          <div id="blog-article-media-rail"></div>
        </div>
        <!-- Столбик иконок (#blog-article-media-rail) — только вдоль фото; цена — отдельной плашкой под фото -->
        <div v-else-if="listingMediaForCarousel" class="article-media-wrap">
          <ListingMediaCarousel
            ref="articleCarouselRef"
            class="article-listing-carousel"
            :media="listingMediaForCarousel"
            :alt="page.title || ''"
            :tail-slides="listingTailSlides"
            inset-tail-for-rail
            :portrait="!isDesktop || feedView === 'list'"
            eager
          />
          <div id="blog-article-media-rail"></div>
        </div>
        <div v-if="listingBoxShown" class="article-listing-box">
          <h1 v-if="titleInBox" class="article-listing-title">{{ titleParts.short }}<span v-if="titleParts.tail" class="visually-hidden">{{ titleParts.tail }}</span></h1>
          <p v-if="listingPriceText" class="article-listing-price">{{ listingPriceText }}</p>
        </div>
        <div v-if="isBlogPage && page.summary" class="page-summary page-summary--body">
          {{ page.summary }}
        </div>
        <div v-if="isBlogPage" id="blog-article-subscribe"></div>
        <div v-if="formatContent" class="content-text" v-html="formatContent"></div>
      </div>
      <div v-else class="empty-content">
        <UiGlyph name="file" :size="48" />
        <p>{{ $t('content.page.noContent') }}</p>
      </div>
      <aside v-if="isBlogPage && !isAboutPage" class="listing-disclaimer">
        <p>
          <strong>{{ $t('content.docsContent.disclaimerTitle') }}</strong>
          {{ $t('content.docsContent.disclaimerText') }}
        </p>
        <p>
          <strong>{{ $t('content.docsContent.rightsTitle') }}</strong>
          {{ $t('content.docsContent.rightsBefore') }}<router-link to="/">{{ $t('content.docsContent.rightsLink') }}</router-link>{{ $t('content.docsContent.rightsAfter') }}
        </p>
      </aside>
    </article>

    <!-- Engagement: лайки, комментарии, share, подписка (сразу после текста статьи) -->
    <BlogEngagementBar
      v-if="page && isBlogPage"
      ref="engagementBarRef"
      :page-id="page.id"
      :page-slug="page.slug"
      :page-title="page.title"
      :owner-user-id="page.owner_user_id"
      :is-authenticated="isAuthenticated"
      :media-rail="Boolean(aboutCard || listingMediaForCarousel)"
      :show-subscribe="!isAboutPage"
      :subscribe-filters="subscribeFilters"
      @expand="(aboutCard ? aboutCarouselRef : articleCarouselRef)?.openFullscreen?.()"
    />

    <!-- Навигация: Предыдущая/Следующая -->
    <nav v-if="page && navigation" class="page-navigation">
      <div class="nav-section">
        <a
          v-if="navigation.previous"
          :href="navigation.previous.path"
          class="nav-link nav-prev"
          @click.prevent="navigateTo(navigation.previous.path)"
        >
          <div class="nav-label">
            <UiGlyph name="arrow-left" />
            <span>{{ $t('content.docsContent.previous') }}</span>
          </div>
          <div class="nav-title">{{ navigation.previous.title }}</div>
        </a>
        <div v-else class="nav-link nav-prev disabled">
          <div class="nav-label">
            <UiGlyph name="arrow-left" />
            <span>{{ $t('content.docsContent.previous') }}</span>
          </div>
        </div>
      </div>

      <div class="nav-section">
        <a
          v-if="navigation.next"
          :href="navigation.next.path"
          class="nav-link nav-next"
          @click.prevent="navigateTo(navigation.next.path)"
        >
          <div class="nav-label">
            <span>{{ $t('content.docsContent.next') }}</span>
            <UiGlyph name="arrow-right" />
          </div>
          <div class="nav-title">{{ navigation.next.title }}</div>
        </a>
        <div v-else class="nav-link nav-next disabled">
          <div class="nav-label">
            <span>{{ $t('content.docsContent.next') }}</span>
            <UiGlyph name="arrow-right" />
          </div>
        </div>
      </div>
    </nav>

    <!-- Похожая техника (тот же «Тип»), другие типы раздела, разделы — карусели как в ленте (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 6.10) -->
    <BlogFeedCarousels
      v-if="page && isBlogPage && !isAboutPage"
      :key="page.id"
      class="related-articles"
      article
      :listings="relatedListings"
      :article-section="page.catalog_crumbs?.section_slug || ''"
      :article-type="page.catalog_crumbs?.type || ''"
    />

    <!-- Загрузка -->
    <div v-if="!page && isLoading" class="loading-state">
      <div class="loading-spinner"></div>
      <p>{{ $t('content.publishedPage.loadingDocument') }}</p>
    </div>

    <!-- API не ответил -->
    <div v-else-if="!page && !isLoading && loadUnavailable" class="error-state">
      <div class="error-icon">
        <UiGlyph name="warning" :size="48" />
      </div>
      <h3>{{ $t('content.docsContent.unavailableTitle') }}</h3>
      <p>{{ $t('content.docsContent.unavailableText') }}</p>
      <button type="button" class="retry-button" @click="loadPage">
        {{ $t('content.docsContent.retry') }}
      </button>
    </div>

    <!-- Ошибка -->
    <div v-else-if="!page && !isLoading" class="error-state">
      <div class="error-icon">
        <UiGlyph name="warning" :size="48" />
      </div>
      <h3>{{ $t('content.docsContent.notFoundTitle') }}</h3>
      <p>{{ $t('content.publicPage.notFoundDescription') }}</p>
      <p v-if="isBlogPage" class="error-hint">
        <small>{{ $t('content.docsContent.blogErrorHint') }}</small>
      </p>
    </div>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
const { t, locale } = useI18n();
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { marked } from 'marked';
import pagesService from '../../services/pagesService';
import api from '../../api/axios';
import { usePermissions } from '../../composables/usePermissions';
import { useAuthContext } from '../../composables/useAuth';
import BlogEngagementBar from '../blog/BlogEngagementBar.vue';
import ListingMediaCarousel from '../blog/ListingMediaCarousel.vue';
import AboutInfoCarousel from '../blog/AboutInfoCarousel.vue';
import { ABOUT_SECTION, infoSlidesOf } from '../../constants/infoSections';
import BlogFeedCarousels from '../blog/BlogFeedCarousels.vue';
import UiGlyph from '../UiGlyph.vue';
import { PERMISSIONS } from '../../composables/permissions';
import { sanitizeCmsHtml } from '../../utils/sanitizeCmsHtml';
import { listingDisplayTitle, listingMetaTitle } from '../../constants/listingSeo';
import { LISTINGS_PATH, listingPath, isListingsPath } from '../../constants/listingsPath';
import { listingPriceFromPage, formatListingPrice } from '../../utils/listingPrice';
import { stripSummaryLead } from '../../utils/listingSummary';
import { useListingCarouselTail } from '../../composables/useListingCarouselTail';
import { useBlogFeedView } from '../../composables/useBlogFeedView';

const props = defineProps({
  pageId: {
    type: [Number, String],
    default: null
  },
  hideBackButton: {
    type: Boolean,
    default: false
  },
  isPublishedRoute: {
    type: Boolean,
    default: false
  },
  /** Подписка со страницы объявления — по плашкам над карточкой (BlogView.vue), а не по адресу */
  subscribeFilters: {
    type: Object,
    default: null
  }
});

const emit = defineEmits(['back', 'page']);

const router = useRouter();
const route = useRoute();
const { feedView, isDesktop } = useBlogFeedView();
const { hasPermission } = usePermissions();
const auth = useAuthContext();
const isAuthenticated = computed(() => auth.isAuthenticated.value);

const canManageDocs = computed(() => hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS));

const page = ref(null);
const articleCarouselRef = ref(null);
const aboutCarouselRef = ref(null);
/** BlogView: плашки ленты над объявлением по тегам страницы */
watch(page, (p) => emit('page', p));

const listingPriceText = computed(() => formatListingPrice(listingPriceFromPage(page.value)));

const listingMediaForCarousel = computed(() => {
  const p = page.value;
  if (!p) return null;
  let settings = p.settings;
  if (typeof settings === 'string') {
    try { settings = JSON.parse(settings); } catch { settings = null; }
  }
  const lm = settings?.listing_media || p.listing_media;
  if (!lm || typeof lm !== 'object') return null;
  const photos = Array.isArray(lm.photos) ? lm.photos.filter(Boolean) : [];
  const video = lm.video || null;
  if (!photos.length && !video) return null;
  return { photos, video };
});
/** Хвост карусели: слайды about-карточек с listing_carousel_tail */
const { listingTailSlides, ensureTail } = useListingCarouselTail();

function loadListingTailSlides() {
  const wantTail = isBlogPage.value && page.value?.catalog_listing && listingMediaForCarousel.value;
  if (!wantTail) return;
  ensureTail();
}

const navigation = ref(null);
const breadcrumbs = ref([]);
const isLoading = ref(false);
/** API не ответил (таймаут, сеть, 5xx) — не «страница не найдена» */
const loadUnavailable = ref(false);
const relatedArticles = ref([]);
const engagementBarRef = ref(null);
// Определяем, это страница блога
const isBlogPage = computed(() => isListingsPath(route.path));
/** Страница карточки «О компании»: слайды, текст и комментарии; без лизинга, похожих и дисклеймера */
const isAboutPage = computed(() => (
  isBlogPage.value && page.value?.catalog_crumbs?.section_slug === ABOUT_SECTION
));
const aboutCard = computed(() => {
  if (!isAboutPage.value) return null;
  const slides = infoSlidesOf(page.value);
  return slides.length ? { title: page.value.title || '', slides } : null;
});

watch(
  () => [page.value?.id, page.value?.catalog_listing?.section_slug, Boolean(listingMediaForCarousel.value)],
  () => { loadListingTailSlides(); },
);
const displayTitle = computed(() => {
  const p = page.value;
  if (!p) return '';
  if (!isBlogPage.value) return p.title;
  let seo = p.seo;
  if (typeof seo === 'string') {
    try { seo = JSON.parse(seo); } catch { seo = null; }
  }
  return listingDisplayTitle(p.title, seo?.title);
});
/** Объявление: на экране короткое название, «— Авто · Купить · …» остаётся в h1 для поиска */
const titleParts = computed(() => {
  const full = displayTitle.value;
  const cut = isBlogPage.value ? full.indexOf(' — ') : -1;
  return cut > 0 ? { short: full.slice(0, cut), tail: full.slice(cut) } : { short: full, tail: '' };
});
const listingBoxShown = computed(() => Boolean(
  listingMediaForCarousel.value && (listingPriceText.value || page.value?.catalog_listing)
));
/** Объявление: h1 в плашке под фото, над ценой; без плашки — в шапке */
const titleInBox = computed(() => isBlogPage.value && listingBoxShown.value);
/** Все страницы документа закрыты от индексации (robots: noindex). */
function setRobotsMeta() {
  let robotsMeta = document.querySelector('meta[name="robots"]');
  if (!robotsMeta) {
    robotsMeta = document.createElement('meta');
    robotsMeta.setAttribute('name', 'robots');
    document.head.appendChild(robotsMeta);
  }
  robotsMeta.setAttribute('content', 'noindex, follow');
}

// Установка мета-тегов для SEO
function updateMetaTags(pageData) {
  if (!pageData) return;
  
  // Парсим seo, если это строка (может прийти из базы как JSON строка)
  let seoData = pageData.seo;
  if (typeof seoData === 'string') {
    try {
      seoData = JSON.parse(seoData);
    } catch (e) {
      console.warn('Ошибка парсинга SEO данных:', e);
      seoData = null;
    }
  }
  
  const metaTitle = isListingsPath(window.location.pathname)
    ? listingMetaTitle(pageData.title)
    : seoData?.title;
  const title = metaTitle || pageData.title || t('content.docsContent.defaultDocumentTitle');
  const description = seoData?.description || pageData.summary || '';
  const keywords = seoData?.keywords || '';
  
  // Определяем canonical URL только по slug (без fallback на ?page=, чтобы исключить дубли)
  const currentPath = window.location.pathname;
  let canonicalUrl;
  if (isListingsPath(currentPath)) {
    if (!pageData.slug || typeof pageData.slug !== 'string' || pageData.slug.trim() === '') {
      setRobotsMeta();
      return;
    }
    canonicalUrl = `${window.location.origin}${listingPath(pageData.slug)}`;
  } else {
    if (!pageData.slug || typeof pageData.slug !== 'string' || pageData.slug.trim() === '') {
      setRobotsMeta();
      return;
    }
    canonicalUrl = `${window.location.origin}/content/published/${encodeURIComponent(pageData.slug.trim())}`;
  }
  
  // Обновляем title
  document.title = title;
  
  // Обновляем или создаем meta теги
  const updateOrCreateMeta = (name, content, attribute = 'name') => {
    if (!content) return;
    let meta = document.querySelector(`meta[${attribute}="${name}"]`);
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute(attribute, name);
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', content);
  };
  
  // Meta description
  updateOrCreateMeta('description', description);
  
  // Meta keywords
  if (keywords) {
    updateOrCreateMeta('keywords', keywords);
  }
  
  // Canonical URL
  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    document.head.appendChild(canonical);
  }
  canonical.setAttribute('href', canonicalUrl);
  
  // Open Graph теги для социальных сетей
  updateOrCreateMeta('og:title', title, 'property');
  updateOrCreateMeta('og:description', description, 'property');
  updateOrCreateMeta('og:type', 'article', 'property');
  updateOrCreateMeta('og:url', canonicalUrl, 'property');

  if (pageData.cover_url) {
    const coverUrl = pageData.cover_url.startsWith('http')
      ? pageData.cover_url
      : `${window.location.origin}${pageData.cover_url.startsWith('/') ? '' : '/'}${pageData.cover_url}`;
    if (pageData.cover_type !== 'video') {
      updateOrCreateMeta('og:image', coverUrl, 'property');
    }
  }

  const seoImage = seoData?.og_image || seoData?.image;
  if (seoImage) {
    const abs = String(seoImage).startsWith('http')
      ? seoImage
      : `${window.location.origin}${String(seoImage).startsWith('/') ? '' : '/'}${seoImage}`;
    updateOrCreateMeta('og:image', abs, 'property');
  } else if (!pageData.cover_url || pageData.cover_type === 'video') {
    updateOrCreateMeta('og:image', `${window.location.origin}/og-default.png`, 'property');
  }
  
  setRobotsMeta();
  
  // Добавляем JSON-LD разметку для статьи
  addArticleJsonLd(pageData, canonicalUrl);
}

// Добавляем JSON-LD разметку для статьи
function addArticleJsonLd(pageData, canonicalUrl) {
  // Удаляем старую разметку, если есть
  const oldScript = document.querySelector('script[type="application/ld+json"][data-article]');
  if (oldScript) {
    oldScript.remove();
  }
  
  // Парсим seo данные
  let seoData = pageData.seo;
  if (typeof seoData === 'string') {
    try {
      seoData = JSON.parse(seoData);
    } catch (e) {
      seoData = null;
    }
  }
  
  const articleJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    'headline': seoData?.title || pageData.title || '',
    'description': seoData?.description || pageData.summary || '',
    'datePublished': pageData.created_at || '',
    'dateModified': pageData.updated_at || pageData.created_at || '',
    'url': canonicalUrl,
    'author': {
      '@type': 'Organization',
      'name': 'Digital Legal Entity'
    },
    'publisher': {
      '@type': 'Organization',
      'name': 'Digital Legal Entity'
    }
  };

  if (pageData.cover_url) {
    const imageUrl = pageData.cover_url.startsWith('http')
      ? pageData.cover_url
      : `${window.location.origin}${pageData.cover_url.startsWith('/') ? '' : '/'}${pageData.cover_url}`;
    articleJsonLd.image = imageUrl;
  }
  
  if (pageData.category && !isBlogPage.value) {
    articleJsonLd.articleSection = pageData.category;
  }
  
  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.setAttribute('data-article', 'true');
  script.textContent = JSON.stringify(articleJsonLd);
  document.head.appendChild(script);

  removeBreadcrumbsJsonLd();
  if (isBlogPage.value) {
    const origin = window.location.origin;
    const crumbs = document.createElement('script');
    crumbs.type = 'application/ld+json';
    crumbs.setAttribute('data-breadcrumbs', 'true');
    crumbs.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        ...blogCatalogCrumbs(pageData).map((c) => ({ name: c.name, item: `${origin}${c.path}` })),
        { name: shortTitle(pageData.title) || pageData.title || '', item: canonicalUrl },
      ].map((c, i) => ({ '@type': 'ListItem', position: i + 1, ...c })),
    });
    document.head.appendChild(crumbs);
  }
}

function removeBreadcrumbsJsonLd() {
  document.querySelectorAll('script[type="application/ld+json"][data-breadcrumbs]').forEach((el) => el.remove());
}

let activePageLoad = 0;

// Загрузка страницы
async function loadPage() {
  if (!props.pageId) return;
  const loadId = ++activePageLoad;
  page.value = null;
  navigation.value = null;
  breadcrumbs.value = [];

  try {
    isLoading.value = true;
    loadUnavailable.value = false;
    
    // Определяем, это slug или id
    // Проверяем, находимся ли мы на странице блога или published
    const isBlogRoute = isListingsPath(route.path);
    const isPublishedSlugRoute = props.isPublishedRoute || route.path.startsWith('/content/published/');
    
    // Если это строка и не чисто число, или мы на странице блога/published - считаем это slug
    const isSlug = isBlogRoute || isPublishedSlugRoute || (typeof props.pageId === 'string' && !/^\d+$/.test(props.pageId));

    if (isSlug) {
      // Загружаем по slug
      const slug = typeof props.pageId === 'string' ? props.pageId : String(props.pageId);

      // Используем разные endpoints для blog и published
      const response = isPublishedSlugRoute
        ? await pagesService.getPublishedPageBySlug(slug)
        : await pagesService.getBlogPageBySlug(slug);
      if (loadId !== activePageLoad) return;

      if (response?.redirect && response.redirectSlug) {
        const targetPath = response.redirectPath
          || (isPublishedSlugRoute
            ? `/content/published/${encodeURIComponent(response.redirectSlug)}`
            : listingPath(response.redirectSlug));
        console.log('[DocsContent] Canonical redirect:', slug, '->', targetPath);
        await router.replace(targetPath);
        if (loadId !== activePageLoad) return;
        page.value = response.page || page.value;
        return;
      }

      if (!response) {
        console.error('[DocsContent] API вернул пустой ответ');
        throw new Error(t('content.page.notFoundTitle'));
      }

      // Канонический slug в URL (на случай 200 без redirect-обёртки)
      if (response.slug && String(response.slug).trim() !== String(slug).trim()) {
        const targetPath = isPublishedSlugRoute
          ? `/content/published/${encodeURIComponent(response.slug.trim())}`
          : listingPath(response.slug);
        page.value = response;
        await router.replace(targetPath);
        if (loadId !== activePageLoad) return;
        return;
      }

      page.value = response;
    } else {
      // Загружаем по id (старый способ)
      const pageId = typeof props.pageId === 'number' ? props.pageId : parseInt(props.pageId, 10);
      console.log('[DocsContent] Загрузка по id:', pageId);
      page.value = await pagesService.getPublicPage(pageId);
      if (loadId !== activePageLoad) return;
    }
    
    // Устанавливаем мета-теги для SEO (оборачиваем в try-catch, чтобы ошибка не блокировала отображение)
    if (page.value) {
      console.log('[DocsContent] Устанавливаем мета-теги для страницы:', {
        id: page.value.id,
        title: page.value.title,
        hasContent: !!page.value.content
      });
      try {
      updateMetaTags(page.value);
      } catch (metaError) {
        console.error('[DocsContent] Ошибка установки мета-тегов (не критично):', metaError);
        // Продолжаем работу, даже если мета-теги не установились
      }
      
      if (isBlogPage.value) {
        loadRelatedArticles();
      }
    } else {
      console.error('[DocsContent] page.value пусто после загрузки!', {
        response: 'данные не были установлены',
        pageId: props.pageId,
        isSlug
      });
    }
    
    // Загружаем навигацию (только для загрузки по ID, не по slug)
    if (!isSlug && page.value && page.value.id) {
    try {
        navigation.value = await pagesService.getPublicPageNavigation(page.value.id);
        if (loadId !== activePageLoad) return;
      breadcrumbs.value = navigation.value.breadcrumbs || [];
    } catch (navError) {
      console.warn('Ошибка загрузки навигации:', navError);
        navigation.value = null;
        breadcrumbs.value = [];
      }
    } else {
      navigation.value = null;
      breadcrumbs.value = isBlogPage.value && page.value
        ? [...blogCatalogCrumbs(page.value), { name: shortTitle(page.value.title) }]
        : [];
    }
  } catch (error) {
    if (loadId !== activePageLoad) return;
    console.error('[DocsContent] Ошибка загрузки страницы:', error);
    console.error('[DocsContent] Детали ошибки:', {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status,
      pageId: props.pageId,
      routePath: route.path,
      stack: error.stack
    });
    
    if (!error.response || error.response.status >= 500) {
      page.value = null;
      loadUnavailable.value = true;
      setRobotsMeta();
    } else if (error.response?.data && error.response.status !== 404) {
      // Если это не критическая ошибка (например, 404), все равно пытаемся установить page.value
      // если данные есть в response
      console.warn('[DocsContent] Пытаемся использовать данные из error.response.data');
      page.value = error.response.data;
      if (!page.value || !page.value.id) {
        setRobotsMeta();
      }
    } else {
      page.value = null;
      // Для любого error-state показываем noindex, иначе Google получает soft-404.
      setRobotsMeta();
    }
  } finally {
    if (loadId !== activePageLoad) return;
    isLoading.value = false;
    if (!page.value) {
      setRobotsMeta();
    }
    const scrollTarget = page.value && isBlogPage.value ? String(route.query.scroll || '') : '';
    if (scrollTarget === 'comments') {
      await nextTick();
      engagementBarRef.value?.scrollToComments?.();
    }
    if (scrollTarget) {
      const query = { ...route.query };
      delete query.scroll;
      router.replace({ path: route.path, query });
    }
  }
}

// Форматирование контента
const formatContent = computed(() => {
  if (!page.value || !page.value.content) return '';
  let content = page.value.content;
  const title = page.value.title || '';

  if (isBlogPage.value) content = stripSummaryLead(content, page.value.summary);

  // Если медиа уже в карусели — не дублировать столбик .listing-media
  if (listingMediaForCarousel.value) {
    content = content.replace(/<div[^>]*class=["'][^"']*listing-media[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');
  }
  
  // Удаляем первый заголовок из контента, если он совпадает с title страницы
  // Это предотвращает дублирование заголовка
  
  // Сначала проверяем, есть ли заголовок в HTML формате (если контент уже HTML)
  if (content.includes('<h1') || content.includes('<H1')) {
    // Удаляем заголовки h1 из HTML, если они совпадают с title
    content = content.replace(/<h1[^>]*>([^<]*)<\/h1>/gi, (match, headerText) => {
      const text = headerText.trim();
      if (text.toLowerCase() === title.toLowerCase()) {
        return ''; // Удаляем заголовок
      }
      return match; // Оставляем заголовок
    });
  }
  
  // Удаляем заголовки markdown (# Title, ## Title и т.д.) в начале контента
  const lines = content.split('\n');
  let startIndex = 0;
  
  // Пропускаем пустые строки в начале
  while (startIndex < lines.length && lines[startIndex].trim() === '') {
    startIndex++;
  }
  
  // Проверяем, является ли первая непустая строка заголовком markdown
  if (startIndex < lines.length) {
    const firstLine = lines[startIndex];
    const headerMatch = firstLine.match(/^(#{1,6})\s+(.+)$/);
    if (headerMatch) {
      const headerText = headerMatch[2].trim();
      // Если заголовок совпадает с title страницы, удаляем его
      if (headerText.toLowerCase() === title.toLowerCase()) {
        lines.splice(startIndex, 1);
        // Удаляем следующую пустую строку, если есть
        if (startIndex < lines.length && lines[startIndex].trim() === '') {
          lines.splice(startIndex, 1);
        }
        content = lines.join('\n');
      }
    }
    
    // Также проверяем, не является ли первая строка просто текстом, совпадающим с заголовком
    const firstLineText = firstLine.trim();
    if (firstLineText.toLowerCase() === title.toLowerCase() && !firstLineText.match(/^[#<]/)) {
      // Если первая строка - это просто текст, совпадающий с заголовком, удаляем её
      lines.splice(startIndex, 1);
      // Удаляем следующую пустую строку, если есть
      if (startIndex < lines.length && lines[startIndex].trim() === '') {
        lines.splice(startIndex, 1);
      }
      content = lines.join('\n');
    }
  }
  
  // Проверяем, является ли контент HTML (содержит HTML теги)
  const isHtml = /<[a-z][\s\S]*>/i.test(content);
  
  // Проверяем, является ли контент markdown
  const isMarkdown = !isHtml && /^#{1,6}\s|^\*\s|^\-\s|^\d+\.\s|```|\[.+\]\(.+\)|!\[.+\]\(.+\)/m.test(content);
  
  if (isMarkdown) {
    let rawHtml;
    try {
      rawHtml = marked.parse(content);
    } catch (parseError) {
      console.error('[DocsContent] marked.parse failed:', parseError);
      rawHtml = `<pre class="content-fallback">${content
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')}</pre>`;
    }
    let sanitizedHtml = sanitizeCmsHtml(rawHtml);
    
    // Еще раз удаляем заголовки h1 из HTML после парсинга markdown
    sanitizedHtml = sanitizedHtml.replace(/<h1[^>]*>([^<]*)<\/h1>/gi, (match, headerText) => {
      const text = headerText.trim();
      if (text.toLowerCase() === title.toLowerCase()) {
        return ''; // Удаляем заголовок
      }
      return match; // Оставляем заголовок
    });
    
    // Удаляем только пустые теги в начале, но сохраняем пробелы внутри контента
    sanitizedHtml = sanitizedHtml.replace(/^(<br\s*\/?>|<p>\s*<\/p>)+/i, '');
    // Обрезаем только пробелы в самом начале и конце, но не внутри
    sanitizedHtml = sanitizedHtml.replace(/^\s+/, '').replace(/\s+$/, '');
    
    return sanitizedHtml;
  } else if (isHtml) {
    // Если контент уже в HTML формате, санитизируем его с сохранением разрешённых медиа
    let sanitizedHtml = sanitizeCmsHtml(content);
    
    // Удаляем заголовки h1 из HTML, если они совпадают с title
    sanitizedHtml = sanitizedHtml.replace(/<h1[^>]*>([^<]*)<\/h1>/gi, (match, headerText) => {
      const text = headerText.trim();
      if (text.toLowerCase() === title.toLowerCase()) {
        return ''; // Удаляем заголовок
      }
      return match; // Оставляем заголовок
    });
    
    // Обрезаем только пробелы в самом начале и конце, но не внутри
    sanitizedHtml = sanitizedHtml.replace(/^\s+/, '').replace(/\s+$/, '');
    return sanitizedHtml;
  } else {
    // Для обычного текста также удаляем первую строку, если она совпадает с заголовком
    const textLines = content.split('\n');
    if (textLines.length > 0 && textLines[0].trim().toLowerCase() === title.toLowerCase()) {
      textLines.shift();
      // Удаляем следующую пустую строку, если есть
      if (textLines.length > 0 && textLines[0].trim() === '') {
        textLines.shift();
      }
      content = textLines.join('\n');
    }
    return content.replace(/\n/g, '<br>');
  }
});

function formatDate(date) {
  if (!date) return t('common.dateNotSpecified');
  const dateLocale = locale.value === 'en' ? 'en-US' : 'ru-RU';
  return new Date(date).toLocaleDateString(dateLocale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

/** Заголовок карточки без хвоста « — Спецтехника · Продать · …». */
function shortTitle(title) {
  return String(title || '').split(' — ')[0].trim();
}

/** Каталог › Раздел › Тип — ссылки на фильтры ленты объявлений. */
function blogCatalogCrumbs(pageData) {
  const crumbs = [{ name: t('content.docsContent.crumbCatalog'), path: LISTINGS_PATH }];
  const cat = pageData?.catalog_crumbs;
  if (!cat?.section_slug) return crumbs;
  const sectionQuery = new URLSearchParams({ section: cat.section_slug });
  crumbs.push({ name: cat.section_label || cat.section_slug, path: `${LISTINGS_PATH}?${sectionQuery}` });
  if (cat.type) {
    sectionQuery.set('Тип', cat.type);
    crumbs.push({ name: cat.type, path: `${LISTINGS_PATH}?${sectionQuery}` });
  }
  return crumbs;
}

// Похожая техника (тот же «Тип») для карточки блога
async function loadRelatedArticles() {
  relatedArticles.value = [];
  const slug = typeof page.value?.slug === 'string' ? page.value.slug.trim() : '';
  if (!isBlogPage.value || !slug) return;

  try {
    const items = await pagesService.getBlogSimilar(slug, 8);
    if (page.value?.slug?.trim() === slug) {
      relatedArticles.value = items;
    }
  } catch (e) {
    console.error('[DocsContent] Ошибка загрузки похожей техники:', e);
  }
}

/** Похожие для карусели: первое фото и цена как в ленте */
const relatedListings = computed(() => relatedArticles.value.map((a) => ({
  slug: a.slug,
  title: shortTitle(a.title),
  photo: a.photo || null,
  price: formatListingPrice(listingPriceFromPage(a)),
})));

function navigateTo(path) {
  // Поддержка разных форматов путей
  const match1 = path.match(/\/content\/published\/(\d+)/);
  const match2 = path.match(/\/content\/published\?page=(\d+)/);
  const match3 = path.match(/\/public\/page\/(\d+)/);
  
  const pageId = match1?.[1] || match2?.[1] || match3?.[1];
  if (pageId) {
    router.push({ name: 'content-published', query: { page: pageId } });
  } else if (path === '/' || path === LISTINGS_PATH || path.startsWith(`${LISTINGS_PATH}?`)) {
    router.push(path);
  }
}

/** Печать / «Сохранить как PDF» в диалоге браузера (для бланка и живой печати). */
function printAsPdf() {
  if (!page.value) return;

  // Уже загруженный PDF-файл — открыть/скачать оригинал
  if (page.value.format === 'pdf' && page.value.file_path) {
    const a = document.createElement('a');
    a.href = page.value.file_path;
    a.target = '_blank';
    a.rel = 'noopener';
    a.download = `${String(page.value.title || 'document').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }

  const prevTitle = document.title;
  document.title = page.value.title || prevTitle;
  document.body.classList.add('dle-print-document');

  const cleanup = () => {
    document.body.classList.remove('dle-print-document');
    document.title = prevTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Safari / если afterprint не сработал
  setTimeout(cleanup, 1500);
}

// Редактирование документа
function editPage() {
  if (!page.value || !page.value.id) return;
  router.push({ name: 'content-create', query: { edit: page.value.id } });
}

// Подтверждение удаления документа
async function confirmDeletePage() {
  if (!page.value || !page.value.id) return;
  
  if (!confirm(t('content.publishedList.confirmDelete', { title: page.value.title }))) {
    return;
  }
  
  try {
    console.log('[DocsContent] Удаление документа:', page.value.id);
    await pagesService.deletePage(page.value.id);
    console.log('[DocsContent] Документ успешно удален');
    
    // Возвращаемся к списку документов
    emit('back');
    
    // Уведомляем другие компоненты об обновлении
    window.dispatchEvent(new CustomEvent('docs-structure-updated'));
  } catch (error) {
    console.error('[DocsContent] Ошибка удаления документа:', error);
    alert(t('content.publishedList.deleteError') + (error.response?.data?.error || error.message || t('common.unknownError')));
  }
}

// Ручная переиндексация документа в векторный поиск
async function reindexPage() {
  if (!page.value || !page.value.id) return;
  try {
    await api.post(`/pages/${page.value.id}/reindex`);
    alert(t('content.page.reindexSuccess'));
  } catch (error) {
    console.error('[DocsContent] Ошибка индексации документа:', error);
    alert(t('content.page.reindexError') + (error.response?.data?.error || error.message || t('common.unknownError')));
  }
}

// Отслеживаем изменения pageId
watch(() => props.pageId, (newId, oldId) => {
  console.log('[DocsContent] pageId изменился:', { oldId, newId });
  if (newId && newId !== oldId) {
    console.log('[DocsContent] Загружаем страницу:', newId);
    loadPage();
  } else if (!newId) {
    // Если pageId стал null, очищаем страницу
    activePageLoad += 1;
    page.value = null;
    navigation.value = null;
    breadcrumbs.value = [];
  }
}, { immediate: true });

// Обработка ошибок загрузки видео
function setupVideoErrorHandlers() {
  nextTick(() => {
    const videoElements = document.querySelectorAll('.content-text video, .page-article video');
    videoElements.forEach((video) => {
      if (video.dataset.errorHandlerBound === 'true') return;
      video.dataset.errorHandlerBound = 'true';
      video.addEventListener('error', (e) => {
        console.error('Ошибка загрузки видео:', e);
        const error = e.target.error;
        let errorMessage = t('content.page.video.unknownError');
        
        if (error) {
          switch (error.code) {
            case error.MEDIA_ERR_ABORTED:
              errorMessage = t('content.page.video.aborted');
              break;
            case error.MEDIA_ERR_NETWORK:
              errorMessage = t('content.page.video.networkError');
              break;
            case error.MEDIA_ERR_DECODE:
              errorMessage = t('content.page.video.decodeError');
              break;
            case error.MEDIA_ERR_SRC_NOT_SUPPORTED:
              errorMessage = t('content.page.video.formatNotSupported');
              break;
            default:
              errorMessage = t('content.page.video.loadErrorWithCode', { code: error.code });
          }
        }
        
        // Показываем сообщение об ошибке вместо видео
        const errorDiv = document.createElement('div');
        errorDiv.className = 'video-error';
        errorDiv.style.cssText = 'padding: 20px; background: #fee; border: 1px solid #fcc; border-radius: 8px; margin: 1.5rem 0; color: #c33;';
        errorDiv.textContent = `❌ ${errorMessage}`;
        video.parentNode?.replaceChild(errorDiv, video);
      }, { once: true });
    });
  });
}

// Отслеживание изменений page для диагностики
watch(() => page.value, (newPage, oldPage) => {
  console.log('[DocsContent] page.value изменился:', {
    wasNull: oldPage === null,
    isNull: newPage === null,
    hasTitle: !!newPage?.title,
    hasContent: !!newPage?.content,
    pageId: newPage?.id,
    slug: newPage?.slug
  });
}, { deep: true });

// Отслеживание изменений контента для добавления обработчиков ошибок
watch(() => page.value?.content, () => {
  if (page.value?.content) {
    setupVideoErrorHandlers();
  }
});

onMounted(() => {
  setupVideoErrorHandlers();
});

onUnmounted(() => {
  removeBreadcrumbsJsonLd();
});
</script>

<style scoped>
.docs-content {
  flex: 1;
  max-width: 900px;
  margin: 0 auto;
  padding: 40px;
  min-height: 100%;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  overflow-x: hidden;
}

.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  margin-bottom: 16px;
  background: #f8f9fa;
  border: 1px solid #e9ecef;
  border-radius: 6px;
  color: #495057;
  text-decoration: none;
  font-size: 0.9rem;
  cursor: pointer;
  transition: all 0.2s;
}

.back-btn:hover {
  background: #e9ecef;
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 24px;
  font-size: 0.9rem;
  flex-wrap: wrap;
}

.breadcrumb-item {
  color: #6c757d;
  text-decoration: none;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.2s;
}

.breadcrumb-item:hover:not(.active) {
  color: var(--color-primary);
}

.breadcrumb-item.active {
  color: #495057;
  font-weight: 500;
}

.breadcrumb-separator {
  font-size: 0.7rem;
  color: #adb5bd;
}

.page-header {
  margin-bottom: 32px;
  padding-bottom: 24px;
  border-bottom: 2px solid #e9ecef;
}

.page-header-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  gap: 12px;
  flex-wrap: wrap;
}

.page-header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.page-action-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border: 1px solid #e9ecef;
  border-radius: 6px;
  background: #fff;
  color: #495057;
  font-size: 0.9rem;
  cursor: pointer;
  transition: all 0.2s;
}

.page-action-btn:hover {
  border-color: var(--color-primary);
}

.page-edit-btn:hover {
  background: #e7f3ff;
  color: var(--color-primary);
}

.page-delete-btn:hover {
  background: #fee;
  color: #dc3545;
  border-color: #dc3545;
}

.page-print-btn:hover {
  background: #f0f7f2;
  color: var(--color-primary);
}

.page-header h1 {
  margin: 0 0 16px 0;
  font-size: 2.5rem;
  color: var(--color-primary);
  font-weight: 700;
  line-height: 1.2;
}

.page-summary {
  font-size: 1.1rem;
  color: #6c757d;
  margin-bottom: 16px;
  line-height: 1.6;
}

.page-summary--body {
  margin: 0 0 1.5rem;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.page-meta {
  display: flex;
  gap: 20px;
  font-size: 0.9rem;
  color: #6c757d;
  flex-wrap: wrap;
}

.meta-item {
  display: flex;
  align-items: center;
  gap: 6px;
}

.meta-item i {
  font-size: 0.85rem;
}

.page-article {
  margin-bottom: 48px;
}

.listing-disclaimer {
  margin-top: 24px;
  padding: 12px 16px;
  border-left: 3px solid var(--color-border, #d1d5db);
  border-radius: 4px;
  background: #f9fafb;
  color: var(--color-grey-dark, #6b7280);
  font-size: 0.85rem;
  line-height: 1.5;
}

.listing-disclaimer p {
  margin: 0;
}

.listing-disclaimer p + p {
  margin-top: 8px;
}

.listing-disclaimer a {
  color: inherit;
  text-decoration: underline;
}

.content-text {
  line-height: 1.7;
  color: #333;
}

.article-listing-carousel {
  margin: 0;
  border-radius: 0;
}

.article-media-wrap {
  position: relative;
  margin: 0 0 1.5rem;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  overflow: hidden;
}

/* Справа белый столбик иконок: без скругления тёмный слайд не просвечивает дугой в углах */
.article-media-wrap--about {
  border-radius: 8px 0 0 8px;
}

.article-media-wrap:has(+ .article-listing-box) {
  margin-bottom: 12px;
}

/* Название, цена и «Заказать» — заметная плашка под фото, как панель расчёта в LeasingCardBlock.vue */
.article-listing-box {
  margin: 0 0 1.5rem;
  padding: 18px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg, 8px);
  background: var(--color-light);
  box-sizing: border-box;
}

.article-listing-title {
  margin: 0 0 8px;
  font-size: 1.75rem;
  font-weight: 700;
  line-height: 1.2;
  color: var(--color-primary);
  overflow-wrap: anywhere;
}

.article-listing-price {
  margin: 0;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--color-dark, #111);
}

.article-listing-subject {
  margin: 8px 0 0;
  font-size: 15px;
  line-height: 1.35;
  color: var(--color-grey-dark, #555);
}

.article-listing-hint {
  display: inline-flex;
  align-items: center;
  margin-left: 4px;
  padding: 2px;
  border: 0;
  background: none;
  color: var(--color-primary);
  vertical-align: -3px;
  cursor: pointer;
}

#blog-article-media-rail {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
}

.content-text :deep(h1),
.content-text :deep(h2),
.content-text :deep(h3),
.content-text :deep(h4) {
  color: var(--color-primary);
  margin-top: 2rem;
  margin-bottom: 1rem;
  font-weight: 600;
}

.content-text :deep(h1) {
  font-size: 2rem;
  border-bottom: 2px solid #e9ecef;
  padding-bottom: 0.5rem;
}

.content-text :deep(h2) {
  font-size: 1.5rem;
}

.content-text :deep(h3) {
  font-size: 1.25rem;
}

.content-text :deep(p) {
  margin-bottom: 1rem;
}

.content-text :deep(ul),
.content-text :deep(ol) {
  margin: 1rem 0;
  padding-left: 2rem;
}

.content-text :deep(li) {
  margin: 0.5rem 0;
}

.content-text :deep(code) {
  background: #f4f4f4;
  padding: 0.2rem 0.4rem;
  border-radius: 4px;
  font-family: 'Courier New', monospace;
  font-size: 0.9em;
}

.content-text :deep(pre) {
  background: #f4f4f4;
  padding: 1rem;
  border-radius: 8px;
  overflow-x: auto;
  margin: 1.5rem 0;
}

.content-text :deep(pre code) {
  background: none;
  padding: 0;
}

.content-text :deep(blockquote) {
  border-left: 4px solid var(--color-primary);
  padding-left: 1rem;
  margin: 1.5rem 0;
  color: #666;}

.content-text :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 1.5rem 0;
}

.content-text :deep(table th),
.content-text :deep(table td) {
  border: 1px solid #ddd;
  padding: 0.75rem;
  text-align: left;
}

.content-text :deep(table th) {
  background: #f8f9fa;
  font-weight: 600;
}

.content-text :deep(a) {
  color: var(--color-primary);
  text-decoration: none;
}

.content-text :deep(a:hover) {
  text-decoration: underline;
}

/* Стили для изображений в контенте */
.content-text :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 8px;
  margin: 1.5rem 0;
  display: block;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  cursor: pointer;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.content-text :deep(img:hover) {
  transform: scale(1.02);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}

/* Стили для видео в контенте */
.content-text :deep(video) {
  max-width: 100%;
  width: 100%;
  height: auto;
  min-height: 400px;
  border-radius: 8px;
  margin: 1.5rem 0;
  display: block;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  background: #000;
}

.content-text :deep(video.ql-video) {
  width: 100%;
  max-width: 100%;
  min-height: 400px;
}

.content-text :deep(video:focus) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Стили для iframe в контенте (для видео) */
.content-text :deep(iframe) {
  max-width: 100%;
  width: 100%;
  height: auto;
  min-height: 400px;
  border-radius: 8px;
  margin: 1.5rem 0;
  display: block;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  background: #000;
  border: none;
}

.content-text :deep(iframe.ql-video) {
  min-height: 400px;
  aspect-ratio: 16 / 9;
}

.content-text :deep(iframe:focus) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.file-preview {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin: 2rem 0;
}

.pdf-embed {
  width: 100%;
  height: 70vh;
  border: 1px solid #e9ecef;
  border-radius: 8px;
}

.image-preview {
  max-width: 100%;
  border-radius: 8px;
  border: 1px solid #e9ecef;
}

.btn {
  padding: 10px 20px;
  border: none;
  border-radius: 6px;
  font-size: 1rem;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: all 0.2s;
}

.btn-outline {
  background: white;
  color: var(--color-primary);
  border: 1px solid var(--color-primary);
}

.btn-outline:hover {
  background: var(--color-primary);
  color: white;
}

.empty-content {
  text-align: center;
  padding: 60px 20px;
  color: #6c757d;
}

.empty-content i {
  font-size: 3rem;
  margin-bottom: 16px;
  display: block;
}

.page-navigation {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-top: 48px;
  padding-top: 32px;
  border-top: 2px solid #e9ecef;
}

.nav-link {
  display: flex;
  flex-direction: column;
  padding: 16px;
  border: 1px solid #e9ecef;
  border-radius: 8px;
  text-decoration: none;
  color: #495057;
  transition: all 0.2s;
}

.nav-link:hover:not(.disabled) {
  border-color: var(--color-primary);
  background: #f8f9fa;
  color: var(--color-primary);
}

.nav-link.disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.nav-prev {
  text-align: left;
}

.nav-next {
  text-align: right;
}

.nav-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.85rem;
  color: #6c757d;
  margin-bottom: 8px;
  font-weight: 500;
}

.nav-next .nav-label {
  justify-content: flex-end;
}

.nav-title {
  font-weight: 600;
  color: #333;
}

.loading-state,
.error-state {
  text-align: center;
  padding: 60px 20px;
}

.loading-spinner {
  border: 3px solid #f3f3f3;
  border-top: 3px solid var(--color-primary);
  border-radius: 50%;
  width: 40px;
  height: 40px;
  animation: spin 1s linear infinite;
  margin: 0 auto 20px;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

.error-icon {
  font-size: 4rem;
  color: #ff9800;
  margin-bottom: 20px;
}

.error-state h3 {
  color: var(--color-primary);
  margin: 0 0 10px 0;
}

.error-state p {
  color: #6c757d;
  margin: 0;
}

.retry-button {
  margin-top: 16px;
  padding: 10px 20px;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-md, 8px);
  background: var(--color-primary);
  color: #fff;
  font-size: var(--font-size-md);
  cursor: pointer;
}

.retry-button:hover {
  opacity: 0.9;
}

@media (max-width: 768px) {
  .docs-content {
    padding: 12px 0;
    min-height: auto;
    width: 100%;
    max-width: 100%;
    display: block;
    visibility: visible;
    opacity: 1;
  }

  .page-header h1 {
    font-size: 1.5rem;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .page-article {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow-x: visible;
  }

  .article-media-wrap {
    margin-bottom: 1rem;
    border-radius: 10px;
  }

  .article-media-wrap--about {
    border-radius: 10px 0 0 10px;
  }

  .article-listing-box {
    margin-bottom: 1rem;
    padding: 14px;
  }

  .article-listing-title {
    font-size: 1.35rem;
  }

  .article-listing-price {
    font-size: 24px;
  }

  .article-media-wrap :deep(.listing-carousel__viewport) {
    width: 100%;
    aspect-ratio: 9 / 16;
  }

  .content-text {
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow-x: hidden;
    overflow-wrap: anywhere;
    word-break: break-word;
  }

  .content-text :deep(pre),
  .content-text :deep(table),
  .content-text :deep(.ql-video),
  .content-text :deep(iframe),
  .content-text :deep(img) {
    max-width: 100% !important;
  }

  .content-text :deep(pre),
  .content-text :deep(table) {
    display: block;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }

  .file-preview {
    width: 100%;
    max-width: 100%;
  }

  .pdf-embed {
    width: 100%;
    height: 60vh;
    min-height: 400px;
  }

  .image-preview {
    width: 100%;
    max-width: 100%;
  }

  .page-navigation {
    grid-template-columns: 1fr;
  }

  .nav-next {
    text-align: left;
  }

  .nav-next .nav-label {
    justify-content: flex-start;
  }
}

/* Похожие, типы, разделы — карусели ленты (BlogFeedCarousels, режим article) */
.related-articles {
  margin-top: 48px;
  padding-top: 32px;
  border-top: 1px solid var(--border-color, #e5e7eb);
}

@media (max-width: 768px) {
  .related-articles {
    margin-top: 32px;
    padding-top: 24px;
  }
}


/* TZ package D stack */
@media (max-width: 768px) {
  [class*="grid"], .form-row, .cards-grid {
    grid-template-columns: 1fr !important;
  }
  .row, .actions, .toolbar, .filters, .form-actions {
    flex-wrap: wrap;
  }
}
</style>

