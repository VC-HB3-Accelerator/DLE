<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Черновики объявлений: порциями, фильтр «Срок истёк», публикация выбранных со сроком.
-->
<template>
  <BaseLayout
    :is-authenticated="isAuthenticated"
    :identities="identities"
    :token-balances="tokenBalances"
    :is-loading-tokens="isLoadingTokens"
    @auth-action-completed="$emit('auth-action-completed')"
  >
    <div class="blog-drafts page-with-close">
      <BlogListingsCatalogBar
        v-model="catalogFacets"
        class="blog-drafts__catalog"
        wide
        :is-authenticated="isAuthenticated"
        :only-used="!canCreatePage"
        @change="onCatalogFacetsChange"
      />
      <div class="blog-drafts__body">
      <PageCloseButton :fallback="{ name: 'blog' }" />

      <div class="blog-drafts__panel">
        <h2>{{ t('blog.drafts.title') }}</h2>
        <p class="blog-drafts__intro">{{ t('blog.drafts.intro') }}</p>

        <div v-if="!isAuthenticated" class="blog-drafts__denied">
          <p>{{ t('blog.drafts.loginRequired') }}</p>
        </div>

        <template v-else>
          <div class="blog-drafts__filters" role="tablist">
            <button
              type="button"
              role="tab"
              class="blog-drafts__filter"
              :class="{ 'blog-drafts__filter--active': !expiredOnly }"
              :aria-selected="!expiredOnly"
              @click="setFilter(false)"
            >
              {{ t('blog.drafts.filterAll', { n: counts.all }) }}
            </button>
            <button
              type="button"
              role="tab"
              class="blog-drafts__filter"
              :class="{ 'blog-drafts__filter--active': expiredOnly }"
              :aria-selected="expiredOnly"
              @click="setFilter(true)"
            >
              {{ t('blog.drafts.filterExpired', { n: counts.expired }) }}
            </button>
          </div>

          <section v-if="publishJob.id" class="blog-drafts__job" aria-live="polite">
            <strong>{{ jobStatusText }}</strong>
            <label>
              <span>{{ t('blog.drafts.publishProgress', {
                processed: publishJob.processed || 0,
                total: publishJob.total || 0
              }) }}</span>
              <progress :value="publishJob.publishPercent || 0" max="100" />
            </label>
            <button
              v-if="jobRunning"
              type="button"
              class="blog-drafts__job-cancel"
              :disabled="isCancelling"
              @click="cancelPublishJob"
            >
              {{ isCancelling ? t('blog.drafts.cancelling') : t('blog.drafts.cancelJob') }}
            </button>
          </section>

          <div v-if="isLoading" class="blog-drafts__loading">
            {{ t('common.loading') }}
          </div>

          <div v-else-if="loadError" class="blog-drafts__error">{{ loadError }}</div>

          <div v-else-if="!items.length" class="blog-drafts__empty">
            {{ expiredOnly ? t('blog.drafts.emptyExpired') : t('blog.drafts.empty') }}
          </div>

          <template v-else>
            <div class="blog-drafts__toolbar">
              <label class="blog-drafts__check">
                <input
                  type="checkbox"
                  :checked="allOnPageSelected"
                  :indeterminate.prop="someOnPageSelected && !allOnPageSelected"
                  :disabled="isBusy"
                  @change="toggleAllOnPage($event.target.checked)"
                >
                <span>{{ t('blog.drafts.selectPage') }}</span>
              </label>
              <label class="blog-drafts__check blog-drafts__check--all">
                <input
                  type="checkbox"
                  :checked="allMatchingSelected"
                  :disabled="isBusy"
                  @change="toggleAllMatching($event.target.checked)"
                >
                <span>{{ t('blog.drafts.selectAllMatching', { n: total }) }}</span>
              </label>
              <span class="blog-drafts__selected">{{ t('blog.drafts.selected', { n: selectedCount }) }}</span>
              <div class="blog-drafts__publish">
                <select
                  v-model="termDays"
                  class="blog-drafts__term"
                  :aria-label="t('content.listingTerm.label')"
                  :disabled="isBusy"
                >
                  <option v-for="opt in termOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
                <button
                  type="button"
                  class="blog-drafts__publish-btn"
                  :disabled="!selectedCount || isBusy"
                  @click="publishSelected"
                >
                  {{ isPublishing ? t('blog.drafts.publishing') : t('blog.drafts.publishSelected') }}
                </button>
                <button
                  type="button"
                  class="blog-drafts__delete-btn"
                  :disabled="!selectedIds.size || allMatchingSelected || isBusy"
                  :title="allMatchingSelected ? t('blog.drafts.deleteAllDisabled') : ''"
                  @click="deleteSelected"
                >
                  {{ isDeleting ? t('blog.drafts.deleting') : t('blog.drafts.deleteSelected') }}
                </button>
              </div>
            </div>

            <p v-if="publishMessage" class="blog-drafts__result">{{ publishMessage }}</p>

            <ul class="blog-drafts__list">
              <li v-for="item in items" :key="item.id" class="blog-drafts__item">
                <input
                  type="checkbox"
                  class="blog-drafts__item-check"
                  :checked="isItemSelected(item.id)"
                  :disabled="isBusy"
                  :aria-label="item.title?.trim() || t('blog.drafts.untitled')"
                  @change="toggleItem(item.id, $event.target.checked)"
                >
                <button type="button" class="blog-drafts__open" :disabled="isBusy" @click="openDraft(item)">
                  <img
                    v-if="item.cover"
                    :src="toRelativeCmsMediaUrl(item.cover)"
                    alt=""
                    class="blog-drafts__cover"
                    loading="lazy"
                    decoding="async"
                  >
                  <span class="blog-drafts__text">
                    <strong>{{ item.title?.trim() || t('blog.drafts.untitled') }}</strong>
                    <span class="blog-drafts__meta">{{ formatDate(item.updated_at || item.created_at) }}</span>
                    <span v-if="item.expired_at" class="blog-drafts__expired">
                      {{ t('blog.drafts.expiredAt', { date: formatDate(item.expired_at) }) }}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  class="blog-drafts__item-delete"
                  :disabled="isBusy"
                  :title="t('common.delete')"
                  :aria-label="t('blog.drafts.deleteOne')"
                  @click="deleteOne(item)"
                >
                  {{ t('common.delete') }}
                </button>
              </li>
            </ul>

            <div v-if="total > PAGE_SIZE" class="blog-drafts__pager">
              <span>{{ t('blog.drafts.loadedRange', { n: items.length, total }) }}</span>
              <div v-if="hasMore" ref="moreSentinel" class="blog-drafts__more">
                <span v-if="isLoadingMore">{{ t('common.loading') }}</span>
                <button v-else type="button" class="blog-drafts__page-btn" @click="loadMore">
                  {{ t('blog.drafts.loadMore') }}
                </button>
              </div>
            </div>
          </template>
        </template>
      </div>
      </div>
    </div>
  </BaseLayout>
