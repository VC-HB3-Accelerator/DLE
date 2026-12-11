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
  <BaseLayout
    :is-authenticated="isAuthenticated"
    :identities="identities"
    :token-balances="tokenBalances"
    :is-loading-tokens="isLoadingTokens"
    @auth-action-completed="$emit('auth-action-completed')"
  >
    <div
      class="blog-page"
      :class="{
        'blog-page--article': currentPageId || currentSlug,
        'blog-page--grid': isGridView,
        'blog-page--landing': showCarousels && !sectionLanding,
      }"
    >
      <!-- Если открыта отдельная статья, показываем только её -->
      <div v-if="currentPageId || currentSlug" class="article-view">
        <BlogCatalogFilters
          v-if="currentSlug"
          :key="currentSlug"
          class="article-filters"
          :model-value="articleFacetsForBar"
          scope="blog"
          :only-used="!canCreatePage"
          wide
          :tail-chip="articleModel"
          :section-title="articleSectionTitle"
          chips-only
          :chips-only-pending="articleCardLoading"
          @change="onArticleFacetsChange"
          @clear-tail="closeArticleModel"
        />
        <DocsContent
          :page-id="currentSlug || currentPageId"
          :hide-back-button="true"
          :subscribe-filters="articleSubscribeFilters"
          @back="goToIndex"
          @page="articlePage = $event"
        />
      </div>

      <!-- Иначе показываем список статей -->
      <template v-else>
        <h1 class="semantic-page-title">{{ blogListHeading }}</h1>
        <BlogListingsCatalogBar
          :model-value="catalogFacets"
          :route-section="routeCatalogSection"
          :section-title="catalogSectionTitle"
          @update:model-value="onCatalogFacetsModelUpdate"
          :is-authenticated="isAuthenticated"
          :only-used="!canCreatePage"
          :wide="isGridView || (showCarousels && !sectionLanding)"
          :show-view-toggle="showCatalogViewToggle"
          @change="onCatalogFacetsChange"
        />

        <AboutCompanyCarousel
          v-if="aboutSection"
          :layout="isGridView ? 'grid' : 'list'"
        />

        <BlogCatalogCascadeList
          v-else-if="sectionLanding"
          :key="carouselKey"
          :selection="catalogFacets"
          @select="onCarouselSelect"
          @empty="onSectionCarouselEmpty"
        />

        <BlogFeedCarousels
          v-else-if="showCarousels"
          :key="carouselKey"
          :section="carouselSection"
          :deal="carouselDeal"
          :condition="carouselCondition"
          :layout="sectionLanding ? (isGridView ? 'grid' : 'list') : 'row'"
          @select="onCarouselSelect"
          @empty="onSectionCarouselEmpty"
        />

        <BlogCatalogCascadeList
          v-else-if="typeStep"
          :key="typeStepKey"
          :selection="catalogFacets"
          @select="onCarouselSelect"
          @empty="onTypeStepEmpty"
        />

        <template v-if="showBlogFeed">
          <div
            v-if="catalogHasSelection && !filteredPages.length && !isLoading && !loadError"
            class="blog-facet-empty"
          >
            <p>
              {{ t(canCreatePage ? 'catalogFilters.emptyEditorBlog' : 'catalogFilters.emptyBlog') }}
            </p>
          </div>

          <!-- Загрузка первой порции -->
          <div v-if="isLoading && !pages.length && !feedLanding && !showCarousels" class="loading-state">
            <div class="loading-spinner"></div>
            <p>{{ t('blog.loading') }}</p>
          </div>

          <!-- Ошибка загрузки -->
          <div v-else-if="loadError" class="error-state">
            <div class="error-icon"><UiGlyph name="warning" :size="48" /></div>
            <h3>{{ t('blog.loadErrorTitle') }}</h3>
            <p>{{ loadError }}</p>
            <button type="button" class="retry-button" @click="loadPages">
              {{ t('blog.loadErrorRetry') }}
            </button>
          </div>

          <!-- Пустое состояние без выбранных фильтров -->
          <div
            v-else-if="!isLoading && filteredPages.length === 0 && !catalogHasSelection"
            class="empty-state"
          >
            <div class="empty-icon"><BlogGlyph name="book" /></div>
            <h3>{{ t('blog.emptyTitle') }}</h3>
            <p>{{ t('blog.emptyDescription') }}</p>
          </div>

          <!-- Лента статей (feed) + infinite scroll -->
          <div
            v-else-if="filteredPages.length"
            class="blog-feed"
            :class="{ 'blog-feed--grid': isGridView }"
          >
            <BlogFeedCard
              v-for="(page, feedIdx) in visiblePages"
              :key="page.id"
              :page="page"
              :priority-media="feedIdx === 0"
              :portrait="isGridView || feedView === 'list'"
              :rail-overlay="feedView === 'list'"
              :is-authenticated="isAuthenticated"
              :article-url="getArticleUrl(page)"
              :subscribe-filters="subscribeFilters"
              @open-article="openArticleForEngagement"
              @open-comments="(p) => openArticleForEngagement(p, 'comments')"
            />
            <div ref="scrollSentinel" class="blog-feed__sentinel" aria-hidden="true" />
            <p v-if="isLoadingMore" class="blog-feed__more">{{ t('blog.loading') }}</p>
          </div>
        </template>
      </template>
    </div>
  </BaseLayout>
