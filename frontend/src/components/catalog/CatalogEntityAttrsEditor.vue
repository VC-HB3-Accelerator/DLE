<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Редактор: раздел + выбор значений из справочника полей раздела.
-->
<template>
  <div class="catalog-attrs">
    <label v-if="!lockSection" class="catalog-attrs__field">
      <span class="catalog-attrs__label">
        {{ t('catalogFilters.section') }}<span v-if="required" class="catalog-attrs__req">*</span>
      </span>
      <select
        class="catalog-attrs__select"
        :class="{ 'catalog-attrs__select--error': showErrors && sectionMissing }"
        :value="sectionId || ''"
        :disabled="disabled || loading"
        @change="onSection($event.target.value)"
      >
        <option value="">{{ emptyOptionLabel }}</option>
        <option v-for="s in selectableSections" :key="s.id" :value="s.id">
          {{ sectionLabel(s) }}
        </option>
      </select>
    </label>

    <p v-if="!sectionOnly && sectionId && !fields.length" class="catalog-attrs__hint">
      {{ t('catalogFilters.noFieldsInSection') }}
    </p>

    <template v-if="!sectionOnly" v-for="field in fields" :key="field.key">
      <label class="catalog-attrs__field">
        <span class="catalog-attrs__label">
          {{ field.key }}<span v-if="required" class="catalog-attrs__req">*</span>
        </span>
        <select
          class="catalog-attrs__select"
          :class="{ 'catalog-attrs__select--error': showErrors && required && !valueFor(field.key) }"
          :value="valueFor(field.key)"
          :disabled="disabled || loading"
          @change="onFieldValue(field.key, $event.target.value)"
        >
          <option value="">{{ emptyOptionLabel }}</option>
          <option v-for="opt in field.options" :key="opt" :value="opt">{{ opt }}</option>
        </select>
      </label>
      <label
        v-if="field.key === CATALOG_BRAND_KEY && brandCustomVisible"
        class="catalog-attrs__field catalog-attrs__field--stacked"
      >
        <span class="catalog-attrs__label">
          {{ t('catalogFilters.brandCustom') }}<span class="catalog-attrs__req">*</span>
        </span>
        <div class="catalog-attrs__control">
          <input
            class="catalog-attrs__input"
            :class="{ 'catalog-attrs__select--error': showErrors && !brandCustomTrimmed }"
            type="text"
            maxlength="120"
            :value="brandCustom"
            :disabled="disabled"
            :placeholder="t('catalogFilters.brandCustomPlaceholder')"
            @input="emit('update:brandCustom', $event.target.value)"
          />
          <span class="catalog-attrs__hint">{{ t('catalogFilters.brandCustomHint') }}</span>
        </div>
      </label>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  CATALOG_BRAND_KEY,
  CATALOG_OTHER_BRAND,
  fetchCatalogSections,
  resolveCatalogOptions,
} from '@/services/catalogFiltersService';

const props = defineProps({
  sectionId: { type: String, default: '' },
  attrs: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  /** Объявление ленты: раздел и все поля обязательны, при «Другой бренд» — название бренда. */
  required: { type: Boolean, default: false },
  showErrors: { type: Boolean, default: false },
  brandCustom: { type: String, default: '' },
  /** Раздел задан снаружи (URL) — не показывать select раздела. */
  lockSection: { type: Boolean, default: false },
  /** Разделы, которых нет в списке выбора (уже выбранный остаётся). */
  hiddenSectionSlugs: { type: Array, default: () => [] },
  /** Ключи полей справочника, скрытые в UI (значения attrs родитель может держать сам). */
  hiddenAttrKeys: { type: Array, default: () => [] },
  /** Только выбор раздела (поля справочника не показываются). */
  sectionOnly: { type: Boolean, default: false },
});

const emit = defineEmits(['update:sectionId', 'update:attrs', 'update:brandCustom', 'missing']);

const { t, locale } = useI18n();
const loading = ref(false);
const sections = ref([]);

const currentSection = computed(() =>
  sections.value.find((s) => s.id === props.sectionId) || null
);

const selectableSections = computed(() => sections.value.filter((s) => (
  s.id === props.sectionId || !props.hiddenSectionSlugs.includes(s.slug)
)));

const selectionMap = computed(() => {
  const map = {};
  for (const row of props.attrs || []) {
    if (row?.key && row?.value) map[row.key] = row.value;
  }
  return map;
});

