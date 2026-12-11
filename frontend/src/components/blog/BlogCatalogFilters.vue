<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Cascade: select + действия = ширина карточки; чипы с × под полем на ту же ширину.
-->
<template>
  <div
    ref="rootRef"
    class="blog-catalog-filters"
    :class="{
      'blog-catalog-filters--wide': wide,
      'blog-catalog-filters--fixed': fixedWidth,
    }"
    :data-bar-mode="barFieldMode"
    :data-section="displaySection || ''"
    :data-bar-key="barFilter?.filter?.key || ''"
    :data-section-only="sectionOnly ? '1' : '0'"
  >
    <div class="blog-catalog-filters__bar">
      <label v-if="chipsOnly && chipsOnlyPending" class="blog-catalog-filters__field">
        <select disabled :aria-label="t('common.loading')">
          <option>{{ t('common.loading') }}</option>
        </select>
      </label>

      <label v-else-if="chipsOnly" class="blog-catalog-filters__field">
        <select disabled :aria-label="chipsOnlyBarLabel">
          <option>{{ chipsOnlyBarLabel }}</option>
        </select>
      </label>

      <label v-else-if="barFieldMode === 'loading'" class="blog-catalog-filters__field">
        <select disabled :aria-label="t('common.loading')">
          <option>{{ t('common.loading') }}</option>
        </select>
      </label>

      <label v-else-if="barFieldMode === 'section-pick'" class="blog-catalog-filters__field">
        <select
          value=""
          :disabled="loading"
          :aria-label="t('catalogFilters.section')"
          @change="onSection($event.target.value)"
        >
          <option value="">{{ t('catalogFilters.allSections') }}</option>
          <option v-for="s in sections" :key="s.id" :value="s.slug">
            {{ sectionLabel(s) }}
          </option>
        </select>
      </label>

      <label v-else-if="barFieldMode === 'cascade' && barFilter" :key="barFilter.filter.key" class="blog-catalog-filters__field">
        <select
          ref="activeSelectRef"
          :value="barFilter.selectValue"
          :disabled="loading"
          :aria-label="barFilter.filter.label || barFilter.filter.key"
          @change="onBarFilterChange($event)"
        >
          <option value="">{{ barFilter.filter.label || barFilter.filter.key }}</option>
          <template v-for="opt in barOptions" :key="String(opt.value)">
            <option v-if="opt.divider" disabled class="blog-catalog-filters__divider">──────────</option>
            <option v-else :value="opt.value" :class="{ 'blog-catalog-filters__option--empty': opt.empty }">
              {{ opt.text }}
            </option>
          </template>
        </select>
      </label>

      <!-- section | запасной loading: resolveCatalogBarFieldMode никогда не null -->
      <label v-else class="blog-catalog-filters__field">
        <select
          v-if="barFieldMode === 'section'"
          :value="displaySection"
          :disabled="loading"
          :aria-label="t('catalogFilters.section')"
          @change="onSection($event.target.value)"
        >
          <option v-for="s in sections" :key="s.id" :value="s.slug">
            {{ sectionLabel(s) }}
          </option>
          <option
            v-if="displaySection && !sections.some((s) => s.slug === displaySection || s.id === displaySection)"
            :value="displaySection"
          >
            {{ sectionTitle || displaySection }}
          </option>
        </select>
        <select v-else disabled :aria-label="t('common.loading')">
          <option>{{ t('common.loading') }}</option>
        </select>
      </label>

      <!-- Поле каскада | слот (меню действий) | переключатель вида -->
      <div
        v-if="$slots.default && hasActions"
        class="blog-catalog-filters__create"
        :class="{
          'blog-catalog-filters__create--grow':
            cascadeComplete && !barFilter && !sectionOnly,
        }"
      >
        <slot />
      </div>

      <slot name="tools" />
    </div>

    <div v-if="hasChips" class="blog-catalog-filters__chips">
      <button
        v-if="displaySection"
        type="button"
        class="blog-catalog-filters__chip"
        :title="t('catalogFilters.removeChip', { label: sectionChipLabel })"
        @click="clearFrom('section')"
      >
        <span class="blog-catalog-filters__chip-text">{{ sectionChipLabel }}</span>
        <span class="blog-catalog-filters__chip-x" aria-hidden="true">×</span>
      </button>

      <button
        v-for="chip in selectedChips"
        :key="chip.key"
        type="button"
        class="blog-catalog-filters__chip"
        :title="t('catalogFilters.removeChip', { label: chip.label })"
        @click="clearFrom(chip.key)"
      >
        <span class="blog-catalog-filters__chip-text">{{ chip.label }}</span>
        <span class="blog-catalog-filters__chip-x" aria-hidden="true">×</span>
      </button>

      <button
        v-if="tailChip"
        type="button"
        class="blog-catalog-filters__chip"
        :title="t('catalogFilters.removeChip', { label: tailChip })"
        @click="$emit('clear-tail')"
      >
        <span class="blog-catalog-filters__chip-text">{{ tailChip }}</span>
        <span class="blog-catalog-filters__chip-x" aria-hidden="true">×</span>
      </button>
    </div>

    <p v-if="loadError" class="blog-catalog-filters__error">{{ loadError }}</p>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  CATALOG_BRAND_KEY,
  emptyCatalogSelection,
  fetchCatalogAvailable,
  fetchCatalogFilters,
  resolveCatalogOptions,
} from '@/services/catalogFiltersService';
import { resolveCatalogBarFieldMode } from '@/utils/catalogBarFieldMode';

