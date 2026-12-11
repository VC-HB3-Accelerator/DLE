<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Строка фильтров ленты объявлений: каскад, меню действий, переключатель вида.
-->

<template>
  <BlogCatalogFilters
    :model-value="modelValue"
    :route-section="routeSection"
    :section-title="sectionTitle"
    scope="blog"
    :only-used="onlyUsed"
    :wide="wide"
    :fixed-width="fixedWidth"
    :has-actions="showCatalogActionsMenu"
    @update:model-value="$emit('update:modelValue', $event)"
    @change="(value, meta) => $emit('change', value, meta)"
  >
    <BlogCatalogActionsMenu
      :show-new-listing="canCreatePage"
      :show-drafts="canCreatePage"
      :show-subscriptions="isAuthenticated"
      :show-settings="canManageFeed"
      @new-listing="goToNewListing"
      @drafts="goToDrafts"
      @subscriptions="goToMySubscriptions"
      @settings="openFeedSettings"
    />
    <template v-if="showViewToggle" #tools>
      <div class="blog-view-toggle" role="group" :aria-label="t('blog.view.label')">
        <button
          type="button"
          class="blog-view-toggle__btn"
          :class="{ 'is-on': feedView === 'grid' }"
          :title="t('blog.view.grid')"
          :aria-label="t('blog.view.grid')"
          :aria-pressed="feedView === 'grid'"
          @click="setFeedView('grid')"
        >
          <el-icon :size="18"><Monitor /></el-icon>
        </button>
        <button
          type="button"
          class="blog-view-toggle__btn"
          :class="{ 'is-on': feedView === 'list' }"
          :title="t('blog.view.list')"
          :aria-label="t('blog.view.list')"
          :aria-pressed="feedView === 'list'"
          @click="setFeedView('list')"
        >
          <el-icon :size="18" class="blog-view-toggle__phone">
            <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <rect x="6.75" y="1.75" width="10.5" height="20.5" rx="2.25" stroke="currentColor" stroke-width="1.75" />
            </svg>
          </el-icon>
        </button>
      </div>
    </template>
  </BlogCatalogFilters>
</template>

<script setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Monitor } from '@element-plus/icons-vue';
import BlogCatalogFilters from './BlogCatalogFilters.vue';
import BlogCatalogActionsMenu from './BlogCatalogActionsMenu.vue';
import { usePermissions } from '@/composables/usePermissions';
import { PERMISSIONS } from '@/composables/permissions.js';
import { useBlogFeedView } from '@/composables/useBlogFeedView';

const props = defineProps({
  modelValue: { type: Object, default: () => ({}) },
  routeSection: { type: String, default: '' },
  sectionTitle: { type: String, default: '' },
  onlyUsed: { type: Boolean, default: true },
  wide: { type: Boolean, default: false },
  fixedWidth: { type: Boolean, default: false },
  isAuthenticated: { type: Boolean, default: false },
  showViewToggle: { type: Boolean, default: true },
});

defineEmits(['update:modelValue', 'change']);

const router = useRouter();
const { t } = useI18n();
const { hasPermission } = usePermissions();

const canManageFeed = computed(() => hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS));
const canCreatePage = computed(
  () =>
    hasPermission(PERMISSIONS.MANAGE_LEGAL_DOCS) || hasPermission(PERMISSIONS.CREATE_OWN_ARTICLES)
);
const showCatalogActionsMenu = computed(
  () => canCreatePage.value || props.isAuthenticated || canManageFeed.value
);

const { feedView, setFeedView } = useBlogFeedView();

function openFeedSettings() {
  router.push({ name: 'blog-feed-settings' });
}

function goToMySubscriptions() {
  router.push({ name: 'blog-my-subscriptions' });
}

function goToDrafts() {
  router.push({ name: 'blog-drafts' });
}

function goToNewListing() {
  router.push({ name: 'content-create', query: { visibility: 'public' } });
}
</script>

<style scoped>
.blog-view-toggle {
  flex: 0 0 auto;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 0.1rem;
  padding: 0.15rem;
  border-radius: 8px;
  background: color-mix(in srgb, currentColor 8%, transparent);
}

.blog-view-toggle__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.55;
}

.blog-view-toggle__btn.is-on {
  opacity: 1;
  background: color-mix(in srgb, currentColor 14%, transparent);
}

.blog-view-toggle__phone {
  fill: none;
}
</style>
