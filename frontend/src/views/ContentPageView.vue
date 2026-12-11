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
    <div class="content-create-page page-with-close">
      <PageCloseButton :fallback="{ name: 'content-list' }" />
      <!-- Основной контент с тенью -->
      <div class="content-block">
        <form class="content-form" @submit.prevent="handleSubmit">
          <div v-if="isListingSimple && !isInfoPage" ref="listingCatalogSectionEl" class="form-section">
            <h2>{{ t('content.editor.catalogFilters') }}</h2>
            <p v-if="catalogShowErrors && catalogMissing.length" class="listing-catalog-error">
              {{ t('content.editor.catalogRequired', { fields: catalogMissing.join(', ') }) }}
            </p>
            <CatalogEntityAttrsEditor
              v-model:brand-custom="listingBrandCustom"
              :section-id="catalogSectionId"
              :attrs="catalogAttrs"
              :disabled="isSubmitting"
              :hidden-section-slugs="hiddenSectionSlugs"
              :hidden-attr-keys="listingCreateHiddenAttrKeys"
              required
              :show-errors="catalogShowErrors"
              @update:section-id="onListingSectionChange"
              @update:attrs="onListingAttrsChange"
              @missing="catalogMissing = $event"
            />
          </div>

          <!-- Параметры документа (не блог) / чипы каталога (блог) -->
          <div v-if="!isListingSimple" class="form-section">
            <h2>{{ t('content.editor.documentParams') }}</h2>
            <div class="form-group">
              <label for="visibility">{{ t('content.editor.visibility') }}</label>
              <select v-model="form.visibility" id="visibility" class="form-select">
                <option value="public">{{ t('content.editor.visibilityPublic') }}</option>
                <option value="internal">{{ t('content.editor.visibilityInternal') }}</option>
              </select>
            </div>
            <div class="form-group" v-if="form.visibility === 'internal'">
              <label for="required-permission">{{ t('content.editor.accessLevel') }}</label>
              <select
                v-model="form.requiredPermission"
                id="required-permission"
                class="form-select"
              >
                <option value="">{{ t('content.editor.selectRole') }}</option>
                <option :value="PERMISSIONS.VIEW_BASIC_DOCS">{{ t('content.editor.roleUser') }}</option>
                <option :value="PERMISSIONS.VIEW_LEGAL_DOCS">{{ t('content.editor.roleReader') }}</option>
                <option :value="PERMISSIONS.MANAGE_LEGAL_DOCS">{{ t('content.editor.roleEditor') }}</option>
              </select>
            </div>
            <div class="form-group">
              <label for="format">{{ t('content.editor.format') }}</label>
              <select v-model="form.format" id="format" class="form-select">
                <option value="html">{{ t('content.editor.formatHtml') }}</option>
                <option value="pdf" disabled>{{ t('content.editor.formatPdfSoon') }}</option>
                <option value="image" disabled>{{ t('content.editor.formatImageSoon') }}</option>
              </select>
            </div>
            <div class="form-group" v-if="form.visibility === 'public'">
              <label class="checkbox-label">
                <input
                  v-model="form.showInBlog"
                  type="checkbox"
                  class="form-checkbox"
                />
                <span>{{ t('content.editor.showInBlog') }}</span>
              </label>
              <p class="form-hint">
                {{ t('content.editor.showInBlogHint') }}
              </p>
            </div>
            <div class="form-group" v-if="form.visibility === 'public' && form.showInBlog">
              <span class="form-label-text">{{ t('content.editor.feedFilters') }}</span>
              <p class="form-hint">{{ t('content.editor.feedFiltersHint') }}</p>
              <div v-if="feedFilterOptionsError" class="form-hint form-hint--error">
                {{ feedFilterOptionsError }}
              </div>
              <div v-else-if="!feedFilterOptions.length" class="form-hint">
                {{ t('content.editor.feedFiltersEmpty') }}
              </div>
              <div v-else class="feed-filters-checkboxes">
                <label
                  v-for="flt in feedFilterOptions"
                  :key="flt.id"
                  class="checkbox-label"
                >
                  <input
                    type="checkbox"
                    class="form-checkbox"
                    :value="flt.id"
                    v-model="form.feedFilterIds"
                  />
                  <span>{{ flt.label_ru || flt.label_en || flt.slug }}</span>
                </label>
              </div>
            </div>
            <div class="form-group" v-if="form.visibility === 'public' && form.showInBlog">
              <span class="form-label-text">{{ t('content.editor.catalogFilters') }}</span>
              <p class="form-hint">{{ t('content.editor.catalogFiltersHint') }}</p>
              <CatalogEntityAttrsEditor
                v-model:section-id="catalogSectionId"
                v-model:attrs="catalogAttrs"
                :hidden-section-slugs="hiddenSectionSlugs"
              />
            </div>
            <p class="form-hint">
              {{ t('content.editor.variablesHint') }}
            </p>
          </div>

          <!-- 1. Галерея (пост блога) -->
          <div v-if="isInfoPage" class="form-section">
            <h2>{{ t('blog.about.editor.sectionTitle') }}</h2>
            <InfoSlidesEditor v-model="infoSlides" :disabled="isSubmitting" />
          </div>
          <div v-else-if="isListingSimple" class="form-section">
            <h2>{{ t('content.listingGallery.sectionTitle') }}</h2>
            <div class="form-group">
              <ListingMediaGallery
                v-model="listingMedia"
                v-model:share-preview="sharePreview"
                :disabled="isSubmitting"
                :media-draft="listingMediaDraft"
                :draft-photo-target="8"
              />
            </div>
          </div>

          <!-- 2. Название и описание -->
          <div class="form-section">
            <h2>{{ t('content.editor.mainInfo') }}</h2>
            <div class="form-group">
              <label for="title">{{ isListingSimple ? t('content.editor.pageTitlePlain') : t('content.editor.pageTitle') }}</label>
              <input
                v-if="isListingSimple && !isInfoPage"
                v-model="listingTitleBase"
                id="title"
                type="text"
                :placeholder="t('content.listingGallery.titlePlaceholder')"
                class="form-input"
                @input="onListingTitleBaseInput"
              />
              <input 
                v-else
                v-model="form.title" 
                id="title" 
                type="text" 
                :required="!isListingSimple || isInfoPage"
                :placeholder="isListingSimple ? t('content.listingGallery.titlePlaceholder') : t('content.editor.pageTitlePlaceholder')"
                class="form-input"
                @input="onMainTitleInput"
              />
              <p v-if="isListingSimple && !isInfoPage && form.title.trim()" class="form-hint">
                {{ t('content.listingGallery.fullTitleHint', { title: form.title }) }}
              </p>
            </div>
            <div class="form-group">
              <label for="summary">{{ isListingSimple ? t('content.editor.summaryPlain') : t('content.editor.summary') }}</label>
              <textarea 
                v-model="form.summary" 
                id="summary" 
                :required="!isListingSimple"
                rows="3" 
                :placeholder="isListingSimple ? t('content.listingGallery.summaryPlaceholder') : t('content.editor.summaryPlaceholder')"
                class="form-textarea"
                @input="onMainSummaryInput"
              />
            </div>
            <div v-if="isInfoPage" class="form-group">
              <label for="info-order-index">{{ t('blog.about.editor.orderLabel') }}</label>
              <input
                id="info-order-index"
                v-model.number="infoOrderIndex"
                type="number"
                min="0"
                step="1"
                class="form-input"
                :disabled="isSubmitting"
              />
              <p class="form-hint">{{ t('blog.about.editor.orderHint') }}</p>
            </div>
            <div v-if="isInfoPage" class="form-group">
              <label class="checkbox-label">
                <input
                  v-model="listingCarouselTail"
                  type="checkbox"
                  class="form-checkbox"
                  :disabled="isSubmitting"
                />
                <span>{{ t('blog.about.editor.listingTail') }}</span>
              </label>
              <p class="form-hint">{{ t('blog.about.editor.listingTailHint') }}</p>
            </div>
            <div v-if="isListingSimple && !isInfoPage" class="form-group">
              <label for="listing-price">{{ t('content.listingGallery.priceLabel') }}</label>
              <input
                id="listing-price"
                v-model="listingPrice"
                type="text"
                class="form-input"
                maxlength="120"
                :placeholder="t('content.listingGallery.pricePlaceholder')"
                :disabled="isSubmitting"
              />
            </div>
            <div v-if="!isListingSimple" class="form-group">
              <label for="category">{{ t('content.editor.category') }}</label>
              <div class="category-select-wrapper">
                <select 
                  v-model="form.category" 
                  id="category" 
                  class="form-select"
                >
                  <option value="">{{ t('content.editor.noCategory') }}</option>
                  <option v-for="cat in categories" :key="cat" :value="cat">
                    {{ cat }}
                  </option>
                </select>
                <button 
                  type="button" 
                  class="btn btn-outline btn-add-section"
                  @click="handleAddSection"
                >
                  <UiGlyph name="plus" />
                  {{ t('content.editor.addCategory') }}
                </button>
              </div>
            </div>
          </div>

          <!-- 3. Редактор (у карточки «О компании» текст страницы собирает сервер из слайдов) -->
          <div v-if="!isInfoPage" class="form-section">
            <h2>{{ t('content.editor.contentSection') }}</h2>
            <div v-if="isListingSimple || form.format === 'html'" class="form-group">
              <label for="content">{{ isListingSimple ? t('content.editor.mainContentPlain') : t('content.editor.mainContent') }}</label>
              <RichTextEditor
                v-model="form.content"
                :placeholder="t('content.editor.mainContentPlaceholder')"
              />
              <div class="content-stats">
                <span>{{ t('content.editor.wordCount', { count: wordCount }) }}</span>
                <span>{{ t('content.editor.charCount', { count: characterCount }) }}</span>
              </div>
            </div>
            <div class="form-group" v-else>
              <label for="file">{{ t('content.editor.file') }}</label>
              <input id="file" type="file" accept="application/pdf,image/png,image/jpeg" @change="onFileChange" class="form-input" />
              <p class="form-hint" v-if="fileName">{{ t('content.editor.fileSelected', { name: fileName }) }}</p>
            </div>
          </div>

          <!-- SEO настройки -->
          <div class="form-section">
            <h2>{{ t('content.editor.seoSettings') }}</h2>
            <div class="form-group">
              <label for="seo-title">Meta Title</label>
              <input
                v-model="form.seo.title"
                id="seo-title"
                type="text"
                :readonly="isListingSimple"
                :placeholder="t('content.editor.seoTitlePlaceholder')"
                class="form-input"
                @input="seoManual.title = true"
              />
            </div>
            <div class="form-group">
              <label for="seo-description">Meta Description</label>
              <textarea
                v-model="form.seo.description"
                id="seo-description"
                rows="3"
                :readonly="isListingSimple"
                :placeholder="t('content.editor.seoDescPlaceholder')"
                class="form-textarea"
                @input="seoManual.description = true"
              />
            </div>
            <div class="form-group">
              <label for="seo-keywords">Keywords</label>
              <input
                v-model="form.seo.keywords"
                id="seo-keywords"
                type="text"
                :readonly="isListingSimple"
                :placeholder="t('content.editor.seoKeywordsPlaceholder')"
                class="form-input"
                @input="seoManual.keywords = true"
              />
              <p v-if="isListingSimple" class="form-hint">{{ t('content.listingGallery.keywordsHint') }}</p>
            </div>
            <div v-if="!isListingSimple" class="form-group">
              <label for="seo-og-image">{{ t('content.editor.seoOgImage') }}</label>
              <p class="form-hint">{{ t('content.editor.seoOgImageHint') }}</p>
              <div class="og-image-row">
                <button
                  id="seo-og-image"
                  type="button"
                  class="btn btn-primary"
                  :disabled="ogImageUploading"
                  @click="openOgPicker"
                >
                  {{ t('content.editor.seoOgImagePick') }}
                </button>
                <button
                  v-if="form.seo.og_image"
                  type="button"
                  class="btn btn-outline og-image-clear"
                  :disabled="ogImageUploading"
                  @click="clearOgImage"
                >
                  {{ t('content.editor.seoOgImageClear') }}
                </button>
              </div>
              <p v-if="ogImageUploading" class="form-hint">{{ t('content.editor.seoOgImageUploading') }}</p>
              <div v-if="ogImagePreviewUrl" class="og-image-preview">
                <img :src="ogImagePreviewUrl" :alt="t('content.editor.seoOgImage')" />
              </div>
              <ContentMediaPickerModal
                :open="ogPickerOpen"
                kind="image"
                @cancel="closeOgPicker"
                @device="onOgPickerDevice"
                @select="onOgPickerSelect"
              />
              <input
                ref="ogImageInputRef"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                class="og-image-hidden-file"
                @change="onOgImageChange"
              >
            </div>
          </div>


          <div v-if="isListingSimple && !isInfoPage" class="form-section">
            <div class="form-group">
              <label for="listing-term">{{ t('content.listingTerm.label') }}</label>
              <select id="listing-term" v-model="listingTermDays" class="form-select" :disabled="isSubmitting">
                <option v-for="opt in listingTermSelectOptions" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
              <p class="form-hint">{{ t('content.listingTerm.hint') }}</p>
              <p v-if="listingTermStatus" class="form-hint">{{ listingTermStatus }}</p>
            </div>
          </div>

          <!-- Кнопки действий -->
          <div class="form-actions">
            <button type="button" class="btn btn-outline" :disabled="isSubmitting" @click="openPreview">
              <UiGlyph name="eye" />
              {{ t('content.editor.preview') }}
            </button>
            <button
              v-if="isListingSimple"
              type="button"
              class="btn btn-outline"
              :disabled="isSubmitting"
              @click="saveDraft"
            >
              {{ t('content.editor.saveDraft') }}
            </button>
            <button type="submit" class="btn btn-primary" :disabled="isSubmitting">
              <UiGlyph name="globe" />
              {{ submitButtonLabel }}
            </button>
            <template v-if="canModerate && isEditMode && form.status === 'pending'">
              <button type="button" class="btn btn-primary" :disabled="isSubmitting" @click="moderateApprove">
                {{ t('content.moderation.approve') }}
              </button>
              <button type="button" class="btn btn-outline" :disabled="isSubmitting" @click="moderateReturn">
                {{ t('content.moderation.return') }}
              </button>
            </template>
          </div>
        </form>
      </div>
    </div>
    <Teleport to="body">
      <div
        v-if="previewOpen"
        class="preview-overlay"
        @click.self="closePreview"
      >
        <div class="preview-dialog" role="dialog" aria-modal="true" :aria-label="t('content.editor.preview')">
          <div class="preview-dialog__bar">
            <div class="preview-dialog__bar-text">
              <strong>{{ t('content.editor.preview') }}</strong>
              <span>{{ t('content.editor.previewNotPublished') }}</span>
            </div>
            <button type="button" class="preview-dialog__close" @click="closePreview">
              {{ t('common.close') }}
            </button>
          </div>
          <div class="preview-dialog__body">
            <p v-if="!isListingSimple && form.format !== 'html'" class="preview-dialog__empty">
              {{ t('content.editor.previewFileOnly') }}
            </p>
            <article v-else-if="isInfoPage" class="preview-listing-post">
              <AboutInfoCarousel
                v-if="infoSlides.length"
                :carousel="{ title: form.title.trim(), slides: infoSlides }"
                bare
              />
              <p v-else class="preview-dialog__empty">{{ t('blog.about.editor.empty') }}</p>
            </article>
            <article v-else-if="isListingSimple" class="preview-listing-post">
              <div v-if="listingMediaHasSlides" class="preview-listing-post__media">
                <ListingMediaCarousel
                  :media="listingMedia"
                  :alt="form.title"
                  :tail-slides="listingTailSlides"
                />
              </div>
              <h1 class="preview-listing-post__title">
                {{ form.title.trim() || t('content.listingGallery.titlePlaceholder') }}
              </h1>
              <p v-if="form.summary.trim()" class="preview-listing-post__summary">{{ form.summary }}</p>
              <div v-if="listingPreviewTags.length" class="preview-listing-post__tags">
                <span
                  v-for="(tag, idx) in listingPreviewTags"
                  :key="`pt-${idx}`"
                  class="preview-listing-post__tag"
                >{{ tag }}</span>
              </div>
              <!-- eslint-disable-next-line vue/no-v-html -->
              <div
                v-if="previewHtml"
                class="preview-article__content"
                v-html="previewHtml"
              />
              <p v-else class="preview-dialog__empty">{{ t('content.editor.previewEmpty') }}</p>
            </article>
            <article v-else class="preview-article">
              <h1>{{ form.title.trim() || t('content.editor.pageTitlePlaceholder') }}</h1>
              <p v-if="form.summary.trim()" class="preview-article__summary">{{ form.summary }}</p>
              <!-- eslint-disable-next-line vue/no-v-html -->
              <div
                v-if="previewHtml"
                class="preview-article__content"
                v-html="previewHtml"
              />
              <p v-else class="preview-dialog__empty">{{ t('content.editor.previewEmpty') }}</p>
            </article>
          </div>
        </div>
      </div>
    </Teleport>
  </BaseLayout>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import BaseLayout from '../components/BaseLayout.vue';