</template>

<script setup>
  import { ref, computed, onMounted, onBeforeMount, onBeforeUnmount, watch, nextTick } from 'vue';
  import { useRouter, useRoute } from 'vue-router';
  import { useI18n } from 'vue-i18n';
  import BaseLayout from '../components/BaseLayout.vue';
  import DocsContent from '../components/docs/DocsContent.vue';
  import BlogFeedCard from '../components/blog/BlogFeedCard.vue';
  import BlogCatalogFilters from '../components/blog/BlogCatalogFilters.vue';
  import BlogListingsCatalogBar from '../components/blog/BlogListingsCatalogBar.vue';
  import BlogCatalogCascadeList from '../components/blog/BlogCatalogCascadeList.vue';
  import BlogFeedCarousels from '../components/blog/BlogFeedCarousels.vue';
  import BlogGlyph from '../components/blog/BlogGlyph.vue';
  import UiGlyph from '../components/UiGlyph.vue';
  import AboutCompanyCarousel from '../components/blog/AboutCompanyCarousel.vue';
  import { LISTINGS_PATH, listingPath } from '../constants/listingsPath';
  import pagesService from '../services/pagesService';
  import {
    catalogSelectionFromRoute,
    catalogSelectionFromSearch,
    catalogSelectionToQuery,
    replaceRouteCatalogQuery,
    catalogTermsPayloadFromSelection,
    emptyCatalogSelection,
    catalogSelectionToSubscribeFilters,
  } from '../services/catalogFiltersService';
  import { usePermissions } from '../composables/usePermissions';
  import { PERMISSIONS } from '../composables/permissions.js';
  import { ensureScreenAccessLoaded } from '../composables/useScreenAccess.js';
  import { ensureActionAccessLoaded } from '../composables/useActionAccess.js';
  import { useBlogFeedView } from '../composables/useBlogFeedView.js';
  import { feedLandingDocument } from '@shared/feedLandingMeta.js';

  const props = defineProps({
    isAuthenticated: { type: Boolean, default: false },
    identities: { type: Array, default: () => [] },
    tokenBalances: { type: Object, default: () => ({}) },
    isLoadingTokens: { type: Boolean, default: false },
  });

  const emit = defineEmits(['auth-action-completed']);

  const router = useRouter();
  const route = useRoute();
  const { t } = useI18n();
  const { hasPermission } = usePermissions();
  const canModerate = computed(() => hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS));
  /** Совпадает с FEED_WARM_PAGE_SIZE в backend/server.js (прогрев кеша первой порции). */
  const FEED_PAGE_SIZE = 24;
  const CAROUSEL_DEAL_KEY = 'Сделка';
  const CAROUSEL_TYPE_KEY = 'Тип';
  const CAROUSEL_CONDITION_KEY = 'Состояние';
  const CAROUSEL_AVAILABILITY_KEY = 'Наличие';
  const pages = ref([]);
  const hasMore = ref(false);
  const feedCursor = ref(null);
  const isLoading = ref(false);
  const isLoadingMore = ref(false);
  const loadError = ref('');
  const loadPagesRequestId = ref(0);
  /** Восстановить фасеты из location.search и нормализовать адрес (encode «Б/у» и т.п.). */
  function syncBlogFacetsFromLocation() {
    if (currentSlug.value || currentPageId.value || typeof window === 'undefined') return;
    const fromRoute = catalogSelectionFromRoute(route);
    const fromSearch = catalogSelectionFromSearch(window.location.search);
    /* F5: location.search надежнее router.query (обрезание «Б/у», поздний query). */
    let facets = fromRoute;
    if (fromSearch.section && !fromRoute.section) facets = fromSearch;
    else if (fromSearch.section && fromSearch.section === fromRoute.section) {
      const searchKeys = Object.keys(fromSearch).filter((k) => fromSearch[k]);
      const routeKeys = Object.keys(fromRoute).filter((k) => fromRoute[k]);
      if (searchKeys.length > routeKeys.length) facets = fromSearch;
    }
    if (!facets.section && fromSearch.section) facets = { ...fromSearch };
    catalogFacets.value = facets;
    replaceRouteCatalogQuery(router, route, facets, { routeName: 'blog' });
  }

  const catalogFacets = ref(catalogSelectionFromRoute(route));
  const currentSlug = computed(() => route.params.slug || null);
  const currentPageId = computed(() => {
    if (currentSlug.value) return currentSlug.value;
    const queryPage = route.query.page;
    if (queryPage) {
      const pageId = typeof queryPage === 'string' ? parseInt(queryPage, 10) : queryPage;
      if (!Number.isNaN(pageId)) return pageId;
    }
    return null;
  });
  const scrollSentinel = ref(null);
  let scrollObserver = null;
  /** Набор фильтров последней успешной загрузки: при возврате из карточки ленту не перезагружаем. */
  let loadedFeedKey = '';
  /** Набор фильтров загрузки в полёте: смена адреса на те же фильтры вторую загрузку не запускает. */
  let loadingFeedKey = '';
  /** Свой пост: право create_own / editor. Экран /content/create режется роутером. */
  const canCreatePage = computed(
    () =>
      hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS) || hasPermission(PERMISSIONS.CREATE_OWN_ARTICLES)
  );
  const { feedView, canToggleView } = useBlogFeedView();
  const isGridView = computed(
    () => canToggleView.value && feedView.value === 'grid' && !currentPageId.value
  );
  const catalogHasSelection = computed(() =>
    Object.values(catalogFacets.value || {}).some(Boolean)
  );
  const blogListHeading = computed(() => {
    if (!catalogHasSelection.value) return t('blog.title');
    return feedLandingDocument(route.query).heading;
  });
  /** Подпись раздела в фильтрах до ответа /catalog/filters (F5 с ?section=). */
  const routeCatalogSection = computed(() => {
    const q = route.query?.section ?? route.query?.group;
    return typeof q === 'string' && q ? q : '';
  });
  const catalogSectionTitle = computed(() => {
    if (!catalogFacets.value?.section && !routeCatalogSection.value) return '';
    return feedLandingDocument(route.query).heading;
  });

  function isBlogListFeedRoute() {
    return route.name === 'blog' && !currentSlug.value && !currentPageId.value;
  }

  /** Не даём BlogCatalogFilters сбросить section, пока в адресе есть ?section=… (F5). */
  function onCatalogFacetsModelUpdate(next) {
    if (!isBlogListFeedRoute()) {
      catalogFacets.value = next;
      return;
    }
    const fromRoute = catalogSelectionFromRoute(route);
    if (fromRoute.section && !next?.section) {
      catalogFacets.value = { ...emptyCatalogSelection(), ...fromRoute };
      return;
    }
    catalogFacets.value = next;
  }
  const subscribeFilters = computed(() => catalogSelectionToSubscribeFilters(catalogFacets.value));
  /** Без фильтров — карусели разделов/типов вместо полной ленты (полный список не грузим). */
  const feedLanding = computed(() => !catalogHasSelection.value && !route.query.owner);

  watch(feedLanding, (on) => {
    if (!on) return;
    isLoading.value = false;
    loadError.value = '';
    loadingFeedKey = '';
  });
  /** Раздел без типов с объявлениями (ответ карусели) — для него грузим обычную ленту. */
  const sectionWithoutTypes = ref('');
  /**
   * Шаги раздела без типа: раздел, раздел · Купить, раздел · Купить · Состояние —
   * карусель его типов с кнопками следующего шага вместо ленты.
   */
  const sectionLanding = computed(() => {
    const {
      section,
      [CAROUSEL_DEAL_KEY]: deal,
      [CAROUSEL_CONDITION_KEY]: condition,
      ...rest
    } = catalogFacets.value || {};
    return (
      Boolean(section) &&
      (!condition || Boolean(deal)) &&
      !Object.values(rest).some(Boolean) &&
      !route.query.owner &&
      section !== sectionWithoutTypes.value
    );
  });
  const showCarousels = computed(
    () => (feedLanding.value || sectionLanding.value) && !currentPageId.value
  );
  const showCatalogViewToggle = computed(
    () => canToggleView.value && (!showCarousels.value || sectionLanding.value)
  );
  /** «О компании»: презентационная карусель вместо пустой ленты раздела. */
  const aboutSection = computed(
    () => catalogFacets.value?.section === 'about' && !route.query.owner && !currentPageId.value
  );
  /** Шаг без кнопок в справочнике раздела (ответ карусели) — для него грузим ленту. */
  const typeStepSkipped = ref('');
  const typeStepKey = computed(() => {
    const f = catalogFacets.value || {};
    return JSON.stringify([
      f.section,
      f[CAROUSEL_TYPE_KEY],
      f[CAROUSEL_DEAL_KEY],
      f[CAROUSEL_CONDITION_KEY],
    ]);
  });
  /**
   * Шаги выбранного типа до «Наличия»: тип · Купить (Новые / Б/у), тип · Купить · Состояние
   * (В наличии / Под заказ) — только карточка типа с кнопками, без ленты.
   */
  const typeStep = computed(() => {
    const {
      section,
      [CAROUSEL_DEAL_KEY]: deal,
      [CAROUSEL_TYPE_KEY]: type,
      [CAROUSEL_CONDITION_KEY]: condition,
      [CAROUSEL_AVAILABILITY_KEY]: availability,
      ...rest
    } = catalogFacets.value || {};
    return (
      Boolean(section && type) &&
      !availability &&
      !Object.values(rest).some(Boolean) &&
      !route.query.owner &&
      typeStepSkipped.value !== typeStepKey.value
    );
  });

  function onTypeStepEmpty() {
    typeStepSkipped.value = typeStepKey.value;
    loadPages();
  }

  const showBlogFeed = computed(() => {
    if (aboutSection.value) return false;
    if (feedLanding.value || sectionLanding.value || typeStep.value) return false;
    return true;
  });
  const carouselSection = computed(() => (sectionLanding.value ? catalogFacets.value.section : ''));
  const carouselDeal = computed(() =>
    sectionLanding.value ? catalogFacets.value[CAROUSEL_DEAL_KEY] || '' : ''
  );
  const carouselCondition = computed(() =>
    sectionLanding.value ? catalogFacets.value[CAROUSEL_CONDITION_KEY] || '' : ''
  );
  const carouselKey = computed(() =>
    JSON.stringify([
      feedLanding.value ? 'landing' : 'section',
      carouselSection.value,
      carouselDeal.value,
      carouselCondition.value,
    ])
  );

  function onSectionCarouselEmpty(section) {
    if (section !== catalogFacets.value?.section) return;
    sectionWithoutTypes.value = section;
    loadPages();
  }

  watch(
    () => catalogFacets.value?.section || '',
    (section, prev) => {
      if (section !== prev) sectionWithoutTypes.value = '';
    }
  );

  const filteredPages = computed(() => pages.value);
  const visiblePages = computed(() => pages.value);

  function feedQueryKey(query) {
    const { filter, subscribed, ...rest } = query || {};
    return JSON.stringify(
      Object.entries(rest)
        .filter(([, v]) => v != null && v !== '')
        .map(([k, v]) => [k, String(v)])
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    );
  }

  /** Предыдущая запись истории — эта же лента с тем же набором фильтров. */
  function historyBackMatches(query) {
    const back = window.history.state?.back;
    if (typeof back !== 'string') return false;
    const prev = router.resolve(back);
    return prev.name === 'blog' && feedQueryKey(prev.query) === feedQueryKey(query);
  }

  /**
   * Снята плашка на пути шагов (Тип → Сделка → Состояние → Наличие) — страница предыдущего шага:
   * без «Сделки» — раздел, без «Типа» — карточки раздела на том же шаге, без «Состояния» / «Наличия» —
   * шаг выбранного типа.
   */
  function stepPageWithout(key) {
    const {
      section,
      [CAROUSEL_DEAL_KEY]: deal,
      [CAROUSEL_TYPE_KEY]: type,
      [CAROUSEL_CONDITION_KEY]: condition,
      [CAROUSEL_AVAILABILITY_KEY]: availability,
      ...rest
    } = catalogFacets.value || {};
    if (!section || !deal || !(type || availability)) return null;
    if (
      Object.values(rest).some(Boolean) ||
      route.query.owner ||
      section === sectionWithoutTypes.value
    )
      return null;
    const step = {
      section,
      ...(type ? { [CAROUSEL_TYPE_KEY]: type } : {}),
      [CAROUSEL_DEAL_KEY]: deal,
    };
    if (key === CAROUSEL_DEAL_KEY) return { section };
    if (key === CAROUSEL_CONDITION_KEY) return step;
    if (key === CAROUSEL_AVAILABILITY_KEY) {
      return condition ? { ...step, [CAROUSEL_CONDITION_KEY]: condition } : step;
    }
    if (key === CAROUSEL_TYPE_KEY) {
      return condition
        ? { section, [CAROUSEL_DEAL_KEY]: deal, [CAROUSEL_CONDITION_KEY]: condition }
        : { section, [CAROUSEL_DEAL_KEY]: deal };
    }
    return null;
  }

  async function onCatalogFacetsChange(next, meta = {}) {
    let picked = (meta.removed && stepPageWithout(meta.key)) || next;
    const fromRoute = catalogSelectionFromRoute(route);
    const pickedEmpty = !picked?.section && !Object.keys(picked || {}).some((k) => k !== 'section' && picked[k]);
    const routeHasFacets = Boolean(fromRoute.section)
      || Object.keys(fromRoute).some((k) => k !== 'section' && fromRoute[k]);
    if (pickedEmpty && routeHasFacets && !meta.removed) {
      picked = { ...fromRoute };
    }
    const facets = {
      ...emptyCatalogSelection(),
      ...picked,
    };
    const query = catalogSelectionToQuery(facets, { ...route.query });
    delete query.filter;
    delete query.subscribed;
    if (meta.removed && historyBackMatches(query)) {
      catalogFacets.value = facets;
      router.back();
      return;
    }
    if (meta.push || (!catalogFacets.value?.section && facets.section)) {
      // Новая запись истории: шаг карусели или с главной в раздел — «Назад» вернёт на прошлую страницу.
      // Выдачу меняем после перехода: роутер запоминает прокрутку прошлой страницы в начале навигации
      await router.push({ name: 'blog', query, state: { resetScroll: true } }).catch(() => {});
      catalogFacets.value = facets;
      return;
    }
    catalogFacets.value = facets;
    router.replace({ name: 'blog', query }).catch(() => {});
    loadPages();
  }

  /** Кнопка карточки — страница следующего шага; ← — предыдущий шаг, как «Назад»; replace — шаг пропущен. */
  function onCarouselSelect(next, meta = {}) {
    if (meta.replace) {
      onCatalogFacetsChange(next);
      return;
    }
    onCatalogFacetsChange(next, meta.back ? { removed: true } : { push: true });
  }

  function getArticleUrl(page) {
    if (!page?.slug) return `${window.location.origin}${LISTINGS_PATH}`;
    const url = new URL(listingPath(page.slug), window.location.origin);
    return url.toString();
  }

  function openArticleForEngagement(page, scrollTo = null) {
    // Проверяем, что page - это объект
    if (!page || typeof page !== 'object') {
      console.error('[BlogView] openArticle: невалидный объект страницы');
      return;
    }

    // Используем slug если есть, иначе fallback на id
    if (page.slug && typeof page.slug === 'string' && page.slug.trim() !== '') {
      const query = {
        ...(scrollTo ? { scroll: scrollTo } : {}),
      };
      router
        .push({ name: 'blog-article', params: { slug: page.slug.trim() }, query })
        .catch((err) => {
          console.error('[BlogView] Ошибка навигации:', err);
        });
    } else if (page.id) {
      // Fallback на старый способ через query параметр
      router.push({
        name: 'blog',
        query: { page: page.id },
      }).catch((err) => {
        console.error('[BlogView] Ошибка навигации:', err);
      });
    } else {
      console.error('[BlogView] openArticle: у страницы нет ни slug, ни id');
    }
  }

  function goToIndex() {
    router.push({ name: 'blog' });
  }

  /**
   * Плашки над объявлением: пришли из ленты — плашки той ленты (catalogFacets не сбрасывается при открытии карточки),
   * иначе — теги объявления; после бренда — плашка модели, × на ней — назад к карточкам.
   */
  const articlePage = ref(null);
  const articleFromFeed = ref(false);
  function articleFacetsFromPage(page) {
    if (!page) return null;
    const sel = page.catalog_selection;
    if (sel?.section) return sel;
    const crumbs = page.catalog_crumbs;
    if (crumbs?.section_slug) {
      const out = { section: crumbs.section_slug };
      if (crumbs.type) out[CAROUSEL_TYPE_KEY] = crumbs.type;
      return out;
    }
    return null;
  }

  const articleFacets = computed(() => {
    if (articleFromFeed.value && catalogFacets.value?.section) return catalogFacets.value;
    return articleFacetsFromPage(articlePage.value);
  });
  const articleFacetsForBar = computed(() => articleFacets.value || emptyCatalogSelection());
  /** Подписка с карточки — как плашки над ней; модель (tail-chip) не входит, «Все бренды» не сужает */
  const articleSubscribeFilters = computed(() => (
    articleFacets.value ? catalogSelectionToSubscribeFilters(articleFacets.value) : null
  ));
  const articleCardLoading = computed(() => Boolean(currentSlug.value) && !articlePage.value);
  const articleSectionTitle = computed(() => {
    const crumbs = articlePage.value?.catalog_crumbs;
    return crumbs && crumbs.section_slug === articleFacets.value?.section
      ? String(crumbs.section_label || '')
      : '';
  });
  const articleModel = computed(() => {
    const p = articlePage.value;
    return String(p?.catalog_listing?.name || p?.title || '').trim();
  });

  watch(
    currentSlug,
    (slug) => {
      articlePage.value = null;
      const back = window.history.state?.back;
      articleFromFeed.value = typeof back === 'string' && router.resolve(back).name === 'blog';
    },
    { immediate: true }
  );

  function onArticleFacetsChange(next) {
    router.push({
      name: 'blog',
      query: catalogSelectionToQuery({ ...emptyCatalogSelection(), ...next }, {}),
    });
  }

  function closeArticleModel() {
    if (articleFromFeed.value) {
      router.back();
      return;
    }
    router.push({ name: 'blog', query: catalogSelectionToQuery(articleFacets.value || {}, {}) });
  }

  function readFilterFromRoute() {
    return '';
  }

  function feedRequestParams() {
    return {
      ...catalogTermsPayloadFromSelection(catalogFacets.value),
      ...(route.query.owner ? { owner: String(route.query.owner) } : {}),
    };
  }

  async function loadPages() {
    const requestId = ++loadPagesRequestId.value;
    loadedFeedKey = '';
    if (!currentSlug.value && !currentPageId.value) updateBlogMetaTags();
    if (
      feedLanding.value ||
      sectionLanding.value ||
      typeStep.value ||
      aboutSection.value
    ) {
      pages.value = [];
      hasMore.value = false;
      feedCursor.value = null;
      loadedFeedKey = '';
      loadError.value = '';
      isLoading.value = false;
      return;
    }
    try {
      isLoading.value = true;
      loadError.value = '';
      const params = feedRequestParams();
      loadingFeedKey = JSON.stringify(params);
      const data = await pagesService.getBlogFeedPage(params, { limit: FEED_PAGE_SIZE });

      if (requestId !== loadPagesRequestId.value) return;

      loadedFeedKey = JSON.stringify(params);
      pages.value = data.items;
      hasMore.value = Boolean(data.has_more);
      feedCursor.value = data.next_cursor || null;
      await nextTick();
      setupScrollObserver();
    } catch (e) {
      if (requestId !== loadPagesRequestId.value) return;
      console.error('[BlogView] Ошибка загрузки страниц:', e);
      loadError.value = e.response
        ? e.response.data?.error || e.message || t('blog.loadErrorDefault')
        : t('content.docsContent.unavailableText');
      pages.value = [];
      hasMore.value = false;
      feedCursor.value = null;
    } finally {
      if (requestId === loadPagesRequestId.value) {
        isLoading.value = false;
        loadingFeedKey = '';
        if (!currentSlug.value && !currentPageId.value) updateBlogMetaTags();
      }
    }
  }

  async function revealMore() {
    if (!hasMore.value || isLoadingMore.value || isLoading.value) return;
    const requestId = loadPagesRequestId.value;
    const params = feedRequestParams();
    isLoadingMore.value = true;
    try {
      const data = await pagesService.getBlogFeedPage(params, {
        limit: FEED_PAGE_SIZE,
        cursor: feedCursor.value,
      });
      if (requestId !== loadPagesRequestId.value) return;
      const seen = new Set(pages.value.map((p) => p.id));
      pages.value = [...pages.value, ...data.items.filter((p) => !seen.has(p.id))];
      hasMore.value = Boolean(data.has_more) && data.items.length > 0;
      feedCursor.value = data.next_cursor || null;
      await nextTick();
      if (hasMore.value && scrollObserver && scrollSentinel.value) {
        // observe() заново отдаёт текущее пересечение: если низ ленты всё ещё на экране, грузим дальше
        scrollObserver.unobserve(scrollSentinel.value);
        scrollObserver.observe(scrollSentinel.value);
      }
    } catch (e) {
      if (requestId !== loadPagesRequestId.value) return;
      console.error('[BlogView] Ошибка подгрузки ленты:', e);
      hasMore.value = false;
    } finally {
      isLoadingMore.value = false;
    }
  }

  function setupScrollObserver() {
    if (scrollObserver) {
      scrollObserver.disconnect();
      scrollObserver = null;
    }
    if (!scrollSentinel.value) return;
    scrollObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) revealMore();
      },
      { rootMargin: '240px' }
    );
    scrollObserver.observe(scrollSentinel.value);
  }

  function listMetaCount() {
    if (!showBlogFeed.value) return 0;
    if (loadedFeedKey !== JSON.stringify(feedRequestParams())) return 0;
    return pages.value.length;
  }

  // Установка мета-тегов для страницы блога. У каждого фильтра свой адрес и заголовок.
  function updateBlogMetaTags() {
    const doc = feedLandingDocument(route.query, {
      count: listMetaCount(),
      listShown: showBlogFeed.value && listMetaCount() > 0,
    });
    const title = doc.title;
    const description = doc.description;
    const canonicalUrl = `${window.location.origin}${doc.canonicalPath}`;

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
    updateOrCreateMeta('og:type', 'website', 'property');
    updateOrCreateMeta('og:url', canonicalUrl, 'property');

    // Robots meta: index только у непустого списка, не у шага карусели
    updateOrCreateMeta('robots', doc.robots);
  }

  // Добавляем JSON-LD разметку для списка статей
  function addBlogJsonLd() {
    // Удаляем старую разметку, если есть
    const oldScript = document.querySelector('script[type="application/ld+json"][data-blog-list]');
    if (oldScript) {
      oldScript.remove();
    }

    if (pages.value.length === 0) return;

    const doc = feedLandingDocument(route.query, {
      count: listMetaCount(),
      listShown: showBlogFeed.value && listMetaCount() > 0,
    });
    const blogJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Blog',
      name: doc.heading,
      description: doc.description,
      url: `${window.location.origin}${doc.canonicalPath}`,
      blogPost: pages.value
        .filter((page) => page.slug && typeof page.slug === 'string' && page.slug.trim() !== '')
        .slice(0, 10)
        .map((page) => {
          const url = `${window.location.origin}${listingPath(page.slug)}`;

          return {
            '@type': 'BlogPosting',
            headline: page.title || '',
            description: page.summary || '',
            datePublished: page.created_at || '',
            url: url,
          };
        }),
    };

    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute('data-blog-list', 'true');
    script.textContent = JSON.stringify(blogJsonLd);
    document.head.appendChild(script);
  }

  // Следим за изменением currentPageId/currentSlug и обновляем мета-теги
  watch(
    () => currentPageId.value || currentSlug.value,
    (newId) => {
      if (!newId) {
        // Если вернулись к списку, обновляем мета-теги для списка
        updateBlogMetaTags();
        addBlogJsonLd();
      }
    }
  );

  // Обновляем JSON-LD при загрузке страниц
  watch(
    () => pages.value,
    () => {
      if (!currentPageId.value && !currentSlug.value) {
        addBlogJsonLd();
      }
    },
    { immediate: true }
  );

  watch(showBlogFeed, (show) => {
    if (!show || currentSlug.value || currentPageId.value) return;
    const key = JSON.stringify(feedRequestParams());
    if (loadedFeedKey === key && pages.value.length) return;
    if (isLoading.value) return;
    loadPages();
  });

  watch(
    () => route.query,
    () => {
      if (currentPageId.value || currentSlug.value) return;
      const prev = { ...(catalogFacets.value || {}) };
      syncBlogFacetsFromLocation();
      const next = catalogFacets.value || {};
      const keys = new Set([...Object.keys(prev), ...Object.keys(next), 'owner']);
      const same = [...keys].every((k) => {
        if (k === 'owner') return true;
        return (prev[k] || '') === (next[k] || '');
      });
      if (!same) {
        catalogFacets.value = next;
      }
      // Каскад (карусель / типы): не дергать blog/all — он конкурирует с filters/available за PG.
      if (
        feedLanding.value
        || sectionLanding.value
        || typeStep.value
        || aboutSection.value
      ) {
        isLoading.value = false;
        loadingFeedKey = '';
        return;
      }
      if (
        pages.value.length &&
        !loadError.value &&
        JSON.stringify(feedRequestParams()) === loadedFeedKey
      )
        return;
      if (isLoading.value && JSON.stringify(feedRequestParams()) === loadingFeedKey) return;
      loadPages();
    },
    { deep: true }
  );

  /** Лента пересоздаётся при возврате из карточки — observer вешаем на новый sentinel. */
  watch(scrollSentinel, (el) => {
    if (el) setupScrollObserver();
  });

  watch(
    () => route.fullPath,
    () => {
      if (!isBlogListFeedRoute()) return;
      const fromRoute = catalogSelectionFromRoute(route);
      if (!fromRoute.section) return;
      if (!catalogFacets.value?.section) {
        catalogFacets.value = { ...emptyCatalogSelection(), ...fromRoute };
      }
    },
    { immediate: true }
  );

  onBeforeMount(() => {
    if (!currentSlug.value && !currentPageId.value) {
      syncBlogFacetsFromLocation();
    }
  });

  onMounted(async () => {
    if (!currentSlug.value && !currentPageId.value) syncBlogFacetsFromLocation();
    const accessPromise = !currentSlug.value
      ? Promise.all([ensureScreenAccessLoaded(), ensureActionAccessLoaded()])
      : Promise.resolve();
    await Promise.all([accessPromise, loadPages()]);

    if (route.query.subscribed === '1') {
      const query = catalogSelectionToQuery(catalogFacets.value, {});
      router.replace({ name: 'blog', query });
    }

    if (!currentPageId.value && !currentSlug.value) {
      updateBlogMetaTags();
      addBlogJsonLd();
    }
  });

  onBeforeUnmount(() => {
    if (scrollObserver) scrollObserver.disconnect();
  });