const fields = computed(() => {
  const s = currentSection.value;
  if (!s) return [];
  const keys = s.filter_keys || [];
  const sel = selectionMap.value;
  const hidden = new Set(props.hiddenAttrKeys || []);
  return keys
    .filter((key) => !hidden.has(key))
    .map((key) => {
      const resolved = resolveCatalogOptions({
        key,
        filterKeys: keys,
        filterValues: s.filter_values || {},
        filterLinks: s.filter_links || {},
        selection: sel,
        fallbackOptions: (s.filter_values && s.filter_values[key]) || [],
      });
      const opts = resolved.map((o) => o.value ?? o);
      const current = sel[key];
      if (current && !opts.includes(current)) opts.unshift(current);
      return { key, options: opts };
    });
});

const emptyOptionLabel = computed(() => (
  props.required ? t('catalogFilters.pickPlaceholder') : t('catalogFilters.any')
));

const sectionMissing = computed(() => !props.sectionId || !currentSection.value);

const brandCustomVisible = computed(() => (
  props.required && selectionMap.value[CATALOG_BRAND_KEY] === CATALOG_OTHER_BRAND
));

const brandCustomTrimmed = computed(() => String(props.brandCustom || '').trim());

const missingFields = computed(() => {
  if (!props.required) return [];
  if (sectionMissing.value) return [t('catalogFilters.section')];
  const out = [];
  for (const f of fields.value) {
    if (valueFor(f.key)) continue;
    out.push(f.key);
  }
  if (brandCustomVisible.value && !brandCustomTrimmed.value) out.push(t('catalogFilters.brandCustom'));
  return out;
});

watch(missingFields, (list) => emit('missing', list), { immediate: true });

function sectionLabel(s) {
  if (locale.value === 'en') return s.label_en || s.label_ru || s.slug;
  return s.label_ru || s.label_en || s.slug;
}

function valueFor(key) {
  const row = (props.attrs || []).find((a) => a.key === key);
  return row?.value || '';
}

function emitAttrs(map) {
  const list = fields.value
    .map((f) => ({ key: f.key, value: map[f.key] || '' }))
    .filter((r) => r.value);
  emit('update:attrs', list);
}

function onSection(id) {
  emit('update:sectionId', id || '');
  emit('update:attrs', []);
}

function onFieldValue(key, value) {
  const s = currentSection.value;
  const keys = s?.filter_keys || [];
  const map = {};
  for (const f of fields.value) {
    map[f.key] = f.key === key ? value : valueFor(f.key);
  }
  map[key] = value;
  const idx = keys.indexOf(key);
  if (idx >= 0) {
    for (let i = idx + 1; i < keys.length; i += 1) {
      const childKey = keys[i];
      const allowed = resolveCatalogOptions({
        key: childKey,
        filterKeys: keys,
        filterValues: s.filter_values || {},
        filterLinks: s.filter_links || {},
        selection: map,
        fallbackOptions: (s.filter_values && s.filter_values[childKey]) || [],
      }).map((o) => o.value ?? o);
      if (map[childKey] && !allowed.includes(map[childKey])) map[childKey] = '';
    }
  }
  emitAttrs(map);
}

async function loadSections() {
  loading.value = true;
  try {
    sections.value = await fetchCatalogSections({ all: 0 });
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.sectionId,
  () => {
    // при смене раздела снаружи синхронизация attrs остаётся на родителе
  }
);

onMounted(loadSections);
</script>

<style scoped>
.catalog-attrs {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  min-width: 0;
}

.catalog-attrs__field {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

.catalog-attrs__field--stacked {
  align-items: flex-start;
}

.catalog-attrs__label {
  flex: 0 0 9.5rem;
  max-width: 40%;
  font-size: var(--font-size-sm);
  color: var(--color-grey-dark);
  line-height: 1.3;
}

.catalog-attrs__control {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.catalog-attrs__select,
.catalog-attrs__input {
  flex: 1 1 0;
  min-width: 0;
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border: 1px solid var(--color-border, #d1d5db);
  border-radius: 8px;
  box-sizing: border-box;
  font: inherit;
  background: var(--color-white, #fff);
}

.catalog-attrs__field:not(.catalog-attrs__field--stacked) > .catalog-attrs__select {
  flex: 1 1 0;
}

.catalog-attrs__select--error {
  border-color: #dc2626;
  box-shadow: 0 0 0 1px #dc2626;
}

.catalog-attrs__req {
  margin-left: 2px;
  color: #dc2626;
}

.catalog-attrs__hint {
  margin: 0;
  font-size: var(--font-size-sm);
  color: var(--color-grey-dark);
  line-height: 1.35;
}

@media (max-width: 480px) {
  .catalog-attrs__field {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }

  .catalog-attrs__label {
    flex: none;
    max-width: none;
  }

  /* В колонке flex-basis 0 сжимал поле до высоты текста */
  .catalog-attrs__field:not(.catalog-attrs__field--stacked) > .catalog-attrs__select,
  .catalog-attrs__input {
    flex: none;
  }
}
</style>