const props = defineProps({
  modelValue: { type: Object, default: () => emptyCatalogSelection() },
  scope: { type: String, default: 'blog' },
  onlyUsed: { type: Boolean, default: true },
  /** Лента плиткой: строка фильтра на всю ширину сетки. */
  wide: { type: Boolean, default: false },
  /** Анкеты: ширина строки строго совпадает с общей шириной формы. */
  fixedWidth: { type: Boolean, default: false },
  /** В переданном слоте действительно есть видимые кнопки. */
  hasActions: { type: Boolean, default: false },
  /** Страница объявления: плашка модели после бренда, × — назад к карточкам (clear-tail). */
  tailChip: { type: String, default: '' },
  /** Название раздела, пока справочник разделов грузится («Авто», не «auto») */
  sectionTitle: { type: String, default: '' },
  /** section из адреса, если v-model ещё не успел синхронизироваться (F5). */
  routeSection: { type: String, default: '' },
  /** Карточка: плашки из выбора, без справочника /catalog/filters. Каскад — на ленте. */
  chipsOnly: { type: Boolean, default: false },
  /** Карточка: API ещё не вернул catalog_selection. */
  chipsOnlyPending: { type: Boolean, default: false },
});

const emit = defineEmits(['update:modelValue', 'change', 'clear-tail']);

const TYPE_KEY = 'Тип';
const ANY_VALUE = '*';

const { t, locale } = useI18n();
const loading = ref(false);
const loadError = ref('');
const filtersReady = ref(false);
const sections = ref([]);
const filters = ref([]);
const filterLinks = ref({});
const activeSectionMeta = ref(null);
/** Ответ /filters/available для выбора selectionKey; values = null — без сужения; counts — объявлений по значению */
const availableState = ref({ key: null, values: null, counts: null });

const selection = computed(() => props.modelValue || emptyCatalogSelection());

const displaySection = computed(() => selection.value.section || props.routeSection || '');

/** Выбранные фасеты кроме section (на шаге раздела каскад в карусели — /available не ждём). */
const hasSelectionBeyondSection = computed(() =>
  Object.entries(selection.value).some(([k, v]) => k !== 'section' && v)
);

/** Карточка: в поле — последнее значение выбора, как в готовом HTML. Справочник не нужен. */
const chipsOnlyBarLabel = computed(() => {
  const entries = Object.entries(selection.value).filter(([k, v]) => k !== 'section' && v);
  const last = entries.length ? String(entries[entries.length - 1][1]) : '';
  return last || props.sectionTitle || selection.value.section || '';
});

const selectionKey = computed(() => JSON.stringify(
  Object.entries(selection.value)
    .filter(([, v]) => v)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
));

const availableReady = computed(() => {
  /* F5 на ?section=special: только раздел — карусель типов, не блокируем строку на /available */
  if (
    displaySection.value
    && filtersReady.value
    && !loading.value
    && !hasSelectionBeyondSection.value
  ) {
    return true;
  }
  return availableState.value.key === selectionKey.value;
});