</template>

<script setup>
import { computed, ref, nextTick, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import BaseLayout from '../components/BaseLayout.vue';
import PageCloseButton from '@/components/PageCloseButton.vue';
import BlogListingsCatalogBar from '@/components/blog/BlogListingsCatalogBar.vue';
import { useBlogListingsCatalogNav } from '@/composables/useBlogListingsCatalogNav';
import pagesService from '../services/pagesService';
import {
  catalogSelectionFromPageResolved,
  catalogSelectionToQuery,
} from '../services/catalogFiltersService';
import { PERMISSIONS } from './permissions.js';
import { usePermissions } from '../composables/usePermissions';
import { toRelativeCmsMediaUrl } from '../utils/cmsMediaUrl';
import { DEFAULT_LISTING_TERM_DAYS, listingTermOptions } from '../utils/listingTerm';

const PAGE_SIZE = 50;

const props = defineProps({
  isAuthenticated: { type: Boolean, default: false },
  identities: { type: Array, default: () => [] },
  tokenBalances: { type: Object, default: () => ({}) },
  isLoadingTokens: { type: Boolean, default: false },
});

defineEmits(['auth-action-completed']);

const router = useRouter();
const route = useRoute();
const { t, locale } = useI18n();
const { hasPermission } = usePermissions();
const canCreatePage = computed(
  () =>
    hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS) || hasPermission(PERMISSIONS.CREATE_OWN_ARTICLES)
);
const { catalogFacets, onCatalogFacetsChange } = useBlogListingsCatalogNav();