import PageCloseButton from '../components/PageCloseButton.vue';
import RichTextEditor from '../components/editor/RichTextEditor.vue';
import ContentMediaPickerModal from '../components/content/ContentMediaPickerModal.vue';
import ListingMediaGallery from '../components/content/ListingMediaGallery.vue';
import ListingMediaCarousel from '../components/blog/ListingMediaCarousel.vue';
import InfoSlidesEditor from '../components/content/InfoSlidesEditor.vue';
import AboutInfoCarousel from '../components/blog/AboutInfoCarousel.vue';
import { INFO_SECTION_SLUGS, isInfoSection } from '../constants/infoSections';
import pagesService from '../services/pagesService';
import { useListingCarouselTail } from '../composables/useListingCarouselTail';
import blogFeedService from '../services/blogFeedService';
import CatalogEntityAttrsEditor from '../components/catalog/CatalogEntityAttrsEditor.vue';
import {
  CATALOG_BRAND_KEY,
  CATALOG_OTHER_BRAND,
  catalogEntityPayloadFromEditor,
  catalogSelectionFromQuery,
  catalogSelectionFromRoute,
  editorStateFromCatalog,
  fetchCatalogSections,
} from '../services/catalogFiltersService';
import { uploadContentMedia } from '../composables/useChunkedMediaUpload';
import { PERMISSIONS } from './permissions.js';
import { usePermissions } from '../composables/usePermissions';
import UiGlyph from '../components/UiGlyph.vue';
import { sanitizeCmsHtml, CMS_HTML_SANITIZE } from '../utils/sanitizeCmsHtml';
import { buildListingTitle, buildListingMetaTitle } from '../constants/listingSeo';
import {
  DEFAULT_LISTING_TERM_DAYS,
  LISTING_TERM_PERMANENT,
  listingTermOptions,
  normalizeListingTerm,
} from '../utils/listingTerm';
import { useAuthContext } from '@/composables/useAuth';
import { listingPath } from '@/constants/listingsPath';
const LISTING_DEAL_KEY = 'Сделка';