/** Страница раздела: в поле — те же типы, что карточки под ним (Кроссовер, Внедорожник…), а не список разделов. */
const sectionTypeFilter = computed(() => {
  const section = selection.value.section;
  if (!section) return null;
  if (hasSelectionBeyondSection.value || loading.value || !filtersReady.value) return null;
  const f = filters.value.find((x) => x?.key === TYPE_KEY);
  if (!f) return null;
  const options = optionsForFilter(f);
  return options.length ? { ...f, options } : null;
});

/** Раздел без дополнительных полей: сохраняем в строке фильтра переключатель раздела. */
const sectionOnly = computed(() => Boolean(
  displaySection.value
  && !loading.value
  && filtersReady.value
  && availableReady.value
  && !sectionTypeFilter.value
  && (!filters.value.length || !hasSelectionBeyondSection.value)
));

/** Шаг без значений в справочнике — пропускаем */
function isEmptyStep(options) {
  return !options.length;
}

const sectionChipLabel = computed(() => {
  const slug = displaySection.value;
  const s = sections.value.find((x) => x.slug === slug || x.id === slug);
  if (s) return sectionLabel(s);
  if (props.sectionTitle) return props.sectionTitle;
  return slug || '';
});

/**
 * Поля раздела ещё не пришли — плашки по выбору в порядке адреса (`catalog_selection` объявления — в порядке тегов),
 * чтобы строка сразу была своей высоты: без второго сдвига страницы и в размер HTML для ботов.
 */
const chipsBySelection = computed(() => !filters.value.length);

const selectedChips = computed(() => {
  const out = [];
  const sel = selection.value;
  /* Без раздела: полей раздела нет — чипы прямо по выбору */
  if (!sel.section) {
    for (const [key, v] of Object.entries(sel)) {
      if (key !== 'section' && v) out.push({ key, label: String(v) });
    }
    return out;
  }
  const keys = chipsBySelection.value
    ? Object.keys(sel).filter((k) => k !== 'section')
    : filters.value.map((f) => f?.key).filter(Boolean);
  for (const key of new Set(keys)) {
    const v = sel[key];
    if (!v) continue;
    /* «*» с шагов-плиток: «Все бренды» — плашкой, остальные «все» не показываем */
    if (v === ANY_VALUE) {
      if (key === CATALOG_BRAND_KEY) out.push({ key, label: t('blog.location.allBrands') });
      continue;
    }
    out.push({ key, label: String(v).split(',').map((s) => s.trim()).join(', ') });
  }
  return out;
});

const hasChips = computed(() => Boolean(displaySection.value) || selectedChips.value.length > 0 || Boolean(props.tailChip));

function optionsForFilter(f) {
  const key = f?.key;
  if (!key) return [];
  /* Все значения справочника, включая те, под которыми пока нет объявлений */
  const options = resolveCatalogOptions({
    key,
    filterKeys: filters.value.map((x) => x.key),
    filterValues: activeSectionMeta.value?.filter_values || {},
    filterLinks: filterLinks.value,
    selection: selection.value,
    fallbackOptions: f.options || [],
  });
  return options;
}

/** Первый ключ без выбранного значения */
const activeFilter = computed(() => {
  if (!selection.value.section || loading.value || !availableReady.value) return null;
  for (const f of filters.value) {
    const key = f?.key;
    if (!key) continue;
    if (!selection.value[key]) {
      const options = optionsForFilter(f);
      if (isEmptyStep(options)) continue;
      return { ...f, options };
    }
  }
  return null;
});

/** Каскад пройден (в т.ч. бренд) — поле не пропадает: последний выбранный шаг, чтобы сменить значение. */
const lastChosenBar = computed(() => {
  if (!selection.value.section || loading.value || !availableReady.value) return null;
  let last = null;
  for (const f of filters.value) {
    const key = f?.key;
    if (!key || !selection.value[key]) continue;
    const options = optionsForFilter(f);
    if (options.length) last = { f, options };
  }
  if (!last) return null;
  const cur = String(selection.value[last.f.key]);
  const known = last.options.some((o) => String(o.value) === cur)
    || (last.f.key === CATALOG_BRAND_KEY && cur === ANY_VALUE);
  return { filter: { ...last.f, options: last.options }, selectValue: known ? cur : '' };
});