const items = ref([]);
const total = ref(0);
const counts = ref({ all: 0, expired: 0 });
const expiredOnly = ref(false);
const isLoading = ref(false);
const isLoadingMore = ref(false);
const moreSentinel = ref(null);
let moreObserver = null;
let loadSeq = 0;
const hasMore = computed(() => items.value.length < total.value);
const loadError = ref('');
const selectedIds = ref(new Set());
const allMatchingSelected = ref(false);
const excludedIds = ref(new Set());
const termDays = ref(DEFAULT_LISTING_TERM_DAYS);
const isPublishing = ref(false);
const isDeleting = ref(false);
const isCancelling = ref(false);
const publishMessage = ref('');
const publishJob = ref({});
let pollTimer = null;

const jobRunning = computed(() => ['pending', 'running'].includes(String(publishJob.value.status || '')));
const publishJobBlocking = computed(() => (
  jobRunning.value && String(publishJob.value.phase || 'publishing') === 'publishing'
));
const isBusy = computed(() => isPublishing.value || isDeleting.value || publishJobBlocking.value);
const selectedCount = computed(() => (
  allMatchingSelected.value
    ? Math.max(0, total.value - excludedIds.value.size)
    : selectedIds.value.size
));

const termOptions = computed(() => listingTermOptions(t, {
  canSetPermanent: hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS),
}));
const allOnPageSelected = computed(() => (
  items.value.length > 0 && items.value.every((item) => isItemSelected(item.id))
));
const someOnPageSelected = computed(() => items.value.some((item) => isItemSelected(item.id)));
const jobStatusText = computed(() => {
  const job = publishJob.value;
  if (job.status === 'failed') return t('blog.drafts.jobFailed', { error: job.error || '' });
  if (job.status === 'cancelled') return t('blog.drafts.jobCancelled');
  if (job.status === 'done') {
    return t('blog.drafts.jobDone', {
      published: job.published || 0,
      pending: job.pending || 0,
      skipped: job.skipped || 0,
    });
  }
  return t('blog.drafts.jobPublishing');
});

function formatDate(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString(locale.value === 'en' ? 'en-GB' : 'ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(value);
  }
}

async function openDraft(item) {
  if (!item?.id) return;
  try {
    const page = await pagesService.getPage(item.id);
    const composeListing = page?.settings?.compose_mode === 'listing';
    const hasCatalog = Boolean(page?.catalog_section || page?.catalog_section_id)
      || (Array.isArray(page?.catalog_attrs) && page.catalog_attrs.length > 0);
    if (!composeListing && !hasCatalog) {
      await router.push({
        name: 'content-create',
        query: {
          edit: String(item.id),
          visibility: 'public',
          show_in_blog: '1',
        },
      });
      return;
    }
    const selection = await catalogSelectionFromPageResolved(page);
    if (!selection.section) {
      publishMessage.value = t('blog.drafts.listingRecoveryError');
      return;
    }
    const query = catalogSelectionToQuery(selection, { edit: String(item.id) });
    await router.push({ name: 'blog', query });
  } catch (error) {
    publishMessage.value =
      error?.response?.data?.error || error?.message || t('blog.drafts.listingRecoveryError');
  }
}

function isItemSelected(id) {
  return allMatchingSelected.value ? !excludedIds.value.has(id) : selectedIds.value.has(id);
}

function toggleItem(id, on) {
  if (allMatchingSelected.value) {
    const next = new Set(excludedIds.value);
    if (on) next.delete(id);
    else next.add(id);
    excludedIds.value = next;
    return;
  }
  const next = new Set(selectedIds.value);
  if (on) next.add(id);
  else next.delete(id);
  selectedIds.value = next;
}

function toggleAllOnPage(on) {
  if (allMatchingSelected.value) {
    const next = new Set(excludedIds.value);
    for (const item of items.value) {
      if (on) next.delete(item.id);
      else next.add(item.id);
    }
    excludedIds.value = next;
    return;
  }
  const next = new Set(selectedIds.value);
  for (const item of items.value) {
    if (on) next.add(item.id);
    else next.delete(item.id);
  }
  selectedIds.value = next;
}

function toggleAllMatching(on) {
  allMatchingSelected.value = on;
  selectedIds.value = new Set();
  excludedIds.value = new Set();
}