</script>

<style scoped>
  .blog-page {
    width: 100%;
    max-width: var(--feed-form-width, 640px);
    min-width: 0;
    margin: 0 auto;
    padding: var(--block-padding) var(--spacing-lg) 48px;
    min-height: calc(100vh - 200px);
    box-sizing: border-box;
    /* hidden сделал бы блок вторым скролл-контейнером внутри .main-content */
    overflow-x: clip;
  }

  .semantic-page-title {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .blog-feed__sentinel {
    height: 1px;
    width: 100%;
  }
  .blog-feed__more {
    text-align: center;
    color: var(--color-grey);
    font-size: var(--font-size-sm);
    padding: var(--spacing-md) 0;
  }
  .blog-page .blog-type-step {
    padding-top: 0;
    margin-bottom: 20px;
  }

  .blog-facet-empty {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-sm);
    align-items: flex-start;
    margin: 0 0 var(--spacing-md);
    padding: var(--spacing-sm) var(--spacing-md);
    border: 1px dashed var(--color-border, #ddd);
    border-radius: var(--radius-sm, 6px);
  }

  .blog-page--landing {
    max-width: 1320px;
  }

  .blog-page--article {
    max-width: 920px;
    padding-top: var(--spacing-xl);
  }

  .loading-state,
  .empty-state,
  .error-state {
    text-align: center;
    padding: 60px var(--spacing-lg);
    max-width: 100%;
    box-sizing: border-box;
  }

  .error-icon {
    font-size: 2.5rem;
    color: var(--color-danger, #c0392b);
    margin-bottom: var(--spacing-md);
    opacity: 0.85;
  }

  .error-state h3 {
    color: var(--color-dark);
    margin: 0 0 var(--spacing-sm);
    font-size: var(--font-size-xl);
    font-weight: 700;
  }

  .error-state p {
    color: var(--color-grey);
    margin: 0 0 var(--spacing-lg);
    font-size: var(--font-size-md);
  }

  .retry-button {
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

  .loading-spinner {
    border: 3px solid var(--color-light);
    border-top: 3px solid var(--color-primary);
    border-radius: 50%;
    width: 40px;
    height: 40px;
    animation: spin 1s linear infinite;
    margin: 0 auto var(--spacing-lg);
  }

  @keyframes spin {
    0% {
      transform: rotate(0deg);
    }
    100% {
      transform: rotate(360deg);
    }
  }

  .empty-icon {
    display: flex;
    justify-content: center;
    margin-bottom: var(--spacing-md);
    color: var(--color-grey);
    opacity: 0.7;
  }

  .empty-icon :deep(.blog-glyph) {
    width: 2.5rem;
    height: 2.5rem;
  }

  .empty-state h3 {
    color: var(--color-dark);
    margin: 0 0 var(--spacing-sm);
    font-size: var(--font-size-xl);
    font-weight: 700;
  }

  .empty-state p {
    color: var(--color-grey);
    margin: 0 0 var(--spacing-lg);
    font-size: var(--font-size-md);
  }

  .blog-new-post,
  .empty-create {
    flex-shrink: 0;
    height: 42px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--radius-lg);
    background: var(--color-primary);
    color: #fff;
    font-size: var(--font-size-sm);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .blog-new-post:hover,
  .empty-create:hover {
    opacity: 0.92;
  }

  .blog-new-post--waiting,
  .blog-new-post--waiting:hover {
    background: var(--color-grey-light, #d1d5db);
    color: var(--color-grey, #6b7280);
    cursor: not-allowed;
    opacity: 1;
  }

  .blog-feed {
    display: flex;
    flex-direction: column;
    gap: 0;
    min-width: 0;
    width: 100%;
    max-width: 100%;
    overflow-x: hidden;
  }

  /* Плитка: колонки по фактической ширине ленты (сайдбар сужает её независимо от окна) */
  .blog-page--grid {
    max-width: 1320px;
    container-type: inline-size;
  }

  .blog-page--compact-application {
    max-width: calc(
      var(--feed-form-width, 640px) + var(--spacing-lg, 24px) + var(--spacing-lg, 24px)
    );
  }

  .blog-feed--grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    column-gap: 20px;
    /* Карточки в рамке — одной высоты в ряду */
    align-items: stretch;
  }

  .blog-feed--grid .blog-feed__sentinel,
  .blog-feed--grid .blog-feed__more {
    grid-column: 1 / -1;
  }

  @container (max-width: 1100px) {
    .blog-feed--grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @container (max-width: 820px) {
    .blog-feed--grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .article-view {
    margin-top: 0;
    max-width: 100%;
    min-width: 0;
    width: 100%;
    overflow-x: hidden;
  }

  /* По колонке DocsContent: max-width 900px, поля 40px (на телефоне 0) */
  .article-filters {
    max-width: 900px;
    margin: 0 auto;
    padding: 0 40px;
  }

  @media (max-width: 768px) {
    .article-filters {
      padding: 0;
    }
  }

  @media (max-width: 768px) {
    .blog-page {
      padding: var(--block-padding-mobile) 8px 40px;
    }

    .blog-page--article {
      padding-left: 8px;
      padding-right: 8px;
    }
  }

  @media (max-width: 480px) {
    .blog-page {
      padding: var(--spacing-sm) 8px 40px;
    }

    .loading-state,
    .empty-state,
    .error-state {
      padding-left: var(--spacing-sm);
      padding-right: var(--spacing-sm);
    }
  }

  /* TZ package R — .actions не включать: ломает строку карточки блога */
  @media (max-width: 768px) {
    .page,
    .panel,
    .view,
    .container,
    [class*='container'],
    [class*='panel'],
    [class*='wrapper'],
    [class*='management'],
    [class*='settings'] {
      max-width: 100%;
      box-sizing: border-box;
    }
    .form-row,
    .row,
    .toolbar,
    .header-row,
    .filters {
      flex-wrap: wrap;
    }
    [class*='grid']:not(.blog-feed),
    .form-row {
      grid-template-columns: 1fr !important;
    }
  }
</style>