// Props
const props = defineProps({
  isAuthenticated: {
    type: Boolean,
    default: false
  },
  identities: {
    type: Array,
    default: () => []
  },
  tokenBalances: {
    type: Object,
    default: () => ({})
  },
  isLoadingTokens: {
    type: Boolean,
    default: false
  }
});

// Emits
const emit = defineEmits(['auth-action-completed']);

const router = useRouter();
const route = useRoute();
const { t, locale } = useI18n();
const PERMISSIONS_REF = PERMISSIONS; // для шаблона
const {
  userId: authUserIdRef,
  email: authEmailRef,
  userAccessLevel: authAccessLevelRef,
} = useAuthContext();
const authUserId = computed(() => authUserIdRef.value);
const isB2b4Agent = computed(() => {
  const email = String(authEmailRef.value || '').trim().toLowerCase();
  return authAccessLevelRef.value?.level === 'readonly' && email.endsWith('@b2-b4.com');
});

const { listingTailSlides, ensureTail } = useListingCarouselTail();

// Проверка прав доступа
const { hasPermission } = usePermissions();
const canEditContent = computed(() =>
  hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS)
  || hasPermission(PERMISSIONS.CREATE_OWN_ARTICLES)
  || hasPermission(PERMISSIONS.VIEW_DOMAIN_ARTICLES)
  || hasPermission(PERMISSIONS.APPROVE_DOMAIN_PUBLICATIONS)
);
const canModerate = computed(() => hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS));
const submitButtonLabel = computed(() => {
  if (isSubmitting.value) {
    return canModerate.value || isListingSimple.value
      ? t('content.editor.publishing')
      : t('content.moderation.submitting');
  }
  if (canModerate.value || isListingSimple.value) return t('content.editor.publish');
  return t('content.moderation.submitForReview');
});

// Режим редактирования
const isEditMode = computed(() => !!route.query.edit);
const editId = computed(() => route.query.edit);

/** Флаги создания страницы из URL — до первого рендера, без ожидания loadCategories. */
function createPageFlagsFromRoute(routeOrQuery) {
  const query = routeOrQuery?.query != null ? routeOrQuery.query : routeOrQuery;
  const vis = query.visibility;
  let visibility = 'public';
  if (vis === 'internal' || vis === 'public') {
    visibility = vis;
  }
  let showInBlog = false;
  const blogFlag = query.show_in_blog ?? query.showInBlog;
  if (blogFlag === '1' || blogFlag === 'true' || blogFlag === true) {
    showInBlog = true;
    visibility = 'public';
  } else if (vis === 'public') {
    showInBlog = true;
  }
  const fromQuery = routeOrQuery?.query != null
    ? catalogSelectionFromRoute(routeOrQuery)
    : catalogSelectionFromQuery(query);
  if (fromQuery.section || Object.keys(fromQuery).some((k) => k !== 'section' && fromQuery[k])) {
    showInBlog = true;
    visibility = 'public';
  }
  return { visibility, showInBlog };
}

const initialCreatePageFlags = isEditMode.value ? null : createPageFlagsFromRoute(route);

// Состояние формы
const form = ref({
  title: '',
  summary: '',
  content: '',
  seo: {
    title: '',
    description: '',
    keywords: '',
    og_image: ''
  },
  settings: {
    autoPublish: false
  },
  status: 'draft',
  visibility: initialCreatePageFlags?.visibility ?? 'public',
  requiredPermission: '',
  format: 'html',
  category: '',
  showInBlog: initialCreatePageFlags?.showInBlog ?? false,
  feedFilterIds: []
});