function resetSelection() {
  selectedIds.value = new Set();
  excludedIds.value = new Set();
  allMatchingSelected.value = false;
}

function setFilter(expired) {
  if (expiredOnly.value === expired) return;
  expiredOnly.value = expired;
  resetSelection();
  publishMessage.value = '';
  load();
}

function applyCounts(data) {
  total.value = Number(data?.total) || 0;
  counts.value = { all: Number(data?.counts?.all) || 0, expired: Number(data?.counts?.expired) || 0 };
}

async function load() {
  const seq = ++loadSeq;
  isLoadingMore.value = false;
  if (!props.isAuthenticated) {
    items.value = [];
    return;
  }
  isLoading.value = true;
  loadError.value = '';
  try {
    const data = await pagesService.getListingDrafts({
      limit: PAGE_SIZE,
      offset: 0,
      expired: expiredOnly.value,
    });
    if (seq !== loadSeq) return;
    items.value = Array.isArray(data?.items) ? data.items : [];
    applyCounts(data);
  } catch (e) {
    if (seq !== loadSeq) return;
    items.value = [];
    loadError.value = e?.response?.data?.error || t('blog.drafts.loadError');
  } finally {
    if (seq === loadSeq) isLoading.value = false;
  }
}

/** Следующая порция в конец списка; смещение — по уже загруженным, дубли (сдвиг после удаления) отбрасываются. */
async function loadMore() {
  if (isLoading.value || isLoadingMore.value || !hasMore.value || !props.isAuthenticated) return;
  const seq = loadSeq;
  isLoadingMore.value = true;
  try {
    const data = await pagesService.getListingDrafts({
      limit: PAGE_SIZE,
      offset: items.value.length,
      expired: expiredOnly.value,
    });
    if (seq !== loadSeq) return;
    const known = new Set(items.value.map((item) => item.id));
    const next = (Array.isArray(data?.items) ? data.items : []).filter((item) => !known.has(item.id));
    items.value = [...items.value, ...next];
    applyCounts(data);
    if (!next.length) total.value = items.value.length;
  } catch (e) {
    if (seq === loadSeq) publishMessage.value = e?.response?.data?.error || t('blog.drafts.loadError');
    return;
  } finally {
    if (seq === loadSeq) isLoadingMore.value = false;
  }
  await nextTick();
  const el = moreSentinel.value;
  if (el && el.getBoundingClientRect().top < window.innerHeight + 600) loadMore();
}

watch(moreSentinel, (el, prev) => {
  if (prev && moreObserver) moreObserver.unobserve(prev);
  if (!el || typeof IntersectionObserver === 'undefined') return;
  if (!moreObserver) {
    moreObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: '600px 0px' });
  }
  moreObserver.observe(el);
});

async function publishSelected() {
  if (!selectedCount.value) return;
  isPublishing.value = true;
  publishMessage.value = '';
  try {
    const res = await pagesService.publishListingDrafts({
      ids: [...selectedIds.value],
      excludedIds: [...excludedIds.value],
      selectionMode: allMatchingSelected.value ? 'all' : 'explicit',
      expired: expiredOnly.value,
      listingTermDays: termDays.value,
    });
    if (!res?.job?.id) throw new Error(t('blog.drafts.publishError'));
    publishJob.value = res.job;
    resetSelection();
    startJobPolling(res.job.id);
  } catch (e) {
    publishMessage.value = e?.response?.data?.error || t('blog.drafts.publishError');
  } finally {
    isPublishing.value = false;
  }
}

function stopJobPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function syncJobQuery(id) {
  const query = { ...route.query };
  if (id) query.job = String(id);
  else delete query.job;
  router.replace({ query }).catch(() => {});
}

async function pollPublishJob() {
  if (!publishJob.value.id) return;
  try {
    const res = await pagesService.getListingDraftPublishJob(publishJob.value.id);
    if (!res?.job) return;
    const wasRunning = jobRunning.value;
    publishJob.value = res.job;
    if (!['pending', 'running'].includes(String(res.job.status || ''))) {
      stopJobPolling();
      if (wasRunning) await load();
    }
  } catch {
    /* Повторим на следующем такте: backend может перезапускаться. */
  }
}

