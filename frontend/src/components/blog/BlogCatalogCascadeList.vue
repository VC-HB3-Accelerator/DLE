<template>
  <section class="catalog-cascade-list" :aria-label="title">
    <div v-if="loading && !items.length" class="catalog-cascade-list__status">
      <div class="catalog-cascade-list__spinner" />
      <p>{{ t('blog.loading') }}</p>
    </div>

    <template v-else>
      <h2 class="catalog-cascade-list__title">{{ title }}</h2>
      <ul class="catalog-cascade-list__list">
        <li v-for="item in items" :key="item.value">
          <a
            :href="item.href"
            class="catalog-cascade-list__row"
            @click.prevent="emit('select', item.selection)"
          >
            <span class="catalog-cascade-list__name">{{ item.label }}</span>
            <span v-if="item.count != null" class="catalog-cascade-list__count">
              {{ countLabel(item.count) }}
            </span>
          </a>
        </li>
      </ul>
    </template>
  </section>
</template>

<script setup>
  import { computed, ref, watch } from 'vue';
  import { useI18n } from 'vue-i18n';
  import { useRouter } from 'vue-router';
  import {
    catalogSelectionToQuery,
    fetchCatalogAvailable,
    fetchCatalogFilters,
  } from '@/services/catalogFiltersService';

  const TYPE_KEY = 'Тип';
  const DEAL_KEY = 'Сделка';
  const CONDITION_KEY = 'Состояние';
  const AVAILABILITY_KEY = 'Наличие';
  const LOCATION_KEY = 'Местоположение';

  const props = defineProps({
    selection: { type: Object, required: true },
  });

  const emit = defineEmits(['select', 'empty']);

  const { t, locale } = useI18n();
  const router = useRouter();
  const loading = ref(false);
  const available = ref(null);
  const filters = ref(null);

  const section = computed(() => props.selection?.section || '');

  const stepKey = computed(() => {
    if (!props.selection?.[TYPE_KEY]) return TYPE_KEY;
    if (!props.selection?.[DEAL_KEY]) return DEAL_KEY;
    if (!props.selection?.[CONDITION_KEY]) return CONDITION_KEY;
    if (!props.selection?.[AVAILABILITY_KEY]) return AVAILABILITY_KEY;
    return '';
  });

  const title = computed(() => stepKey.value || TYPE_KEY);

  function asList(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => String(typeof item === 'object' ? item?.value || '' : item).trim())
      .filter(Boolean);
  }

  function href(selection) {
    return router.resolve({ name: 'blog', query: catalogSelectionToQuery(selection, {}) }).href;
  }

  function optionSelection(value) {
    const next = { ...props.selection, [stepKey.value]: value };
    const locations = asList(filters.value?.section?.filter_values?.[LOCATION_KEY]);
    if (stepKey.value === AVAILABILITY_KEY && locations.length === 1) {
      next[LOCATION_KEY] = locations[0];
    }
    return next;
  }

  const items = computed(() => {
    const key = stepKey.value;
    if (!section.value || !key) return [];
    const filterValues = asList(filters.value?.section?.filter_values?.[key]);
    const availableValues = asList(available.value?.values?.[key]);
    const values = filterValues.length ? filterValues : availableValues;
    const counts = available.value?.value_counts?.[key] || {};
    return values.map((value) => {
      const selection = optionSelection(value);
      const count = counts[value];
      return {
        value,
        label: value,
        count: count == null ? null : Number(count) || 0,
        selection,
        href: href(selection),
      };
    });
  });

  function countLabel(n) {
    return t('blog.carousels.count.' + new Intl.PluralRules(locale.value === 'en' ? 'en' : 'ru').select(Number(n) || 0), {
      n: (Number(n) || 0).toLocaleString(locale.value === 'en' ? 'en-US' : 'ru-RU'),
    });
  }

  async function load() {
    if (!section.value) return;
    loading.value = true;
    const params = { scope: 'blog', section: section.value };
    for (const key of [TYPE_KEY, DEAL_KEY, CONDITION_KEY, AVAILABILITY_KEY]) {
      if (props.selection?.[key]) params[key] = props.selection[key];
    }
    try {
      const [availablePayload, filtersPayload] = await Promise.all([
        fetchCatalogAvailable(params),
        fetchCatalogFilters({ scope: 'blog', only_used: 1, section: section.value }),
      ]);
      available.value = availablePayload;
      filters.value = filtersPayload;
      if (!items.value.length) emit('empty', section.value);
    } finally {
      loading.value = false;
    }
  }

  watch(
    () => JSON.stringify(props.selection || {}),
    () => {
      available.value = null;
      filters.value = null;
      load();
    },
    { immediate: true }
  );
</script>

<style scoped>
  .catalog-cascade-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    padding-top: 12px;
  }

  .catalog-cascade-list__title {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
    line-height: 1.25;
    color: var(--color-dark);
  }

  .catalog-cascade-list__list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .catalog-cascade-list__row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 48px;
    padding: 10px 16px;
    box-sizing: border-box;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg, 8px);
    background: var(--color-white, #fff);
    color: var(--color-dark);
    text-align: left;
    text-decoration: none;
    transition: border-color var(--transition-fast);
  }

  .catalog-cascade-list__row:hover,
  .catalog-cascade-list__row:focus-visible {
    border-color: var(--color-grey);
    outline: none;
  }

  .catalog-cascade-list__name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.3;
  }

  .catalog-cascade-list__count {
    flex: 0 0 auto;
    font-size: 13px;
    color: var(--color-grey, #6b7280);
    white-space: nowrap;
  }

  .catalog-cascade-list__status {
    text-align: center;
    padding: 48px var(--spacing-lg, 16px);
    color: var(--color-grey, #6b7280);
  }

  .catalog-cascade-list__spinner {
    width: 40px;
    height: 40px;
    margin: 0 auto var(--spacing-md, 12px);
    border: 3px solid var(--color-light, #f3f4f6);
    border-top-color: var(--color-primary);
    border-radius: 50%;
    animation: catalog-cascade-spin 1s linear infinite;
  }

  @keyframes catalog-cascade-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 768px) {
    .catalog-cascade-list__title {
      font-size: 18px;
    }

    .catalog-cascade-list__row {
      flex-wrap: wrap;
      row-gap: 2px;
    }

    .catalog-cascade-list__count {
      flex-basis: 100%;
      white-space: normal;
    }
  }
</style>