const barFilter = computed(() => {
  if (sectionTypeFilter.value) return { filter: sectionTypeFilter.value, selectValue: '' };
  const pick = activeFilter.value;
  if (pick) return { filter: pick, selectValue: '' };
  return lastChosenBar.value;
});

const barFieldMode = computed(() =>
  resolveCatalogBarFieldMode({
    chipsOnly: props.chipsOnly,
    chipsOnlyPending: props.chipsOnlyPending,
    loading: loading.value,
    filtersReady: filtersReady.value,
    availableReady: availableReady.value,
    displaySection: displaySection.value,
    sectionOnly: sectionOnly.value,
    hasBarFilter: Boolean(barFilter.value),
  })
);

/** Бренд: все значения справочника; с объявлениями — сверху (больше — выше), ниже черта и остальные серым */
function isRankedKey(key) {
  return key === CATALOG_BRAND_KEY;
}

/** Смена уже выбранного бренда: числа без этого шага, иначе у остальных значений было бы 0 */
const barRecountKey = computed(() => {
  const bar = barFilter.value;
  if (!bar?.selectValue || !isRankedKey(bar.filter.key)) return '';
  return JSON.stringify([selectionKey.value, bar.filter.key]);
});
const barCounts = ref({ key: '', counts: null });

watch(barRecountKey, async (key) => {
  if (!key) return;
  const filterKey = barFilter.value.filter.key;
  const params = { scope: props.scope };
  for (const [k, v] of Object.entries(selection.value)) {
    if (k !== filterKey && v && v !== ANY_VALUE) params[k] = v;
  }
  try {
    const data = await fetchCatalogAvailable(params);
    if (key === barRecountKey.value) barCounts.value = { key, counts: data?.value_counts || null };
  } catch (e) {
    console.error('[BlogCatalogFilters] bar counts:', e);
  }
});

const barOptions = computed(() => {
  const bar = barFilter.value;
  const options = bar?.filter.options || [];
  const key = bar?.filter.key;
  const base = options.map((o) => ({ ...o, text: o.label || o.value }));
  if (!bar || !isRankedKey(key)) return base;
  const all = bar.selectValue
    ? (barCounts.value.key === barRecountKey.value ? barCounts.value.counts : null)
    : availableState.value.counts;
  /* Плитка «Все бренды» в шаге бренда */
  const allBrands = { value: ANY_VALUE, text: t('blog.location.allBrands') };
  if (!all) return key === CATALOG_BRAND_KEY ? [allBrands] : base;
  const counts = all[key] || {};
  const ranked = base
    .map((o) => ({ ...o, count: counts[String(o.value)] || 0 }))
    .sort((a, b) => b.count - a.count);
  if (key === CATALOG_BRAND_KEY) {
    return [allBrands, ...ranked.filter((o) => o.count > 0)];
  }
  const out = [];
  for (const o of ranked) {
    if (!o.count && out.length && !out[out.length - 1].empty) out.push({ divider: true, value: '\u0000divider' });
    out.push({ ...o, empty: !o.count });
  }
  return out;
});

function onBarFilterChange(event) {
  const value = event?.target?.value;
  const key = barFilter.value?.filter?.key;
  if (!key || !value) return;
  onAttr(key, value);
}

const cascadeComplete = computed(() => {
  if (!selection.value.section) return false;
  if (loading.value || !filtersReady.value || !availableReady.value) return false;
  if (!filters.value.length) return true;
  return filters.value.every((f) => {
    const key = f?.key;
    if (!key) return true;
    return Boolean(selection.value[key]) || isEmptyStep(optionsForFilter(f));
  });
});

function sectionLabel(s) {
  if (!s) return '';
  if (locale.value === 'en') return s.label_en || s.label_ru || s.slug;
  return s.label_ru || s.label_en || s.slug;
}

/** meta.removed (+ key) — снята плашка: лента может вернуться на предыдущую страницу истории. */
function emitSelection(next, meta = {}) {
  emit('update:modelValue', next);
  emit('change', next, meta);
}

function onSection(slug) {
  emitSelection({ section: slug || '' });
}