function startJobPolling(id) {
  stopJobPolling();
  publishJob.value = { ...publishJob.value, id: String(id) };
  syncJobQuery(id);
  pollPublishJob();
  pollTimer = setInterval(pollPublishJob, 2000);
}

async function restorePublishJob() {
  const id = route.query.job;
  if (!id || !props.isAuthenticated) return;
  try {
    const res = await pagesService.getListingDraftPublishJob(id);
    if (!res?.job) return;
    publishJob.value = res.job;
    if (['pending', 'running'].includes(String(res.job.status || ''))) startJobPolling(res.job.id);
  } catch {
    syncJobQuery(null);
  }
}

async function cancelPublishJob() {
  if (!publishJob.value.id || isCancelling.value) return;
  isCancelling.value = true;
  try {
    const res = await pagesService.cancelListingDraftPublishJob(publishJob.value.id);
    if (res?.job) publishJob.value = res.job;
    stopJobPolling();
    await load();
  } catch (e) {
    publishMessage.value = e?.response?.data?.error || t('blog.drafts.cancelError');
  } finally {
    isCancelling.value = false;
  }
}

async function deleteDraftIds(ids) {
  let deleted = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await pagesService.deletePage(id);
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

async function deleteSelected() {
  if (allMatchingSelected.value) return;
  const ids = [...selectedIds.value];
  if (!ids.length) return;
  if (!window.confirm(t('blog.drafts.confirmDeleteSelected', { n: ids.length }))) return;
  isDeleting.value = true;
  publishMessage.value = '';
  try {
    const { deleted, failed } = await deleteDraftIds(ids);
    selectedIds.value = new Set();
    publishMessage.value = failed
      ? t('blog.drafts.deleteResultPartial', { deleted, failed })
      : t('blog.drafts.deleteResult', { deleted });
    await load();
  } catch (e) {
    publishMessage.value = e?.response?.data?.error || t('blog.drafts.deleteError');
  } finally {
    isDeleting.value = false;
  }
}

async function deleteOne(item) {
  if (!item?.id) return;
  const title = item.title?.trim() || t('blog.drafts.untitled');
  if (!window.confirm(t('blog.drafts.confirmDeleteOne', { title }))) return;
  isDeleting.value = true;
  publishMessage.value = '';
  try {
    await pagesService.deletePage(item.id);
    selectedIds.value.delete(item.id);
    selectedIds.value = new Set(selectedIds.value);
    publishMessage.value = t('blog.drafts.deleteResult', { deleted: 1 });
    items.value = items.value.filter((row) => row.id !== item.id);
    total.value = Math.max(0, total.value - 1);
    const key = expiredOnly.value ? 'expired' : 'all';
    counts.value = { ...counts.value, [key]: Math.max(0, counts.value[key] - 1) };
  } catch (e) {
    publishMessage.value = e?.response?.data?.error || t('blog.drafts.deleteError');
  } finally {
    isDeleting.value = false;
  }
}

onMounted(() => {
  load();
  restorePublishJob();
});
watch(() => props.isAuthenticated, () => {
  load();
  restorePublishJob();
});
onUnmounted(() => {
  stopJobPolling();
  moreObserver?.disconnect();
});
</script>

<style scoped>
.blog-drafts {
  padding: 0 1rem 2.5rem;
}

.blog-drafts__catalog {
  max-width: 100%;
  margin: 0 auto 0.75rem;
  padding-top: 1rem;
}

.blog-drafts__body {
  max-width: 48rem;
  margin: 0 auto;
}

.blog-drafts__panel {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

.blog-drafts__panel h2 {
  margin: 0;
  font-size: 1.35rem;
}

.blog-drafts__intro,
.blog-drafts__loading,
.blog-drafts__empty,
.blog-drafts__denied,
.blog-drafts__error,
.blog-drafts__result {
  margin: 0;
  font-size: 0.95rem;
  color: var(--text-secondary, #555);
}

.blog-drafts__error {
  color: var(--danger, #b00020);
}

.blog-drafts__result {
  padding: 0.6rem 0.75rem;
  border-radius: var(--radius-lg, 8px);
  background: var(--color-light, #f3f4f6);
  color: var(--color-dark, #111);
}

.blog-drafts__filters {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.blog-drafts__filter,
.blog-drafts__publish-btn,
.blog-drafts__delete-btn,
.blog-drafts__item-delete,
.blog-drafts__page-btn {
  height: 36px;
  padding: 0 14px;
  border: 1px solid #000;
  border-radius: var(--radius-lg, 8px);
  background: var(--color-brand-yellow);
  color: #000;
  font: inherit;
  font-size: 14px;
  font-weight: 700;  cursor: pointer;
}

.blog-drafts__filter {
  background: #fff;
  border-color: var(--color-border, #e5e7eb);
}

.blog-drafts__filter--active {
  background: var(--color-brand-yellow);
  border-color: var(--color-brand-yellow);
}

.blog-drafts__filter:hover,
.blog-drafts__publish-btn:hover:not(:disabled),
.blog-drafts__page-btn:hover:not(:disabled) {
  border-color: var(--color-brand-yellow);
  box-shadow: inset 0 0 0 1px var(--color-brand-yellow);
  background: #fff;
}

.blog-drafts__publish-btn:disabled,
.blog-drafts__page-btn:disabled,
.blog-drafts__delete-btn:disabled,
.blog-drafts__job-cancel:disabled {
  opacity: 0.5;
  cursor: default;
}

.blog-drafts__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem 1rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--border-color, #e2e2e2);
}

.blog-drafts__check {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.9rem;
  cursor: pointer;
}

.blog-drafts__selected {
  font-size: 0.9rem;
  color: var(--text-secondary, #555);
}

.blog-drafts__check--all {
  font-weight: 700;
}

.blog-drafts__publish {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-left: auto;
}

.blog-drafts__delete-btn,
.blog-drafts__item-delete {
  background: #fff;
  border-color: #b00020;
  color: #b00020;
}

.blog-drafts__item-delete {
  flex: 0 0 auto;
  height: 32px;
  padding: 0 10px;
  font-size: 13px;
}

.blog-drafts__term {
  height: 36px;
  padding: 0 0.5rem;
  border: 1px solid var(--color-border, #e5e7eb);
  border-radius: var(--radius-lg, 8px);
  background: #fff;
  font: inherit;
  font-size: 14px;
}

.blog-drafts__job {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  padding: 0.75rem;
  border-radius: var(--radius-lg, 8px);
  background: var(--color-light, #f3f4f6);
}

.blog-drafts__job label {
  display: grid;
  gap: 0.25rem;
  font-size: 0.85rem;
}

.blog-drafts__job progress {
  width: 100%;
  height: 12px;
  accent-color: var(--color-brand-yellow);
}

.blog-drafts__job-cancel {
  align-self: flex-start;
  height: 32px;
  padding: 0 12px;
  border: 1px solid #b00020;
  border-radius: var(--radius-lg, 8px);
  background: #fff;
  color: #b00020;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.blog-drafts__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.blog-drafts__item {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  border-bottom: 1px solid var(--border-color, #e2e2e2);
}

.blog-drafts__item-check,
.blog-drafts__check input {
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  margin: 0;
  accent-color: #000;
  cursor: pointer;
}

.blog-drafts__open {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 0.65rem 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font: inherit;
}

.blog-drafts__cover {
  width: 64px;
  height: 48px;
  flex: 0 0 64px;
  object-fit: cover;
  border-radius: 6px;
  background: var(--color-light, #f3f4f6);
}

.blog-drafts__text {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}

.blog-drafts__text strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.blog-drafts__open:hover strong {
  color: var(--color-primary);
}

.blog-drafts__meta {
  font-size: 0.8rem;
  color: var(--text-secondary, #777);
}

.blog-drafts__expired {
  align-self: flex-start;
  padding: 0.1rem 0.45rem;
  border-radius: 4px;
  background: var(--color-brand-yellow);
  color: #000;
  font-size: 0.75rem;
  font-weight: 700;
}

.blog-drafts__pager {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.6rem;
  font-size: 0.9rem;
  color: var(--text-secondary, #555);
}

.blog-drafts__more {
  min-height: 36px;
  display: flex;
  align-items: center;
}

@media (max-width: 600px) {
  .blog-drafts__publish {
    width: 100%;
    margin-left: 0;
  }

  .blog-drafts__publish-btn {
    flex: 1 1 auto;
  }
}
</style>
