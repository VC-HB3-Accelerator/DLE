<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->

<template>
  <div
    v-if="items.length"
    ref="rootRef"
    class="blog-catalog-actions-menu"
    @keydown.esc="menuOpen = false"
  >
    <button
      type="button"
      class="blog-catalog-actions-menu__trigger"
      :class="{ 'blog-catalog-actions-menu__trigger--open': menuOpen }"
      :title="t('blog.catalogActions.menu')"
      :aria-label="t('blog.catalogActions.menu')"
      :aria-expanded="menuOpen"
      aria-haspopup="menu"
      @click="toggleMenu"
    >
      <svg class="blog-catalog-actions-menu__grid" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
      </svg>
    </button>

    <ul v-if="menuOpen" class="blog-catalog-actions-menu__drop" role="menu">
      <li v-for="item in items" :key="item.id" role="none">
        <button
          type="button"
          class="blog-catalog-actions-menu__item"
          role="menuitem"
          @click="onSelect(item.id)"
        >
          {{ item.label }}
        </button>
      </li>
    </ul>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

const props = defineProps({
  showNewListing: { type: Boolean, default: false },
  showDrafts: { type: Boolean, default: false },
  showSubscriptions: { type: Boolean, default: false },
  showSettings: { type: Boolean, default: false },
});

const emit = defineEmits(['drafts', 'subscriptions', 'settings', 'new-listing']);

const { t } = useI18n();
const menuOpen = ref(false);
const rootRef = ref(null);

const items = computed(() => {
  const list = [];
  if (props.showNewListing) {
    list.push({ id: 'new-listing', label: t('blog.catalogActions.newListing') });
  }
  if (props.showDrafts) {
    list.push({ id: 'drafts', label: t('blog.drafts.button') });
  }
  if (props.showSubscriptions) {
    list.push({ id: 'subscriptions', label: t('blog.mySubscriptions.button') });
  }
  if (props.showSettings) {
    list.push({ id: 'settings', label: t('blog.catalogActions.settings') });
  }
  return list;
});

function toggleMenu() {
  menuOpen.value = !menuOpen.value;
}

function onSelect(id) {
  menuOpen.value = false;
  emit(id);
}

function handleDocumentClick(event) {
  if (!menuOpen.value) return;
  const root = rootRef.value;
  if (root && !root.contains(event.target)) {
    menuOpen.value = false;
  }
}

function handleDocumentKeydown(event) {
  if (event.key === 'Escape') {
    menuOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick);
  document.removeEventListener('keydown', handleDocumentKeydown);
});
</script>

<style scoped>
.blog-catalog-actions-menu {
  position: relative;
  flex: 0 0 auto;
}

.blog-catalog-actions-menu__trigger {
  flex: 0 0 42px;
  width: 42px;
  height: 42px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border, #d1d5db);
  border-radius: var(--radius-lg, 8px);
  background: var(--color-white, #fff);
  color: var(--color-dark);
  cursor: pointer;
  padding: 0;
  box-sizing: border-box;
}

.blog-catalog-actions-menu__trigger:hover,
.blog-catalog-actions-menu__trigger--open {
  background: color-mix(in srgb, var(--color-light, #f3f4f6) 55%, white);
}

.blog-catalog-actions-menu__grid {
  display: block;
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.blog-catalog-actions-menu__drop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  min-width: 200px;
  margin: 0;
  padding: 8px;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(17, 24, 39, 0.12);
}

.blog-catalog-actions-menu__item {
  display: block;
  width: 100%;
  border: 0;
  background: transparent;
  text-align: left;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  color: #374151;
  font-size: 0.95rem;
}

.blog-catalog-actions-menu__item:hover {
  background: #f3f4f6;
}
</style>