function onAttr(key, value) {
  if (!key || !value) return;
  const next = {
    section: selection.value.section || '',
  };
  for (const f of filters.value) {
    const k = f?.key;
    if (!k) continue;
    if (k === key) {
      next[k] = value;
      continue;
    }
    const cur = selection.value[k];
    if (!cur) continue;
    next[k] = cur;
  }
  emitSelection(next);
}

function clearFrom(key) {
  if (props.chipsOnly && key !== 'section') {
    const next = { section: selection.value.section || '' };
    for (const [k, v] of Object.entries(selection.value)) {
      if (k === 'section') continue;
      if (k === key) break;
      if (v) next[k] = v;
    }
    emitSelection(next, { removed: true, key });
    return;
  }
  if (key === 'section') {
    emitSelection(emptyCatalogSelection(), { removed: true, key });
    return;
  }
  const next = {
    section: selection.value.section || '',
  };
  for (const f of filters.value) {
    const k = f?.key;
    if (!k) continue;
    if (k === key) break;
    const cur = selection.value[k];
    if (cur) next[k] = cur;
  }
  emitSelection(next, { removed: true, key });
}

async function load() {
  if (props.chipsOnly) return;
  loading.value = true;
  loadError.value = '';
  filtersReady.value = false;
  try {
    const params = {
      scope: props.scope,
      only_used: props.onlyUsed ? 1 : 0,
    };
    const section = selection.value.section || props.routeSection || '';
    if (section) params.section = section;
    const data = await fetchCatalogFilters(params);
    sections.value = Array.isArray(data?.sections) ? data.sections : [];
    filters.value = Array.isArray(data?.filters) ? data.filters.filter((f) => f && f.key) : [];
    filterLinks.value = data?.filter_links && typeof data.filter_links === 'object'
      ? data.filter_links
      : (data?.section?.filter_links || {});
    activeSectionMeta.value = data?.section || null;
  } catch (e) {
    console.error('[BlogCatalogFilters]', e);
    loadError.value = e.response?.data?.error || e.message || t('blog.loadErrorDefault');
    if (!selection.value.section) sections.value = [];
    filters.value = [];
  } finally {
    filtersReady.value = true;
    loading.value = false;
  }
}

async function loadAvailable() {
  const key = selectionKey.value;
  const params = { scope: props.scope };
  for (const [k, v] of Object.entries(selection.value)) {
    if (v && v !== ANY_VALUE) params[k] = v;
  }
  try {
    const data = await fetchCatalogAvailable(params);
    if (key !== selectionKey.value) return;
    availableState.value = {
      key,
      values: data?.values || null,
      counts: data?.value_counts || null,
    };
  } catch (e) {
    console.error('[BlogCatalogFilters] available:', e);
    if (key === selectionKey.value) {
      availableState.value = { key, values: null, counts: null };
    }
  }
}

watch(
  () => [selection.value.section, props.onlyUsed],
  () => {
    load();
  }
);

watch(selectionKey, () => {
  if (props.chipsOnly) return;
  loadAvailable();
});

watch([filtersReady, loading], () => {
  if (props.chipsOnly) return;
  if (!filtersReady.value || loading.value || !displaySection.value) return;
  if (availableState.value.key !== selectionKey.value) loadAvailable();
});

watch(
  () => props.routeSection,
  (slug) => {
    if (props.chipsOnly || !slug || selection.value.section) return;
    emitSelection({ ...emptyCatalogSelection(), section: slug });
  },
  { immediate: true }
);

onMounted(() => {
  load();
  loadAvailable();
});

const rootRef = ref(null);
const activeSelectRef = ref(null);

/** «Продолжить» под фото в «Продать»: прокрутить к полю следующего шага и открыть его список. */
function focusActiveField() {
  rootRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const el = activeSelectRef.value;
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  try {
    el.showPicker?.();
  } catch {
    /* showPicker без поддержки браузера — остаётся фокус */
  }
}

defineExpose({ focusActiveField });
</script>

<style scoped>
.blog-catalog-filters {
  /* как у .blog-feed-card */
  width: 100%;
  max-width: var(--feed-form-width, 640px);
  margin: 0 auto var(--spacing-md, 16px);
  box-sizing: border-box;
}

.blog-catalog-filters--wide {
  max-width: none;
}