const catalogSectionId = ref('');
const catalogAttrs = ref([]);
const catalogSectionLabel = ref('');
/** Название раздела для заголовка объявления — всегда по-русски, независимо от языка UI. */
const catalogSectionLabelRu = ref('');
/** Объявление ленты: упрощённый UI (формат скрыт, фильтры чипами, галерея). */
const isListingSimple = computed(() => (
  form.value.visibility === 'public' && form.value.showInBlog === true
));
/** Только /content/create: скрыть «Сделка». Редактирование не трогаем. */
const listingCreateHiddenAttrKeys = computed(() => (
  !isEditMode.value && isListingSimple.value ? [LISTING_DEAL_KEY] : []
));
const listingMedia = ref({ photos: [], video: null });
const sharePreview = ref(null);
const listingTermDays = ref(DEFAULT_LISTING_TERM_DAYS);
/** Срок и конец срока с сервера: бессрочно в списке, если его уже выставил редактор. */
const savedListingTerm = ref(null);
const listingPublishedUntil = ref(null);
const listingTermSelectOptions = computed(() => listingTermOptions(t, {
  canSetPermanent: canModerate.value,
  current: savedListingTerm.value,
}));
const listingTermStatus = computed(() => {
  if (form.value.status !== 'published') return '';
  if (Number(savedListingTerm.value) === LISTING_TERM_PERMANENT) return t('content.listingTerm.untilPermanent');
  if (!listingPublishedUntil.value) return '';
  const date = new Date(listingPublishedUntil.value).toLocaleString(locale.value === 'en' ? 'en-GB' : 'ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return t('content.listingTerm.until', { date });
});

function applySavedListingTerm(page) {
  if (!page) return;
  if (page.listing_term_days != null) {
    savedListingTerm.value = Number(page.listing_term_days);
    listingTermDays.value = normalizeListingTerm(page.listing_term_days);
  }
  listingPublishedUntil.value = page.published_until || null;
}
const listingMediaDraft = computed(() => form.value.settings?.listing_media_draft === true);
const listingFilterKeys = ref([]);
/** Название объявления без тегов (settings.listing_title_base); title = название — теги. */
const listingTitleBase = ref('');
const listingPrice = ref('');
const catalogSectionSlug = ref('');
/** Карточка «О компании»: вместо галереи, цены и срока — слайды и позиция в разделе (ведут только редакторы) */
const isInfoPage = computed(() => isListingSimple.value && isInfoSection(catalogSectionSlug.value));
/** Как на API страниц: раздел «О компании» — только с MANAGE_LEGAL_DOCS */
const hiddenSectionSlugs = computed(() => (canModerate.value ? [] : [...INFO_SECTION_SLUGS]));
const infoSlides = computed({
  get: () => (Array.isArray(form.value.settings?.info_slides) ? form.value.settings.info_slides : []),
  set: (slides) => {
    form.value.settings = { ...(form.value.settings || {}), info_slides: slides };
  },
});
const listingCarouselTail = computed({
  get: () => form.value.settings?.listing_carousel_tail === true,
  set: (on) => {
    const next = { ...(form.value.settings || {}) };
    if (on) next.listing_carousel_tail = true;
    else delete next.listing_carousel_tail;
    form.value.settings = next;
  },
});
const infoOrderIndex = ref(0);

const listingPreviewTags = computed(() => catalogFacetParts());

const listingCatalogSectionEl = ref(null);
const catalogMissing = ref([]);
const catalogShowErrors = ref(false);
/** «Другой бренд»: название бренда от автора, админ добавляет его в справочник после проверки. */
const listingBrandCustom = computed({
  get: () => String(form.value.settings?.listing_brand_custom || ''),
  set: (value) => {
    const next = { ...(form.value.settings || {}), listing_brand_custom: value };
    delete next.listing_brand_custom_status;
    form.value.settings = next;
  },
});

function syncListingBrandCustomSettings() {
  const brand = (catalogAttrs.value || []).find((a) => a?.key === CATALOG_BRAND_KEY)?.value;
  const next = { ...(form.value.settings || {}) };
  if (brand === CATALOG_OTHER_BRAND && String(next.listing_brand_custom || '').trim()) {
    next.listing_brand_custom = String(next.listing_brand_custom).trim();
  } else {
    delete next.listing_brand_custom;
    delete next.listing_brand_custom_status;
  }
  form.value.settings = next;
}

const listingMediaHasSlides = computed(() => {
  const photos = Array.isArray(listingMedia.value?.photos)
    ? listingMedia.value.photos.filter(Boolean)
    : [];
  return photos.length > 0 || Boolean(listingMedia.value?.video);
});
const seoManual = ref({ title: false, description: false, keywords: false });
const mainManual = ref({ title: false, summary: false });
const feedFilterOptions = ref([]);
const feedFilterOptionsError = ref('');

function catalogFacetParts() {
  const parts = [];
  if (catalogSectionLabel.value) parts.push(catalogSectionLabel.value);
  const map = {};
  for (const row of catalogAttrs.value || []) {
    if (row?.key && row?.value) map[row.key] = String(row.value).trim();
  }
  const keys = listingFilterKeys.value.length
    ? listingFilterKeys.value
    : Object.keys(map);
  for (const key of keys) {
    if (map[key]) parts.push(map[key]);
  }
  return parts;
}

function syncAutoFillFromCatalog({ forceMain = false } = {}) {
  if (isEditMode.value && !isListingSimple.value) return;
  const parts = catalogFacetParts();
  const joinedKw = parts.length ? parts.join(', ') : '';

  // Объявление ленты: title = название — теги фильтров; summary пишет автор и зеркалится в Meta.
  if (isListingSimple.value) {
    form.value.seo.keywords = joinedKw;
    if (!isInfoPage.value) applyListingTitle();
    return;
  }

  if (!parts.length) return;
  const joinedTitle = parts.join(' · ');
  if (forceMain || (!mainManual.value.title && !String(form.value.title || '').trim())) {
    form.value.title = joinedTitle;
  }
  if (forceMain || (!mainManual.value.summary && !String(form.value.summary || '').trim())) {
    form.value.summary = joinedKw;
  }
  if (!seoManual.value.title) {
    form.value.seo.title = String(form.value.title || '').trim() || joinedTitle;
  }
  if (!seoManual.value.description) {
    form.value.seo.description = String(form.value.summary || '').trim() || joinedKw;
  }
  if (!seoManual.value.keywords) {
    form.value.seo.keywords = joinedKw;
  }
}

/** На create поле «Сделка» скрыто и не записывается в attrs. */
function withForcedListingDeal(attrs) {
  if (isEditMode.value || !isListingSimple.value) {
    return Array.isArray(attrs) ? attrs : [];
  }
  return (Array.isArray(attrs) ? attrs : [])
    .filter((a) => a?.key && a.key !== LISTING_DEAL_KEY)
    .map((a) => ({ key: a.key, value: String(a.value || '') }));
}

async function onListingSectionChange(id) {
  catalogSectionId.value = id || '';
  catalogAttrs.value = withForcedListingDeal([]);
  catalogSectionLabel.value = '';
  catalogSectionLabelRu.value = '';
  catalogSectionSlug.value = '';
  listingFilterKeys.value = [];
  if (id) {
    try {
      const sections = await fetchCatalogSections({ all: 0 });
      const match = sections.find((s) => s.id === id);
      if (match && catalogSectionId.value === id) {
        catalogSectionSlug.value = match.slug || '';
        catalogSectionLabel.value = locale.value === 'en'
          ? (match.label_en || match.label_ru || match.slug)
          : (match.label_ru || match.label_en || match.slug);
        catalogSectionLabelRu.value = match.label_ru || match.label_en || match.slug;
        listingFilterKeys.value = Array.isArray(match.filter_keys) ? match.filter_keys : [];
      }
    } catch {
      /* ignore */
    }
  }
  syncAutoFillFromCatalog();
}

function onListingAttrsChange(list) {
  catalogAttrs.value = withForcedListingDeal(list);
  syncAutoFillFromCatalog();
}

function stripWmQuery(url) {
  return String(url || '')
    .replace(/[?&]wm=1\b/g, '')
    .replace(/\?&/, '?')
    .replace(/[?&]$/, '');
}

function guessVideoMime(url, fileType) {
  if (fileType && String(fileType).startsWith('video/')) return fileType;
  const p = stripWmQuery(url).split('?')[0].toLowerCase();
  if (p.endsWith('.webm')) return 'video/webm';
  if (p.endsWith('.ogg') || p.endsWith('.ogv')) return 'video/ogg';
  if (p.endsWith('.mov')) return 'video/quicktime';
  return 'video/mp4';
}

function isLegacyListingMediaHtml(html) {
  const raw = String(html || '');
  if (!/<div[^>]*class=["'][^"']*listing-media/.test(raw)) return false;
  const stripped = raw
    .replace(/<div[^>]*class=["'][^"']*listing-media[^"']*["'][^>]*>[\s\S]*?<\/div>/i, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, '')
    .replace(/\s+/g, '')
    .trim();
  return stripped.length === 0;
}

function resolveSharePreviewForSave(photos, video) {
  const raw = sharePreview.value;
  const url = raw?.url ? stripWmQuery(raw.url) : '';
  const type = raw?.type;
  const photoMatch = (photos || []).find((p) => stripWmQuery(p) === url);
  if (type === 'image' && photoMatch) {
    return { type: 'image', url: photoMatch };
  }
  if (type === 'video' && video && stripWmQuery(video) === url) {
    return { type: 'video', url: video, mime: guessVideoMime(video, raw?.mime) };
  }
  if (photos[0]) return { type: 'image', url: photos[0] };
  if (video) return { type: 'video', url: video, mime: guessVideoMime(video, raw?.mime) };
  return null;
}

function listingPriceForApi() {
  const text = String(listingPrice.value || '').trim();
  return text || null;
}

function applyListingMediaToForm() {
  const photos = Array.isArray(listingMedia.value?.photos) ? listingMedia.value.photos.filter(Boolean) : [];
  const video = listingMedia.value?.video || null;
  const share = resolveSharePreviewForSave(photos, video);
  form.value.format = 'html';
  if (share?.type === 'image') {
    form.value.seo.og_image = share.url;
  } else if (share?.type === 'video') {
    form.value.seo.og_image = photos[0] || '';
  } else {
    form.value.seo.og_image = '';
  }
  const nextSettings = {
    ...(form.value.settings || {}),
    autoPublish: false,
    compose_mode: 'listing',
    listing_media: { photos, video },
    listing_title_base: String(listingTitleBase.value || '').trim(),
  };
  if (share) nextSettings.share_preview = share;
  else delete nextSettings.share_preview;
  form.value.settings = nextSettings;
}

function listingTitleEntries() {
  const map = {};
  for (const row of catalogAttrs.value || []) {
    if (row?.key && row?.value) map[row.key] = String(row.value).trim();
  }
  const keys = listingFilterKeys.value.length ? listingFilterKeys.value : Object.keys(map);
  return keys.filter((key) => map[key]).map((key) => ({ key, value: map[key] }));
}

function applyListingTitle() {
  form.value.title = buildListingTitle(
    listingTitleBase.value,
    catalogSectionLabelRu.value,
    listingTitleEntries(),
  );
  form.value.seo.title = buildListingMetaTitle(listingTitleBase.value, listingTitleEntries());
  if (String(form.value.summary || '').trim()) {
    form.value.seo.description = String(form.value.summary).trim();
  }
}

function onListingTitleBaseInput() {
  mainManual.value.title = true;
  applyListingTitle();
}

function onMainTitleInput() {
  mainManual.value.title = true;
  if (isListingSimple.value || !seoManual.value.title) {
    form.value.seo.title = String(form.value.title || '').trim();
  }
}

function onMainSummaryInput() {
  mainManual.value.summary = true;
  if (isListingSimple.value || !seoManual.value.description) {
    form.value.seo.description = String(form.value.summary || '').trim();
  }
}

async function loadFeedFilterOptions() {
  feedFilterOptionsError.value = '';
  try {
    const settings = await blogFeedService.getFeedSettings();
    feedFilterOptions.value = (settings.filters || [])
      .filter((f) => f.id != null && f.is_active !== false)
      .map((f) => ({
        id: f.id,
        slug: f.slug,
        label_ru: f.label_ru,
        label_en: f.label_en,
      }));
  } catch (e) {
    console.warn('[ContentPageView] feed filters:', e.message || e);
    feedFilterOptions.value = [];
    const status = e?.response?.status;
    feedFilterOptionsError.value =
      status === 403
        ? t('content.editor.feedFiltersForbidden')
        : (e?.response?.data?.error || e?.message || t('content.editor.feedFiltersLoadError'));
  }
}

// Список категорий
const categories = ref([]);

const isSubmitting = ref(false);
const fileBlob = ref(null);
const fileName = ref('');
const ogImageUploading = ref(false);
const ogImageInputRef = ref(null);
const ogPickerOpen = ref(false);

const ogImagePreviewUrl = computed(() => {
  const url = form.value.seo?.og_image;
  if (!url) return '';
  if (String(url).startsWith('http') || String(url).startsWith('data:')) return url;
  if (typeof window === 'undefined') return url;
  return `${window.location.origin}${String(url).startsWith('/') ? '' : '/'}${url}`;
});

const previewOpen = ref(false);
const previewHtml = computed(() => {
  const raw = form.value.content || '';
  if (!String(raw).trim()) return '';
  return sanitizeCmsHtml(raw, { config: CMS_HTML_SANITIZE });
});

function onPreviewKeydown(e) {
  if (e.key === 'Escape') closePreview();
}

function openPreview() {
  previewOpen.value = true;
}

function closePreview() {
  previewOpen.value = false;
}

watch(previewOpen, (open) => {
  if (typeof document === 'undefined') return;
  document.body.style.overflow = open ? 'hidden' : '';
  if (open) document.addEventListener('keydown', onPreviewKeydown);
  else document.removeEventListener('keydown', onPreviewKeydown);
});

function openOgPicker() {
  ogPickerOpen.value = true;
}

function closeOgPicker() {
  ogPickerOpen.value = false;
}

function onOgPickerDevice() {
  closeOgPicker();
  nextTick(() => {
    if (ogImageInputRef.value) ogImageInputRef.value.click();
  });
}

function onOgPickerSelect(item) {
  closeOgPicker();
  if (!item || !item.url) return;
  form.value.seo.og_image = item.url;
}

async function onOgImageChange(e) {
  const file = e.target?.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    alert(t('content.editor.seoOgImageInvalid'));
    e.target.value = '';
    return;
  }
  ogImageUploading.value = true;
  try {
    const data = await uploadContentMedia(file);
    const url = data && data.url;
    if (!url) {
      throw new Error(t('content.editor.seoOgImageUploadError'));
    }
    form.value.seo.og_image = url;
  } catch (error) {
    console.error('[ContentPageView] og image upload:', error);
    alert(
      error?.response?.data?.error
      || error?.message
      || t('content.editor.seoOgImageUploadError')
    );
  } finally {
    ogImageUploading.value = false;
    if (e?.target) e.target.value = '';
  }
}

function clearOgImage() {
  form.value.seo.og_image = '';
  if (ogImageInputRef.value) ogImageInputRef.value.value = '';
}

// Вычисляемые свойства
const wordCount = computed(() => {
  return form.value.content ? form.value.content.split(/\s+/).length : 0;
});

const characterCount = computed(() => {
  return form.value.content ? form.value.content.length : 0;
});

// Методы
async function deletePage() {
  if (!isEditMode.value || !editId.value) {
    return;
  }
  
  if (!confirm(t('content.editor.confirmDelete'))) {
    return;
  }
  
  try {
    await pagesService.deletePage(editId.value);
    router.push({ name: 'content-list' });
  } catch (error) {
    console.error('Ошибка удаления страницы:', error);
    alert(t('content.editor.deleteError') + (error?.response?.data?.error || error?.message || t('common.unknownError')));
  }
}

function onFileChange(e) {
  const f = e.target.files && e.target.files[0];
  if (f) {
    fileBlob.value = f;
    fileName.value = f.name;
  } else {
    fileBlob.value = null;
    fileName.value = '';
  }
}

// Загрузка категорий
async function loadCategories() {
  try {
    const cats = await pagesService.getCategories();
    categories.value = cats || [];
  } catch (error) {
    console.error('Ошибка загрузки категорий:', error);
    categories.value = [];
  }
}

// Обработка добавления нового раздела
async function handleAddSection() {
  const newCategory = prompt(t('content.editor.newCategoryPrompt'));
  if (!newCategory || !newCategory.trim()) {
    return;
  }
  
  const trimmedCategory = newCategory.trim();
  const normalizedCategory = trimmedCategory.toLowerCase();
  
  // Проверяем, не существует ли уже такая категория
  if (categories.value.includes(normalizedCategory)) {
    alert(t('content.editor.categoryExists'));
    form.value.category = normalizedCategory;
    return;
  }
  
  try {
    // Создаем категорию через API
    await pagesService.createCategory(
      normalizedCategory,
      trimmedCategory, // display_name
      null, // description
      0 // order_index
    );
    
    // Обновляем список категорий
    await loadCategories();
    
    // Устанавливаем созданную категорию в форму
    form.value.category = normalizedCategory;
    
    alert(t('content.editor.categoryCreated', { name: trimmedCategory }));
  } catch (error) {
    console.error('[ContentPageView] Ошибка создания раздела:', error);
    const errorMessage = error.response?.data?.error || error.message || t('common.unknownError');
    
    // Если категория уже существует на сервере, просто добавляем её в список
    if (error.response?.status === 409) {
      await loadCategories();
      form.value.category = normalizedCategory;
      alert(t('content.editor.categoryExists'));
    } else {
      alert(t('content.editor.categoryCreateError') + errorMessage);
    }
  }
}

function normalizePageSettingsForEdit(page) {
  let settings = page?.settings;
  if (typeof settings === 'string') {
    try {
      settings = JSON.parse(settings);
    } catch {
      settings = {};
    }
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    settings = {};
  }
  const normalized = { autoPublish: false, ...settings };
  if (Array.isArray(page?.info_slides)) {
    normalized.info_slides = page.info_slides;
  }
  delete normalized.listing_price;
  return normalized;
}

// Загрузка данных для редактирования
async function loadPageForEdit() {
  if (!isEditMode.value || !editId.value) return;
  
  try {
    const page = await pagesService.getPage(editId.value);
    if (page) {
      form.value.title = page.title || '';
      form.value.summary = page.summary || '';
      form.value.content = page.content || '';
      form.value.seo.title = page.seo?.title || '';
      form.value.seo.description = page.seo?.description || '';
      form.value.seo.keywords = page.seo?.keywords || '';
      form.value.seo.og_image = page.seo?.og_image || page.seo?.image || '';
      if (page.seo?.noindex === true) form.value.seo.noindex = true;
      else delete form.value.seo.noindex;
      form.value.status = page.status || 'draft';
      infoOrderIndex.value = Number(page.order_index) || 0;
      applySavedListingTerm(page);
      form.value.visibility = page.visibility || 'public';
      form.value.requiredPermission = page.required_permission || '';
      form.value.format = page.format || 'html';
      form.value.category = page.category || '';
      form.value.showInBlog = page.show_in_blog === true || page.show_in_blog === 'true';
      form.value.feedFilterIds = Array.isArray(page.feed_filter_ids)
        ? page.feed_filter_ids.map((id) => Number(id)).filter((id) => !Number.isNaN(id))
        : [];
      const settings = normalizePageSettingsForEdit(page);
      form.value.settings = settings;
      listingTitleBase.value = typeof settings.listing_title_base === 'string'
        ? settings.listing_title_base
        : (page.title || '');
      listingPrice.value = typeof page.listing_price === 'string'
        ? page.listing_price
        : (typeof settings.listing_price === 'string'
          ? settings.listing_price
          : (settings.listing_price != null ? String(settings.listing_price) : ''));
      const lm = settings.listing_media;
      if (lm && typeof lm === 'object') {
        listingMedia.value = {
          photos: Array.isArray(lm.photos) ? lm.photos.filter(Boolean) : [],
          video: lm.video || null,
        };
      } else {
        listingMedia.value = { photos: [], video: null };
      }
      const sp = settings.share_preview;
      if (sp && typeof sp === 'object' && (sp.type === 'image' || sp.type === 'video') && sp.url) {
        sharePreview.value = {
          type: sp.type,
          url: sp.url,
          ...(sp.mime ? { mime: sp.mime } : {}),
        };
      } else {
        sharePreview.value = null;
      }
      if (isLegacyListingMediaHtml(form.value.content)) {
        form.value.content = '';
      }
      const cat = editorStateFromCatalog(page);
      catalogSectionId.value = cat.sectionId || '';
      catalogAttrs.value = cat.attrs || [];
      if (page.catalog_section) {
        catalogSectionSlug.value = page.catalog_section.slug || '';
        catalogSectionLabel.value = locale.value === 'en'
          ? (page.catalog_section.label_en || page.catalog_section.label_ru || page.catalog_section.slug || '')
          : (page.catalog_section.label_ru || page.catalog_section.label_en || page.catalog_section.slug || '');
        catalogSectionLabelRu.value = page.catalog_section.label_ru
          || page.catalog_section.label_en || page.catalog_section.slug || '';
        listingFilterKeys.value = Array.isArray(page.catalog_section.filter_keys)
          ? page.catalog_section.filter_keys
          : [];
      }
      if (catalogSectionId.value && (!listingFilterKeys.value.length || !catalogSectionSlug.value)) {
        try {
          const sections = await fetchCatalogSections({ all: 0 });
          const match = sections.find((s) => s.id === catalogSectionId.value);
          if (match) {
            if (!catalogSectionSlug.value) catalogSectionSlug.value = match.slug || '';
            if (!listingFilterKeys.value.length) listingFilterKeys.value = match.filter_keys || [];
            if (!catalogSectionLabel.value) {
              catalogSectionLabel.value = locale.value === 'en'
                ? (match.label_en || match.label_ru || match.slug)
                : (match.label_ru || match.label_en || match.slug);
            }
            if (!catalogSectionLabelRu.value) {
              catalogSectionLabelRu.value = match.label_ru || match.label_en || match.slug;
            }
          }
        } catch {
          /* ignore */
        }
      }
    }
  } catch (error) {
    console.error('Ошибка загрузки страницы для редактирования:', error);
    alert(t('content.editor.loadError'));
  }
}

async function persistPage({ asDraft = false, skipSubmittingGuard = false } = {}) {
  if (!isListingSimple.value) {
    if (!form.value.title.trim()) {
      alert(t('content.editor.titleRequired'));
      return null;
    }
    if (!form.value.summary.trim()) {
      alert(t('content.editor.summaryRequired'));
      return null;
    }
    if (form.value.format === 'html') {
      const textContent = String(form.value.content || '').replace(/<[^>]*>/g, '').trim();
      if (!textContent) {
        alert(t('content.editor.contentRequired'));
        return null;
      }
    } else if (!fileBlob.value) {
      alert(t('content.editor.fileRequired'));
      return null;
    }
  }

  if (isListingSimple.value && !asDraft && catalogMissing.value.length) {
    catalogShowErrors.value = true;
    listingCatalogSectionEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    alert(t('content.editor.catalogRequired', { fields: catalogMissing.value.join(', ') }));
    return null;
  }

  if (isInfoPage.value && !asDraft) {
    if (!form.value.title.trim()) {
      alert(t('content.editor.titleRequired'));
      return null;
    }
    if (!infoSlides.value.length) {
      alert(t('blog.about.editor.slidesRequired'));
      return null;
    }
  }

  if (isListingSimple.value) {
    form.value.format = 'html';
    form.value.visibility = 'public';
    form.value.showInBlog = true;
    if (!isInfoPage.value) {
      syncListingBrandCustomSettings();
      applyListingTitle();
      applyListingMediaToForm();
    }
  }

  /* Объявления публикуются сразу, без модерации; остальной контент автора — на проверку. */
  const directPublish = canModerate.value || isListingSimple.value;
  const status = asDraft ? 'draft' : (directPublish ? 'published' : 'pending');
  const submitForReview = asDraft ? false : !directPublish;

  try {
    if (!skipSubmittingGuard) isSubmitting.value = true;
    const feedFilterIdsPayload = (form.value.visibility === 'public' && form.value.showInBlog)
      ? (form.value.feedFilterIds || []).map((id) => Number(id)).filter((id) => !Number.isNaN(id))
      : [];
    const catalogPayload = (form.value.visibility === 'public' && form.value.showInBlog)
      ? catalogEntityPayloadFromEditor({
          sectionId: catalogSectionId.value,
          attrs: withForcedListingDeal(catalogAttrs.value),
        })
      : { catalog_section_id: null, catalog_attrs: [] };
    let page;
    const editingId = editId.value;
    if (editingId) {
      if (form.value.format === 'html') {
        const pageData = {
          title: form.value.title.trim(),
          summary: form.value.summary.trim(),
          content: String(form.value.content || '').replace(/^\s+/, '').replace(/\s+$/, ''),
          seo: form.value.seo,
          status,
          submit_for_review: submitForReview,
          settings: form.value.settings,
          visibility: form.value.visibility,
          required_permission: form.value.visibility === 'internal' && form.value.requiredPermission
            ? form.value.requiredPermission.trim()
            : null,
          format: form.value.format,
          mime_type: 'text/html',
          storage_type: 'embedded',
          category: form.value.category || null,
          show_in_blog: form.value.visibility === 'public' ? form.value.showInBlog : false,
          feed_filter_ids: feedFilterIdsPayload,
          catalog_section_id: catalogPayload.catalog_section_id,
          catalog_attrs: catalogPayload.catalog_attrs,
          ...(isListingSimple.value ? { listing_term_days: listingTermDays.value } : {}),
          ...(isListingSimple.value ? { listing_price: listingPriceForApi() } : {}),
          ...(isInfoPage.value ? { order_index: Number(infoOrderIndex.value) || 0 } : {}),
        };
        // Черновик (в т.ч. из ленты «Продать») получает адрес по названию; у опубликованного адрес не меняем
        if (isListingSimple.value && form.value.status === 'draft' && String(listingTitleBase.value || '').trim()) {
          pageData.slug = String(listingTitleBase.value).trim();
        }
        page = await pagesService.updatePage(editingId, pageData);
      } else {
        const fd = new FormData();
        fd.append('title', form.value.title.trim());
        fd.append('summary', form.value.summary.trim());
        fd.append('seo', JSON.stringify(form.value.seo));
        fd.append('status', status);
        fd.append('submit_for_review', submitForReview ? 'true' : 'false');
        fd.append('settings', JSON.stringify(form.value.settings));
        fd.append('visibility', form.value.visibility);
        if (form.value.visibility === 'internal' && form.value.requiredPermission) {
          fd.append('required_permission', form.value.requiredPermission.trim());
        } else {
          fd.append('required_permission', '');
        }
        fd.append('format', form.value.format);
        if (form.value.visibility === 'public') {
          fd.append('show_in_blog', form.value.showInBlog ? 'true' : 'false');
        } else {
          fd.append('show_in_blog', 'false');
        }
        fd.append('category', form.value.category || '');
        fd.append('feed_filter_ids', JSON.stringify(feedFilterIdsPayload));
        fd.append('catalog_section_id', catalogPayload.catalog_section_id || '');
        fd.append('catalog_attrs', JSON.stringify(catalogPayload.catalog_attrs || []));
        if (fileBlob.value) {
          fd.append('file', fileBlob.value);
        }
        page = await pagesService.updatePage(editingId, fd, true);
      }
    } else if (form.value.format === 'html') {
      const pageData = {
        title: form.value.title.trim(),
        summary: form.value.summary.trim(),
        content: String(form.value.content || '').replace(/^\s+/, '').replace(/\s+$/, ''),
        seo: form.value.seo,
        status,
        submit_for_review: submitForReview,
        settings: form.value.settings,
        visibility: form.value.visibility,
        required_permission: form.value.visibility === 'internal' && form.value.requiredPermission
          ? form.value.requiredPermission.trim()
          : null,
        format: form.value.format,
        mime_type: 'text/html',
        storage_type: 'embedded',
        category: form.value.category || null,
        show_in_blog: form.value.visibility === 'public' ? form.value.showInBlog : false,
        feed_filter_ids: feedFilterIdsPayload,
        catalog_section_id: catalogPayload.catalog_section_id,
        catalog_attrs: catalogPayload.catalog_attrs,
        ...(isListingSimple.value ? { listing_term_days: listingTermDays.value } : {}),
        ...(isListingSimple.value ? { listing_price: listingPriceForApi() } : {}),
        ...(isInfoPage.value ? { order_index: Number(infoOrderIndex.value) || 0 } : {}),
      };
      // Адрес объявления — по названию без тегов: теги длинные и могут меняться
      if (isInfoPage.value) {
        pageData.slug = form.value.title.trim();
      } else if (isListingSimple.value && String(listingTitleBase.value || '').trim()) {
        pageData.slug = String(listingTitleBase.value).trim();
      }
      page = await pagesService.createPage(pageData);
    } else {
      const fd = new FormData();
      fd.append('title', form.value.title.trim());
      fd.append('summary', form.value.summary.trim());
      fd.append('seo', JSON.stringify(form.value.seo));
      fd.append('status', status);
      fd.append('submit_for_review', submitForReview ? 'true' : 'false');
      fd.append('settings', JSON.stringify(form.value.settings));
      fd.append('visibility', form.value.visibility);
      if (form.value.visibility === 'internal' && form.value.requiredPermission) {
        fd.append('required_permission', form.value.requiredPermission.trim());
      } else {
        fd.append('required_permission', '');
      }
      fd.append('format', form.value.format);
      if (form.value.visibility === 'public') {
        fd.append('show_in_blog', form.value.showInBlog ? 'true' : 'false');
      } else {
        fd.append('show_in_blog', 'false');
      }
      fd.append('category', form.value.category || '');
      fd.append('feed_filter_ids', JSON.stringify(feedFilterIdsPayload));
      fd.append('catalog_section_id', catalogPayload.catalog_section_id || '');
      fd.append('catalog_attrs', JSON.stringify(catalogPayload.catalog_attrs || []));
      fd.append('file', fileBlob.value);
      page = await pagesService.createPage(fd, true);
    }

    if (!page || !page.id) {
      throw new Error(editingId ? t('content.editor.notUpdated') : t('content.editor.notCreated'));
    }

    form.value.status = page.status || status;
    applySavedListingTerm(page);

    if (page.feed_filter_error) {
      alert(t('content.editor.feedFilterSyncError', { message: page.feed_filter_error }));
    }

    if (asDraft) {
      if (!editingId) {
        await router.replace({
          name: 'content-create',
          query: {
            ...route.query,
            edit: String(page.id),
            visibility: 'public',
            show_in_blog: '1',
          },
        });
      }
      return page;
    }

    const inBlog = form.value.visibility === 'public' && form.value.showInBlog;

    if (!canModerate.value && page.status === 'pending') {
      alert(t('content.editor.submittedForReview'));
      router.push({ name: 'content-list' });
      return page;
    }

    if (inBlog) {
      router.push({ name: 'blog' });
    } else {
      router.push({ name: 'content-list' });
    }
    return page;
  } catch (error) {
    console.error('Ошибка при создании страницы:', error);
    const msg =
      error?.response?.data?.error ||
      error?.message ||
      error;
    alert(t('content.editor.createError') + msg);
    return null;
  } finally {
    if (!skipSubmittingGuard) isSubmitting.value = false;
  }
}

function saveDraft() {
  return persistPage({ asDraft: true });
}

async function handleSubmit() {
  return persistPage({ asDraft: false });
}

async function moderateApprove() {
  if (!editId.value) return;
  isSubmitting.value = true;
  try {
    await pagesService.approvePage(editId.value);
    router.push({ name: 'content-moderation' });
  } catch (e) {
    alert(e?.response?.data?.error || e.message || e);
  } finally {
    isSubmitting.value = false;
  }
}

async function moderateReturn() {
  if (!editId.value) return;
  isSubmitting.value = true;
  try {
    await pagesService.returnPage(editId.value);
    router.push({ name: 'content-moderation' });
  } catch (e) {
    alert(e?.response?.data?.error || e.message || e);
  } finally {
    isSubmitting.value = false;
  }
}

// Следим за изменением видимости и сбрасываем showInBlog для internal страниц
watch(() => form.value.visibility, (newVisibility) => {
  if (newVisibility === 'internal') {
    form.value.showInBlog = false;
    form.value.feedFilterIds = [];
  }
});

watch(() => form.value.showInBlog, (on) => {
  if (!on) form.value.feedFilterIds = [];
});

// Загрузка данных при монтировании
onMounted(async () => {
  ensureTail();
  if (!props.isAuthenticated || !canEditContent.value) {
    router.push({ name: 'content-list' });
    return;
  }
  
  // Загружаем категории и фильтры ленты
  await Promise.all([loadCategories(), loadFeedFilterOptions()]);
  
  if (isEditMode.value) {
    await loadPageForEdit();
  } else {
    const fromQuery = catalogSelectionFromRoute(route);
    if (fromQuery.section || Object.keys(fromQuery).some((k) => k !== 'section' && fromQuery[k])) {
      try {
        const sections = await fetchCatalogSections({ all: 0 });
        const match = sections.find((s) => s.slug === fromQuery.section || s.id === fromQuery.section);
        if (match) {
          catalogSectionId.value = match.id;
          catalogSectionSlug.value = match.slug || '';
          catalogSectionLabel.value = locale.value === 'en'
            ? (match.label_en || match.label_ru || match.slug)
            : (match.label_ru || match.label_en || match.slug);
          catalogSectionLabelRu.value = match.label_ru || match.label_en || match.slug;
          listingFilterKeys.value = Array.isArray(match.filter_keys) ? match.filter_keys : [];
        }
        const allowedKeys = new Set(match?.filter_keys || []);
        catalogAttrs.value = withForcedListingDeal(
          Object.entries(fromQuery)
            .filter(([k, v]) => k !== 'section' && v && (!allowedKeys.size || allowedKeys.has(k)))
            .map(([key, value]) => ({ key, value: String(value) }))
        );
        await nextTick();
        syncAutoFillFromCatalog({ forceMain: true });
      } catch (e) {
        console.warn('[ContentPageView] catalog query prefill:', e);
      }
    }
  }
});

watch(isListingSimple, (on) => {
  if (on) form.value.format = 'html';
});

watch(
  catalogAttrs,
  () => {
    if (!isEditMode.value) syncAutoFillFromCatalog();
  },
  { deep: true }
);

watch(catalogSectionId, async (id) => {
  if (isEditMode.value || !id) {
    if (!id) {
      catalogSectionLabel.value = '';
      catalogSectionLabelRu.value = '';
      catalogSectionSlug.value = '';
    }
    return;
  }
  try {
    const sections = await fetchCatalogSections({ all: 0 });
    const match = sections.find((s) => s.id === id);
    if (match) {
      catalogSectionSlug.value = match.slug || '';
      catalogSectionLabel.value = locale.value === 'en'
        ? (match.label_en || match.label_ru || match.slug)
        : (match.label_ru || match.label_en || match.slug);
      catalogSectionLabelRu.value = match.label_ru || match.label_en || match.slug;
      syncAutoFillFromCatalog();
    }
  } catch {
    /* ignore */
  }
});

onUnmounted(() => {
  document.removeEventListener('keydown', onPreviewKeydown);
  document.body.style.overflow = '';
});
</script>

<style scoped>
.content-create-page {
  position: relative;
  padding: 20px;
  width: 100%;
  background: transparent;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 30px;
  padding-bottom: 20px;
  border-bottom: 2px solid #f0f0f0;
}

.header-content {
  flex: 1;
}

.header-content h1 {
  color: var(--color-primary);
  font-size: 2.5rem;
  margin: 0 0 10px 0;
}

.header-content p {
  color: var(--color-grey-dark);
  font-size: 1.1rem;
  margin: 0;
}



.content-block {
  background: transparent;
  border-radius: 0;
  padding: 0;
  box-shadow: none;
}

.content-form {
  background: var(--theme-bg, #fff);
  border-radius: var(--radius-sm);
  padding: 30px;
  border: 1px solid transparent;
  max-width: 1000px;
  margin: 0 auto;
  width: 100%;
}

.form-section {
  margin-bottom: 30px;
}

.form-section:last-child {
  margin-bottom: 0;
}

.form-section h2 {
  color: var(--color-primary);
  margin: 0 0 20px 0;
  font-size: 1.3rem;
  border-bottom: 1px solid #f0f0f0;
  padding-bottom: 10px;
}

.form-group {
  margin-bottom: 20px;
}

.form-group:last-child {
  margin-bottom: 0;
}

.form-group label {
  display: block;
  margin-bottom: 8px;
  font-weight: 500;
  color: var(--color-grey-dark);
}

.form-input,
.form-textarea,
.form-select {
  width: 100%;
  padding: 12px 15px;
  border: 1px solid #e9ecef;
  border-radius: var(--radius-sm);
  font-size: 1rem;
  transition: border-color 0.3s ease;
  box-sizing: border-box;
}

.form-input:focus,
.form-textarea:focus,
.form-select:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(45, 114, 217, 0.1);
}

.form-textarea {
  resize: vertical;
  min-height: 100px;
}

.form-hint {
  margin: 0 0 8px;
  font-size: 0.85rem;
  color: var(--color-grey-dark, #606266);
  line-height: 1.4;
}

.listing-catalog-error {
  margin: 0 0 10px;
  padding: 8px 12px;
  border-radius: 8px;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 0.9rem;
  line-height: 1.4;
}

.og-image-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}

.og-image-clear {
  flex: 0 0 auto;
}

.og-image-hidden-file {
  display: none;
}

.og-image-preview {
  margin-top: 12px;
  max-width: 320px;
  border: 1px solid var(--color-border, #dcdfe6);
  border-radius: 8px;
  overflow: hidden;
  background: #f5f7fa;
}

.og-image-preview img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 200px;
  object-fit: contain;
  margin: 0;
  box-shadow: none;
  border-radius: 0;
}

.content-stats {
  display: flex;
  gap: 20px;
  margin-top: 8px;
  font-size: 0.9rem;
  color: var(--color-grey-dark);
}

.form-input[readonly],
.form-textarea[readonly] {
  background: var(--color-light, #f5f6f8);
  cursor: default;
}

/* Стили для видео в редакторе */
.content-form :deep(video) {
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

.content-form :deep(video.ql-video) {
  width: 100%;
  max-width: 100%;
  min-height: 400px;
}

.content-form :deep(video:focus) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Стили для iframe в редакторе (для внешних видео) */
.content-form :deep(iframe) {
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

.content-form :deep(iframe.ql-video) {
  min-height: 400px;
  aspect-ratio: 16 / 9;
}

.content-form :deep(iframe:focus) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Стили для изображений в редакторе */
.content-form :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 8px;
  margin: 1.5rem 0;
  display: block;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}

.category-select-wrapper {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.category-select-wrapper .form-select {
  flex: 1;
}

.btn-add-section {
  white-space: nowrap;
  padding: 12px 16px;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  font-weight: normal;
}

.form-hint--error {
  color: var(--color-danger);
}

.feed-filters-checkboxes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}

.form-label-text {
  display: block;
  margin-bottom: 4px;
  font-weight: 500;
}

.form-checkbox {
  width: auto;
  margin: 0;
}

.form-actions {
  display: flex;
  gap: 15px;
  justify-content: flex-end;
  margin-top: 30px;
  padding-top: 20px;
  border-top: 1px solid #f0f0f0;
}

.btn {
  padding: 12px 24px;
  border: none;
  border-radius: var(--radius-sm);
  font-size: 1rem;
  cursor: pointer;
  transition: all 0.3s ease;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-primary {
  background: var(--color-primary);
  color: white;
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-primary-dark);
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

@media (max-width: 768px) {
  .page-header {
    flex-direction: column;
    gap: 15px;
  }
  
  .header-content h1 {
    font-size: 2rem;
  }
  
  .form-actions {
    flex-direction: column;
  }
  
  .content-stats {
    flex-direction: column;
    gap: 5px;
  }
}

.preview-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  justify-content: center;
  align-items: stretch;
  padding: 16px;
  box-sizing: border-box;
}

.preview-dialog {
  background: var(--theme-bg, #fff);
  border-radius: 12px;
  width: min(920px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 16px 48px rgba(15, 23, 42, 0.2);
}

.preview-dialog__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid #e9ecef;
  flex-shrink: 0;
}

.preview-dialog__bar-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.preview-dialog__bar-text strong {
  font-size: 1rem;
  color: var(--color-dark, #1f2a37);
}

.preview-dialog__bar-text span {
  font-size: 0.85rem;
  color: var(--color-grey-dark, #606266);
}

.preview-dialog__close {
  border: 1px solid var(--color-primary);
  background: #fff;
  color: var(--color-primary);
  border-radius: var(--radius-sm, 8px);
  padding: 8px 14px;
  cursor: pointer;
  font: inherit;
  flex-shrink: 0;
}

.preview-dialog__close:hover {
  background: var(--color-primary);
  color: #fff;
}

.preview-dialog__body {
  overflow: auto;
  padding: 24px 28px 40px;
  flex: 1;
}

.preview-dialog__empty {
  margin: 0;
  color: var(--color-grey-dark, #606266);
}

.preview-article h1 {
  margin: 0 0 12px;
  font-size: 1.85rem;
  line-height: 1.25;
  color: var(--color-dark, #1f2a37);
}

.preview-article__summary {
  margin: 0 0 20px;
  color: var(--color-grey-dark, #606266);
  font-size: 1.05rem;
  line-height: 1.5;
}

.preview-article__content {
  line-height: 1.65;
  color: var(--color-dark, #1f2a37);
}

.preview-article__content :deep(img),
.preview-article__content :deep(video),
.preview-article__content :deep(iframe) {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 1.25rem 0;
  border-radius: 8px;
}

.preview-article__content :deep(iframe),
.preview-article__content :deep(video) {
  width: 100%;
  min-height: 280px;
}

.preview-listing-post {
  max-width: 720px;
  margin: 0 auto;
}

.preview-listing-post__media {
  width: 100%;
  margin: 0 0 20px;
  border-radius: 14px;
  overflow: hidden;
  background: #111;
}

.preview-listing-post__title {
  margin: 0 0 12px;
  font-size: 1.85rem;
  line-height: 1.25;
  color: var(--color-dark, #1f2a37);
}

.preview-listing-post__summary {
  margin: 0 0 16px;
  color: var(--color-grey-dark, #606266);
  font-size: 1.05rem;
  line-height: 1.5;
}

.preview-listing-post__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 20px;
}

.preview-listing-post__tag {
  font-size: 0.8rem;
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--color-light, #f4f6f8);
  color: var(--color-grey-dark, #606266);
}

@media (max-width: 640px) {
  .preview-overlay {
    padding: 0;
  }
  .preview-dialog {
    border-radius: 0;
  }
  .preview-dialog__body {
    padding: 16px 16px 32px;
  }
}
</style> 