.blog-catalog-filters--fixed {
  width: var(--feed-form-width, 640px);
  max-width: var(--feed-form-width, 640px);
}

.blog-catalog-filters__bar {
  display: flex;
  align-items: stretch;
  gap: 8px;
  width: 100%;
  min-height: 42px;
  box-sizing: border-box;
}

.blog-catalog-filters__field {
  flex: 1 1 auto;
  /* иначе flex+min-width:0 сжимает select в 0px (F5, cascade рядом с меню действий) */
  min-width: 12rem;
  display: flex;
  /* размер поля — на обёртке: на телефоне общее правило «не мельче 16px» сохраняет 18px */
  font-size: 18px;
}

.blog-catalog-filters__field select {
  box-sizing: border-box;
  width: 100%;
  height: 42px;
  padding: 0 14px;
  border: 1px solid var(--color-grey-light, var(--color-border, #d1d5db));
  border-radius: var(--radius-lg, 8px);
  background: #fff;
  color: #000;
  font-family: inherit;
  font-size: 18px;
  font-weight: 700;  letter-spacing: 0.01em;
  cursor: pointer;
}

.blog-catalog-filters__field select:disabled {
  cursor: default;
  opacity: 0.6;
}

.blog-catalog-filters__field option {
  background: #fff;
  color: #000;
  font-weight: 700;}

.blog-catalog-filters__field option.blog-catalog-filters__option--empty {
  color: var(--color-grey, #6b7280);
  font-weight: 400;
}

.blog-catalog-filters__field option.blog-catalog-filters__divider {
  color: var(--color-border, #d1d5db);
  font-weight: 400;
}

/* Список пунктов стилизуется только в браузерах с customizable select; в остальных — системный */
@supports (appearance: base-select) {
  .blog-catalog-filters__field select,
  .blog-catalog-filters__field select::picker(select) {
    appearance: base-select;
  }

  .blog-catalog-filters__field select {
    display: flex;
    align-items: center;
  }

  /* Длинные названия типов не раздвигают список за край экрана — переносятся */
  .blog-catalog-filters__field select::picker(select) {
    box-sizing: border-box;
    inline-size: min(anchor-size(width), calc(100vw - 16px));
    max-block-size: min(70dvh, 560px);
    overflow-y: auto;
    padding: 6px 0;
    border: 1px solid #000;
    border-radius: var(--radius-lg, 8px);
    background: #fff;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  }

  .blog-catalog-filters__field option {
    padding: 10px 18px;
    font-size: 18px;
    line-height: 1.4;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .blog-catalog-filters__field option:hover,
  .blog-catalog-filters__field option:focus-visible {
    background: rgba(0, 0, 0, 0.12);
    outline: none;
  }

  .blog-catalog-filters__field option:checked {
    background: #000;
    color: var(--color-brand-yellow);
  }
}

.blog-catalog-filters__create {
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.blog-catalog-filters__create--grow {
  flex: 1 1 auto;
  min-width: 0;
}

.blog-catalog-filters__create--grow :deep(.blog-new-post) {
  flex: 1 1 auto;
  min-width: 0;
}

.blog-catalog-filters__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  margin-top: 8px;
  box-sizing: border-box;
}

.blog-catalog-filters__chip {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: auto;
  max-width: 100%;
  box-sizing: border-box;
  height: 36px;
  padding: 0 14px;
  /* как кнопки «Новое / Б/у» под карточками типов, рамка в цвет плашки */
  border: 1px solid var(--color-brand-yellow);
  border-radius: var(--radius-lg, 8px);
  background: var(--color-brand-yellow);
  color: #000;
  cursor: pointer;
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;  text-align: left;
}

.blog-catalog-filters__chip-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.blog-catalog-filters__chip-x {
  flex: 0 0 auto;
  font-size: 1.15rem;
  line-height: 1;
  opacity: 0.75;
}

.blog-catalog-filters__error {
  margin: 8px 0 0;
  color: var(--color-danger, #b91c1c);
  font-size: var(--font-size-sm);
}

@media (max-width: 768px) {
  .blog-catalog-filters--fixed {
    width: 100%;
    max-width: 100%;
  }
}

@media (max-width: 480px) {
  .blog-catalog-filters {
    max-width: 100%;
  }
}
</style>
