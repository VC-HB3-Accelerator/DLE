<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Стартовый экран ленты: карусели разделов и типов по разделам (как в Instagram).
  С prop section — страница раздела: только типы раздела, плиткой или списком (prop layout).
  Под карточкой типа — кнопки следующего фильтра; выбранный тип сохраняется на всех шагах:
  тип (Купить / Продать) → тип · Купить, props type + deal — одна карточка типа (Новые / Б/у) →
  тип · Купить · Б/у, + prop condition — одна карточка (В наличии / Под заказ) → лента типа.
  «Продать» — сразу режим нового объявления. Шага нет в справочнике раздела — сразу лента (emit empty).
  Карточки раздела без типа (prop deal / condition без type) — старые адреса шагов, кнопки ведут к шагам типа.
  Главная ленты: без заголовка — «Меню» (открывает правый сайдбар) + плитки разделов (типы — только на странице раздела).
  Карусели (горизонтальный скролл/свайп) — только в блоке под объявлением.
  prop article — блок под объявлением (DocsContent.vue): похожие объявления (фото, название, цена), другие типы
  раздела объявления, разделы; карточки — ссылки без кнопок шагов.
-->
<template>
  <div class="feed-carousels">
    <div v-if="loading && !rows.length && !article" class="feed-carousels__status">
      <div class="feed-carousels__spinner" />
      <p>{{ t('blog.loading') }}</p>
    </div>
    <div
      v-else-if="loadError && !article"
      class="feed-carousels__status feed-carousels__status--error"
    >
      <p>{{ loadError }}</p>
      <button type="button" class="feed-carousels__retry" @click="load">
        {{ t('blog.loadErrorRetry') }}
      </button>
    </div>

    <section
      v-for="row in rows"
      :key="row.id"
      class="feed-carousels__row"
      :class="{ 'feed-carousels__row--article': article }"
      :aria-label="row.title"
    >
      <h2 v-if="!row.hideTitle" class="feed-carousels__title">{{ row.title }}</h2>
      <div
        class="feed-carousels__viewport"
        :class="{ 'feed-carousels__viewport--types': row.id !== 'sections' }"
      >
        <ul :class="listClass(row)">
          <li v-for="item in row.items" :key="item.key" :class="itemClass(row, item)">
            <!-- Карточка с кнопками шагов — не ссылка: переход только кнопками -->
            <component
              :is="cardTag(item)"
              :href="cardTag(item) === 'a' ? item.href : undefined"
              :type="item.menu ? 'button' : undefined"
              class="feed-carousels__card"
              @click="onCardClick(item, $event)"
            >
              <span class="feed-carousels__media">
                <span
                  v-if="item.countTile"
                  class="feed-carousels__placeholder feed-carousels__placeholder--count"
                  :class="{ 'feed-carousels__placeholder--count-section': !item.menu }"
                  :aria-label="sectionTileAriaLabel(item)"
                >
                  <UiGlyph
                    v-if="item.menu"
                    name="sidebar-right"
                    :size="28"
                    class="feed-carousels__menu-icon"
                  />
                  <span class="feed-carousels__count-title">{{ item.label }}</span>
                  <template v-if="!item.hideCount">
                    <div
                      v-if="item.sectionStats"
                      class="feed-carousels__section-metrics"
                    >
                      <p
                        v-if="item.sectionStats.showListings"
                        class="feed-carousels__metric feed-carousels__metric--listings"
                        :class="{
                          'feed-carousels__metric--listings-wide': sectionListingWide(item),
                        }"
                      >
                        <span class="feed-carousels__metric-value">{{
                          formatCount(item.sectionStats.listingCount)
                        }}</span>
                        <span class="feed-carousels__metric-label">{{
                          countWord(item.sectionStats.listingCount, item.wordKey)
                        }}</span>
                      </p>
                      <p
                        v-if="item.sectionStats.showKinds"
                        class="feed-carousels__metric feed-carousels__metric--kinds"
                      >
                        <span class="feed-carousels__metric-value">{{
                          formatCount(item.sectionStats.kindCount)
                        }}</span>
                        <span class="feed-carousels__metric-label">{{
                          countWord(item.sectionStats.kindCount, 'blog.carousels.sectionWord')
                        }}</span>
                      </p>
                    </div>
                    <p
                      v-else
                      class="feed-carousels__metric feed-carousels__metric--listings"
                      :class="{
                        'feed-carousels__metric--listings-wide': sectionListingWideCount(item.count),
                      }"
                    >
                      <span class="feed-carousels__metric-value">{{ formatCount(item.count) }}</span>
                      <span class="feed-carousels__metric-label">{{
                        countWord(item.count, item.wordKey)
                      }}</span>
                    </p>
                  </template>
                </span>
                <picture v-else-if="item.cover && coverSrcset(item.cover)">
                  <source
                    type="image/webp"
                    :srcset="coverSrcset(item.cover)"
                    sizes="(max-width: 768px) 50vw, 280px"
                  />
                  <img
                    :src="coverDisplaySrc(item)"
                    :alt="item.label"
                    :loading="isLcpCover(item) ? 'eager' : 'lazy'"
                    :fetchpriority="isLcpCover(item) ? 'high' : undefined"
                    decoding="async"
                  />
                </picture>
                <img
                  v-else-if="item.cover"
                  :src="coverDisplaySrc(item)"
                  :alt="item.label"
                  :loading="isLcpCover(item) ? 'eager' : 'lazy'"
                  :fetchpriority="isLcpCover(item) ? 'high' : undefined"
                  decoding="async"
                />
                <span v-else class="feed-carousels__placeholder" aria-hidden="true">{{
                  item.initial
                }}</span>
              </span>
              <span v-if="!item.countTile" class="feed-carousels__text">
                <span class="feed-carousels__label">{{ item.label }}</span>
                <span v-if="item.listing" class="feed-carousels__price">{{ item.price }}</span>
                <span v-else class="feed-carousels__count">{{ countLabel(item.count) }}</span>
              </span>
            </component>
            <!-- Кнопки шагов — только в ленте; под объявлением карточки — чистые ссылки (п. 6.10) -->
            <div v-if="!article && activeCond(item)" class="feed-carousels__conds">
              <a
                v-for="a in item.availability"
                :key="a"
                :href="selectionHref(availabilityTarget(item, a))"
                class="feed-carousels__cond feed-carousels__cond--compact"
                :aria-label="`${item.label} — ${activeCond(item)} — ${a}`"
                @click.prevent="emit('select', availabilityTarget(item, a))"
              >
                {{ a }}
              </a>
            </div>
            <div v-else-if="!article && item.deals.length" class="feed-carousels__conds">
              <template v-if="activeDeal(item)">
                <a
                  v-for="c in item.conditions"
                  :key="c.value"
                  :href="selectionHref(conditionTarget(item, c.value))"
                  class="feed-carousels__cond"
                  :aria-label="`${item.label} — ${activeDeal(item)} — ${c.value}`"
                  @click.prevent="emit('select', conditionTarget(item, c.value))"
                >
                  {{ c.value }}
                </a>
              </template>
              <template v-else>
                <a
                  v-for="d in item.deals"
                  :key="d.value"
                  :href="d.href"
                  class="feed-carousels__cond"
                  :aria-label="`${item.label} — ${d.value}`"
                  @click.prevent="emit('select', d.selection)"
                >
                  {{ d.value }}
                </a>
              </template>
            </div>
            <div v-else-if="!article && item.conditions.length" class="feed-carousels__conds">
              <a
                v-for="c in item.conditions"
                :key="c.value"
                :href="c.href"
                class="feed-carousels__cond"
                :aria-label="`${item.label} — ${c.value}`"
                @click.prevent="emit('select', c.selection)"
              >
                {{ c.value }}
              </a>
            </div>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>

<script>
  /** Последний ответ на вкладку (общий для экземпляров): при возврате на главную ряды рисуются сразу — «Назад» восстанавливает прокрутку. */
  const cache = { carousels: null, sectionValues: {} };
  /** Прогрев blog:full с главной; ?section= — отдельный холодный ключ на сервере (десятки секунд). */
</script>

<script setup>
  import { computed, onMounted, ref, watch } from 'vue';
  import { useRouter } from 'vue-router';
  import { useI18n } from 'vue-i18n';
  import UiGlyph from '@/components/UiGlyph.vue';
  import {
    catalogSelectionToQuery,
    fetchCatalogFilters,
    fetchFeedCarousels,
  } from '@/services/catalogFiltersService';
  import { isInfoSection } from '@/constants/infoSections';
  import { listingPath } from '@/constants/listingsPath';
  import { listingImageSrcset, listingVariantUrl } from '@/utils/cmsMediaUrl';
  import eventBus from '@/utils/eventBus';

  const TYPE_KEY = 'Тип';
  const CONDITION_KEY = 'Состояние';
  const AVAILABILITY_KEY = 'Наличие';
  const LOCATION_KEY = 'Местоположение';
  const DEAL_KEY = 'Сделка';
  const DEAL_BUY = 'Купить';
  /** Разделы с каскадом «Купить», даже если «Сделка» не в справочнике only_used */
  const DEAL_TYPE_SECTIONS = new Set(['auto', 'equipment', 'special']);

  function normalizeSectionValuesCache(raw = {}) {
    const out = { ...raw };
    for (const slug of DEAL_TYPE_SECTIONS) {
      const entry = out[slug];
      if (entry && !entry.deals?.length) {
        out[slug] = { ...entry, deals: [DEAL_BUY] };
      }
    }
    return out;
  }

  const props = defineProps({
    /** Страница раздела: только ряд типов этого раздела (типы без объявлений скрыты). */
    section: { type: String, default: '' },
    /** row — горизонтальная карусель; grid / list — плитка или список, как лента объявлений. */
    layout: { type: String, default: 'row' },
    /** Страница раздела с выбранной «Сделкой» (Купить): у всех карточек сразу выбор «Состояния». */
    deal: { type: String, default: '' },
    /** Над лентой «Тип · Состояние»: одна карточка этого типа с выбором «Наличия». */
    type: { type: String, default: '' },
    condition: { type: String, default: '' },
    /** Блок под объявлением: ряды похожих, других типов раздела и разделов */
    article: { type: Boolean, default: false },
    /** Похожие объявления: [{ slug, title, photo, price }] */
    listings: { type: Array, default: () => [] },
    /** Раздел и тип объявления: ряд типов этого раздела без своего типа */
    articleSection: { type: String, default: '' },
    articleType: { type: String, default: '' },
  });

  const emit = defineEmits(['select', 'empty', 'step-empty']);

  const { t, locale } = useI18n();
  const router = useRouter();

  const data = ref(cache.carousels);
  /** Справочник по разделам для кнопок под карточками типов: { [section]: { deals, conditions } } */
  const sectionValues = ref(normalizeSectionValuesCache(cache.sectionValues));
  if (cache.sectionValues !== sectionValues.value) {
    cache.sectionValues = { ...cache.sectionValues, ...sectionValues.value };
  }
  const loading = ref(false);
  /** Страница раздела: не эмитить empty, пока не завершён load() полных типов (кэш с главной sections_only). */
  const sectionTypesSettled = ref(!props.section);
  const loadError = ref('');
  /** Отмена устаревшего load(): главная sections_only не должна перезаписать типы раздела. */
  let carouselLoadSeq = 0;
  const feedLanding = computed(() => !props.article && !props.section);

  function coverSrcset(url) {
    return listingImageSrcset(url);
  }

  function labelOf(obj) {
    if (!obj) return '';
    if (locale.value === 'en') return obj.label_en || obj.label_ru || '';
    return obj.label_ru || obj.label_en || '';
  }

  function selectionHref(selection) {
    return router.resolve({ name: 'blog', query: catalogSelectionToQuery(selection, {}) }).href;
  }

  function withValue(selection, key, value) {
    const sel = { ...selection, [key]: value };
    return { value, selection: sel, href: selectionHref(sel) };
  }

  function makeItem(
    key,
    label,
    count,
    cover,
    selection,
    { deals = [], conditions = [], availability = [] } = {}
  ) {
    const text = String(label || '').trim();
    return {
      key,
      label: text,
      count: Number(count) || 0,
      cover: cover || null,
      selection,
      initial: text.charAt(0).toUpperCase(),
      href: selectionHref(selection),
      deals: deals.map((value) => withValue(selection, DEAL_KEY, value)),
      conditions: conditions.map((value) => withValue(selection, CONDITION_KEY, value)),
      availability,
    };
  }

  function typeRow(row, items, values = {}) {
    const section = row.section;
    const steps = { ...sectionFilterSteps(section), ...values };
    const deals = steps.deals?.length ? steps.deals : dealsForSection(section, {});
    const stepValues = { ...steps, deals };
    return {
      id: `types-${section}`,
      title: labelOf(row) || section,
      items: items.map((it) =>
        makeItem(
          `t-${section}-${it.value}`,
          it.value,
          it.count,
          it.cover,
          { section, [TYPE_KEY]: it.value },
          stepValues
        )
      ),
    };
  }

  function dealSelection(item, deal, condition) {
    return { ...item.selection, [DEAL_KEY]: deal, [CONDITION_KEY]: condition };
  }

  function activeDeal(item) {
    return item.conditions.length ? props.deal : '';
  }

  function activeCond(item) {
    return item.availability.length && activeDeal(item) ? props.condition : '';
  }

  function hasSteps(item) {
    return Boolean(item.deals.length || item.conditions.length);
  }

  function cardTag(item) {
    if (item.menu) return 'button';
    return hasSteps(item) ? 'div' : 'a';
  }

  /** row.grid — главная ленты: все карточки ряда сеткой, без прокрутки вбок */
  function listClass(row) {
    if (row.grid)
      return [
        'feed-carousels__grid',
        `feed-carousels__grid--${row.id === 'sections' ? 'sections' : 'types'}`,
      ];
    return props.layout === 'row'
      ? 'feed-carousels__track'
      : ['feed-carousels__tiles', `feed-carousels__tiles--${props.layout}`];
  }

  function itemClass(row, item) {
    if (props.layout !== 'row') return 'feed-carousels__tile';
    if (row.grid) return item.countTile ? 'feed-carousels__cell' : 'feed-carousels__tile';
    return ['feed-carousels__item', { 'feed-carousels__tile': !item.countTile }];
  }

  function onCardClick(item, event) {
    if (item.menu) {
      eventBus.emit('open-auth-sidebar');
      return;
    }
    if (hasSteps(item)) return;
    event.preventDefault();
    if (props.article) router.push(item.href);
    else emit('select', item.selection);
  }

  function listingItem(l) {
    const label = String(l.title || '').trim();
    return {
      key: `l-${l.slug}`,
      label,
      cover: l.photo || null,
      price: l.price || '',
      href: listingPath(l.slug),
      initial: label.charAt(0).toUpperCase(),
      listing: true,
      deals: [],
      conditions: [],
      availability: [],
    };
  }

  /*
   * Каждая кнопка — страница следующего шага этого же типа: «Купить» → тип · Купить (Новые / Б/у) →
   * тип · Купить · Б/у (В наличии / Под заказ) → лента типа. «Продать» — режим нового объявления.
   * Есть ли у шага кнопки, решает страница шага: нет — показывает ленту.
   */
  function conditionTarget(item, value) {
    return dealSelection(item, activeDeal(item), value);
  }

  /** «Наличие» → «Местоположение»: если в разделе одно значение (например, Россия), подставляем сразу. */
  function availabilityTarget(item, value) {
    const target = {
      ...dealSelection(item, activeDeal(item), activeCond(item)),
      [AVAILABILITY_KEY]: value,
    };
    const locations = sectionValues.value[item.selection.section]?.locations || [];
    if (locations.length === 1) target[LOCATION_KEY] = locations[0];
    return target;
  }

  /** Первая плитка главной ленты: открывает правый сайдбар, как кнопка в шапке */
  function menuItem() {
    const label = t('blog.carousels.menu');
    return {
      key: 'menu',
      label,
      count: 0,
      cover: null,
      selection: null,
      initial: label.charAt(0).toUpperCase(),
      href: null,
      deals: [],
      conditions: [],
      availability: [],
      countTile: true,
      hideCount: true,
      menu: true,
    };
  }

  /** Число «разделов» на плитке: в данных — типы каталога, в UI — «раздел». */
  function sectionKindCount(slug, d) {
    if (!d) return 0;
    const fromApi = d.typeKindCounts?.[slug];
    if (fromApi != null) return Number(fromApi) || 0;
    const row = (d.types || []).find((r) => r.section === slug);
    return row?.items?.length || 0;
  }

  function buildSectionTileStats(listingCount, kindCount) {
    const listings = Number(listingCount) || 0;
    const kinds = Number(kindCount) || 0;
    if (listings === 0) {
      return {
        showKinds: true,
        showListings: true,
        kindCount: kinds,
        listingCount: 0,
      };
    }
    if (kinds === 0) {
      return {
        showKinds: false,
        showListings: true,
        kindCount: 0,
        listingCount: listings,
      };
    }
    return {
      showKinds: true,
      showListings: true,
      kindCount: kinds,
      listingCount: listings,
    };
  }

  function sectionTileAriaLabel(item) {
    if (item.hideCount) return item.label;
    if (item.sectionStats) {
      const parts = [item.label];
      if (item.sectionStats.showListings) {
        parts.push(
          `${formatCount(item.sectionStats.listingCount)} ${countWord(item.sectionStats.listingCount, item.wordKey)}`,
        );
      }
      if (item.sectionStats.showKinds) {
        parts.push(
          `${formatCount(item.sectionStats.kindCount)} ${countWord(item.sectionStats.kindCount, 'blog.carousels.sectionWord')}`,
        );
      }
      return parts.join(' — ');
    }
    return `${item.label} — ${formatCount(item.count)} ${countWord(item.count, item.wordKey)}`;
  }

  function sectionsRow(d, { menu = false } = {}) {
    return {
      id: 'sections',
      title: t('blog.carousels.sections'),
      hideTitle: menu,
      grid: menu,
      items: [
        ...(menu ? [menuItem()] : []),
        ...d.sections.map((s) => {
          const info = isInfoSection(s.slug);
          const count = s.count;
          const kindCount = sectionKindCount(s.slug, d);
          /* О компании — без счётчика. */
          const hideCount = info;
          let sectionStats = null;
          if (!hideCount && menu) {
            sectionStats = buildSectionTileStats(count, kindCount);
          }
          return {
            ...makeItem(`s-${s.slug}`, labelOf(s) || s.slug, count, null, { section: s.slug }),
            countTile: true,
            hideCount,
            sectionStats,
          };
        }),
      ],
    };
  }

  function articleRows(d) {
    const out = [];
    if (props.listings.length) {
      out.push({
        id: 'similar',
        title: t('content.docsContent.similarListings'),
        items: props.listings.map(listingItem),
      });
    }
    const row = (d?.types || []).find((r) => r.section === props.articleSection);
    const types = (row?.items || []).filter((it) => it.value !== props.articleType);
    if (types.length) {
      // Без deals/conditions: иначе hasSteps → div без перехода, а @select у DocsContent нет.
      out.push({
        id: `types-${row.section}`,
        title: t('blog.carousels.otherTypes', { section: labelOf(row) || row.section }),
        items: types.map((it) =>
          makeItem(
            `t-${row.section}-${it.value}`,
            it.value,
            it.count,
            it.cover,
            { section: row.section, [TYPE_KEY]: it.value },
            { deals: [], conditions: [], availability: [] }
          )
        ),
      });
    }
    if (d?.sections?.length) out.push(sectionsRow(d));
    return out;
  }

  const rows = computed(() => {
    const d = data.value;
    if (props.article) return articleRows(d);
    if (!d) return [];
    if (props.section) {
      void sectionValues.value[props.section];
      if (props.type && sectionValuesCacheOk(props.section, sectionValues.value[props.section])) {
        const values = sectionFilterSteps(props.section);
        const need = props.condition ? values.availability : values.conditions;
        if (!need?.length) return [];
      }
      const row = (d.types || []).find((r) => r.section === props.section);
      /* Пустые типы тоже: у них кнопка «Продать» */
      const items = (row?.items || []).filter((it) => !props.type || it.value === props.type);
      if (!items.length) return [];
      const built = typeRow(row, items, sectionFilterSteps(props.section));
      if (props.layout !== 'list') return [{ ...built, grid: true }];
      return [built];
    }
    const out = [];
    if (d.sections?.length) out.push(sectionsRow(d, { menu: true }));
    if (feedLanding.value) return out;
    for (const row of d.types || []) {
      if (!row.items?.length) continue;
      out.push({ ...typeRow(row, row.items, sectionFilterSteps(row.section)), grid: true });
    }
    return out;
  });

  /** Первая плитка с фото на экране — LCP; не lazy и не полный JPEG в src. */
  const lcpCoverKey = computed(() => {
    for (const row of rows.value || []) {
      for (const item of row.items || []) {
        if (!item.countTile && item.cover) return item.key;
      }
    }
    return '';
  });

  function isLcpCover(item) {
    return Boolean(item?.key && item.key === lcpCoverKey.value);
  }

  function coverDisplaySrc(item) {
    if (!item?.cover) return '';
    return isLcpCover(item) ? listingVariantUrl(item.cover, 480) : item.cover;
  }

  /*
   * Раздел без типов или шаг типа без кнопок в справочнике раздела —
   * родитель показывает обычную ленту.
   */
  watch(
    () => [data.value, props.section, props.type, props.deal, props.condition, sectionValues.value, loading.value, sectionTypesSettled.value],
    () => {
      if (
        !props.section ||
        loading.value ||
        !sectionTypesSettled.value ||
        !data.value ||
        rows.value.length ||
        !carouselTypesReady(data.value, props.section)
      )
        return;
      if (!props.type) {
        if (!sectionValuesCacheOk(props.section, sectionValues.value[props.section])) return;
        emit('empty', props.section);
        return;
      }
      if (sectionValuesCacheOk(props.section, sectionValues.value[props.section])) {
        emit('step-empty', props.section);
      }
    }
  );

  const pluralRules = computed(() => new Intl.PluralRules(locale.value === 'en' ? 'en' : 'ru'));

  function listingDigitLength(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return 0;
    return String(Math.trunc(v)).length;
  }

  /** Длинное число объявлений — уменьшаем кегль, подпись всегда под цифрой. */
  function sectionListingWide(item) {
    return listingDigitLength(item?.sectionStats?.listingCount) > 2;
  }

  function sectionListingWideCount(n) {
    return listingDigitLength(n) > 2;
  }

  function formatCount(n) {
    return (Number(n) || 0).toLocaleString(locale.value === 'en' ? 'en-US' : 'ru-RU');
  }

  function countWord(n, key = '') {
    return t(`${key || 'blog.carousels.word'}.${pluralRules.value.select(Number(n) || 0)}`);
  }

  function countLabel(n) {
    const num = Number(n) || 0;
    const form = pluralRules.value.select(num);
    return t(`blog.carousels.count.${form}`, { n: formatCount(num) });
  }

  function carouselTypesReady(d, sectionSlug) {
    if (!d || !sectionSlug) return Boolean(d?.types?.length);
    const row = (d.types || []).find((r) => r.section === sectionSlug);
    return Boolean(row?.items?.length);
  }

  async function load() {
    const seq = ++carouselLoadSeq;
    const landing = feedLanding.value;
    const sectionSlug = props.section || '';
    loading.value = true;
    loadError.value = '';
    try {
      if (landing) {
        // Только плитки разделов. Полный /feed-carousels без section — тяжёлый SQL, вешает PG и LCP.
        const payload = await fetchFeedCarousels({ sections_only: 1 });
        if (seq !== carouselLoadSeq) return;
        data.value = payload;
      } else if (sectionSlug) {
        const ready =
          carouselTypesReady(data.value, sectionSlug) || carouselTypesReady(cache.carousels, sectionSlug);
        if (!ready) data.value = null;
        // Не ждать prefetch полного /feed-carousels: без section он тяжёлый и вешает «Загрузка…».
        if (seq !== carouselLoadSeq) return;
        if (carouselTypesReady(cache.carousels, sectionSlug)) {
          data.value = cache.carousels;
        } else if (!carouselTypesReady(data.value, sectionSlug)) {
          const payload = await fetchFeedCarousels({ section: sectionSlug });
          if (seq !== carouselLoadSeq) return;
          data.value = payload;
        }
        loadSectionValues(sectionSlug);
      } else {
        const payload = await fetchFeedCarousels();
        if (seq !== carouselLoadSeq) return;
        data.value = payload;
      }
      if (seq !== carouselLoadSeq) return;
      cache.carousels = data.value;
    } catch (e) {
      console.error('[BlogFeedCarousels]', e);
      if (seq !== carouselLoadSeq) return;
      if (!data.value)
        loadError.value = e.response?.data?.error || e.message || t('blog.loadErrorDefault');
    } finally {
      if (seq !== carouselLoadSeq) return;
      loading.value = false;
      if (sectionSlug && props.section === sectionSlug) {
        sectionTypesSettled.value = carouselTypesReady(data.value, sectionSlug);
      }
    }
  }

  function dictList(list) {
    return Array.isArray(list)
      ? list.map((v) => String(typeof v === 'object' ? (v?.value ?? '') : v).trim()).filter(Boolean)
      : [];
  }

  function dealsForSection(section, values) {
    const fromDict = dictList(values?.[DEAL_KEY]);
    if (fromDict.length) return fromDict;
    if (DEAL_TYPE_SECTIONS.has(section)) return [DEAL_BUY];
    return [];
  }

  function sectionValuesCacheOk(section, entry) {
    if (!entry) return false;
    if (!entry.loaded) return false;
    if (DEAL_TYPE_SECTIONS.has(section) && !entry.deals?.length) return false;
    return true;
  }

  /** Справочник раздела для кнопок под типом; до ответа API — Купить/Продать для auto/equipment/special. */
  function sectionFilterSteps(section) {
    const hit = sectionValues.value[section];
    const base = hit || { types: [], deals: [], conditions: [], availability: [], locations: [] };
    const deals = base.deals?.length ? base.deals : dealsForSection(section, {});
    return { ...base, deals };
  }

  async function loadSectionValues(section) {
    if (!section) return;
    if (sectionValuesCacheOk(section, sectionValues.value[section])) return;
    try {
      /* Те же параметры, что у BlogCatalogFilters — ответ из кэша справочника */
      const res = await fetchCatalogFilters({ scope: 'blog', only_used: 1, section });
      const values = res?.section?.filter_values || {};
      const entry = {
        loaded: true,
        types: dictList(values[TYPE_KEY]),
        deals: dealsForSection(section, values),
        conditions: dictList(values[CONDITION_KEY]),
        availability: dictList(values[AVAILABILITY_KEY]),
        locations: dictList(values[LOCATION_KEY]),
      };
      sectionValues.value = { ...sectionValues.value, [section]: entry };
      cache.sectionValues = { ...cache.sectionValues, [section]: entry };
    } catch (e) {
      console.error('[BlogFeedCarousels] section values:', e);
      if (props.section === section) {
        sectionValues.value = {
          ...sectionValues.value,
          [section]: {
            loaded: true,
            types: [],
            deals: dealsForSection(section, {}),
            conditions: [],
            availability: [],
            locations: [],
          },
        };
      }
    }
  }

  watch(
    () => [props.section, data.value],
    () => {
      if (props.article) return;
      if (props.section) {
        loadSectionValues(props.section);
        return;
      }
      if (feedLanding.value) return;
      for (const row of data.value?.types || []) {
        if (row.items?.length) loadSectionValues(row.section);
      }
    },
    { immediate: true }
  );

  /** С главной (sections_only) в раздел — типов в кэше нет, без повторного load() уходит в ленту (empty). */
  watch(
    () => props.section,
    (section) => {
      if (props.article) return;
      sectionTypesSettled.value = !section;
      if (!section) {
        if (feedLanding.value && !data.value?.sections?.length) load();
        return;
      }
      loadSectionValues(section);
      if (carouselTypesReady(data.value, section) || carouselTypesReady(cache.carousels, section)) {
        if (carouselTypesReady(cache.carousels, section)) data.value = cache.carousels;
        sectionTypesSettled.value = true;
        return;
      }
      load();
    }
  );

  onMounted(() => {
    load();
  });
</script>

<style scoped>
  .feed-carousels {
    --feed-carousel-card: 160px;
    display: flex;
    flex-direction: column;
    gap: 48px;
    width: 100%;
    min-width: 0;
    padding-top: 20px;
    box-sizing: border-box;
  }

  .feed-carousels__status {
    text-align: center;
    padding: 48px var(--spacing-lg, 16px);
    color: var(--color-grey, #6b7280);
  }

  .feed-carousels__status--error {
    color: var(--color-danger, #b91c1c);
  }

  .feed-carousels__spinner {
    width: 40px;
    height: 40px;
    margin: 0 auto var(--spacing-md, 12px);
    border: 3px solid var(--color-light, #f3f4f6);
    border-top-color: var(--color-primary);
    border-radius: 50%;
    animation: feed-carousels-spin 1s linear infinite;
  }

  @keyframes feed-carousels-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .feed-carousels__retry {
    padding: 10px 20px;
    border: 1px solid var(--color-primary);
    border-radius: var(--radius-md, 8px);
    background: var(--color-primary);
    color: #fff;
    cursor: pointer;
  }

  .feed-carousels__row {
    min-width: 0;
  }

  .feed-carousels__title {
    margin: 0 0 12px;
    font-size: 20px;
    font-weight: 700;
    line-height: 1.25;
    color: var(--color-dark);
  }

  .feed-carousels__viewport {
    position: relative;
    min-width: 0;
  }

  .feed-carousels__track {
    display: flex;
    gap: 12px;
    margin: 0;
    padding: 0 0 4px;
    list-style: none;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }

  .feed-carousels__track::-webkit-scrollbar {
    display: none;
  }

  .feed-carousels__item {
    flex: 0 0 var(--feed-carousel-card);
    width: var(--feed-carousel-card);
    scroll-snap-align: start;
  }

  .feed-carousels__card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: inherit;
    text-decoration: none;
  }

  .feed-carousels__media {
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 1 / 1;
    overflow: hidden;
    border-radius: var(--radius-lg, 8px);
    background: var(--color-light);
  }

  .feed-carousels__media picture {
    display: block;
    width: 100%;
    height: 100%;
  }

  .feed-carousels__media img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 0.2s ease;
  }

  a.feed-carousels__card:hover .feed-carousels__media img {
    transform: scale(1.04);
  }

  .feed-carousels__placeholder {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: var(--color-dark);
    font-size: 56px;
    font-weight: 700;
  }

  /* Плитка раздела — как пункт сайдбара (.btn-ghost): серая заливка и рамка */
  .feed-carousels__placeholder--count {
    flex-direction: column;
    gap: 2px;
    padding: 0 8px;
    box-sizing: border-box;
    border: 1px solid var(--color-border);
    border-radius: inherit;
    font-size: 30px;
    white-space: nowrap;
    transition:
      background-color var(--transition-fast),
      border-color var(--transition-fast);
  }

  a.feed-carousels__card:hover .feed-carousels__placeholder--count,
  a.feed-carousels__card:focus-visible .feed-carousels__placeholder--count,
  button.feed-carousels__card:hover .feed-carousels__placeholder--count,
  button.feed-carousels__card:focus-visible .feed-carousels__placeholder--count {
    background: var(--color-grey-light);
    border-color: var(--color-grey);
  }

  /* Плитки разделов: заголовок и метрики по центру, без гигантского кегля */
  .feed-carousels__placeholder--count-section {
    justify-content: center;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    font-size: 14px;
    text-align: center;
    white-space: normal;
  }

  .feed-carousels__placeholder--count-section .feed-carousels__count-title {
    width: 100%;
    margin-bottom: 0;
    text-align: center;
  }

  .feed-carousels__section-metrics {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 100%;
    max-width: 100%;
  }

  .feed-carousels__metric {
    margin: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    max-width: 100%;
    line-height: 1.2;
    text-align: center;
  }

  .feed-carousels__metric--kinds {
    flex-flow: row wrap;
    justify-content: center;
    gap: 0.3em;
    font-size: 13px;
  }

  .feed-carousels__metric--kinds .feed-carousels__metric-value {
    font-weight: 700;
    color: var(--color-dark);
  }

  .feed-carousels__metric--kinds .feed-carousels__metric-label {
    font-weight: 500;
    color: var(--color-grey, #6b7280);
  }

  .feed-carousels__metric--listings {
    gap: 2px;
  }

  .feed-carousels__metric--listings .feed-carousels__metric-value {
    font-size: clamp(1.05rem, 2.6vw, 1.3rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--color-dark);
    word-break: break-word;
  }

  .feed-carousels__metric--listings-wide .feed-carousels__metric-value {
    font-size: clamp(0.9rem, 2.1vw, 1.05rem);
    letter-spacing: -0.03em;
  }

  .feed-carousels__metric--listings .feed-carousels__metric-label {
    font-size: 12px;
    font-weight: 500;
    color: var(--color-grey, #6b7280);
  }

  .feed-carousels__card:focus-visible {
    outline: none;
  }

  .feed-carousels__count-title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    max-width: 100%;
    margin-bottom: 4px;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
    text-align: center;
    white-space: normal;
  }

  .feed-carousels__count-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: center;
    gap: 0.2em;
    max-width: 100%;
  }

  .feed-carousels__count-line + .feed-carousels__count-line {
    margin-top: 2px;
  }

  .feed-carousels__count-word {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.2;
  }

  .feed-carousels__label {
    display: -webkit-box;
    overflow: hidden;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--color-dark);
  }

  .feed-carousels__count {
    font-size: 12px;
    color: var(--color-grey, #6b7280);
  }

  .feed-carousels__price {
    font-size: 16px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--color-dark);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Страница раздела: типы плиткой / списком, как лента объявлений */
  .feed-carousels__tiles {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .feed-carousels__tile {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 10px;
    box-sizing: border-box;
    border: 1px solid var(--color-border, #e5e7eb);
    border-radius: var(--radius-lg, 8px);
    background: var(--color-white, #fff);
  }

  .feed-carousels__text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  /* 16:9: на ширине колонки подпись и кнопки шага остаются на экране */
  .feed-carousels__tile .feed-carousels__media {
    aspect-ratio: 16 / 9;
  }

  .feed-carousels__row--article .feed-carousels__tile .feed-carousels__media {
    aspect-ratio: 9 / 16;
  }

  .feed-carousels__tile .feed-carousels__label {
    font-size: 16px;
  }

  .feed-carousels__tile .feed-carousels__count {
    font-size: 13px;
  }

  /* Карусели типов на главной — карточки как в плитке раздела: 4 в ряд */
  .feed-carousels__viewport--types .feed-carousels__track {
    gap: 20px;
  }

  .feed-carousels__track .feed-carousels__tile {
    flex: 0 0 calc((100% - 60px) / 4);
    width: calc((100% - 60px) / 4);
  }

  @media (max-width: 1100px) {
    .feed-carousels__track .feed-carousels__tile {
      flex-basis: calc((100% - 40px) / 3);
      width: calc((100% - 40px) / 3);
    }
  }

  /* Главная ленты: «Меню» + разделы — 4 в ряд, типы раздела — все карточки сеткой */
  .feed-carousels__grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .feed-carousels__grid--sections .feed-carousels__media {
    aspect-ratio: 4 / 3;
  }

  .feed-carousels__grid--types {
    gap: 20px;
  }

  @media (max-width: 1100px) {
    .feed-carousels__grid--types {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  button.feed-carousels__card {
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    text-align: inherit;
    cursor: pointer;
  }

  .feed-carousels__menu-icon {
    margin-bottom: 6px;
  }

  .feed-carousels__tiles--grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 24px 20px;
  }

  @container (max-width: 1100px) {
    .feed-carousels__tiles--grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @container (max-width: 820px) {
    .feed-carousels__tiles--grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  /* Список — лента в одну колонку: фото на всю ширину, под ним подпись и кнопки */
  .feed-carousels__tiles--list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .feed-carousels__conds {
    display: flex;
    gap: 8px;
  }

  .feed-carousels__cond {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    height: 36px;
    padding: 0 12px;
    box-sizing: border-box;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg, 8px);
    background: var(--color-light);
    color: var(--color-dark);
    font-size: 14px;
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition:
      background-color var(--transition-fast),
      border-color var(--transition-fast);
  }

  .feed-carousels__cond:hover,
  .feed-carousels__cond:focus-visible,
  .feed-carousels__cond:active {
    border-color: var(--color-grey);
    background: var(--color-grey-light);
    color: var(--color-dark);
    outline: none;
  }

  /* Кнопки — по низу карточки: в ряду плитки карточки одной высоты */
  .feed-carousels__conds {
    margin-top: auto;
    padding-top: 10px;
  }

  /* «В наличии / Под заказ» длиннее «Новые / Б/у» — меньше поля, чтобы текст влез в узкую карточку */
  .feed-carousels__cond--compact {
    padding: 0 6px;
  }

  @media (max-width: 768px) {
    .feed-carousels {
      --feed-carousel-card: 128px;
      gap: 36px;
      padding-top: 12px;
    }

    .feed-carousels__title {
      font-size: 18px;
    }

    /* Одна карточка и край следующей — видно, что ряд листается */
    .feed-carousels__viewport--types .feed-carousels__track {
      gap: 12px;
    }

    .feed-carousels__track .feed-carousels__tile {
      flex-basis: 80%;
      width: 80%;
    }

    .feed-carousels__placeholder--count {
      font-size: 22px;
    }

    /* Сетка главной на телефоне — одна карточка в ряд, без карусели */
    .feed-carousels__grid,
    .feed-carousels__grid--types {
      grid-template-columns: minmax(0, 1fr);
    }

    /* Плитка раздела во всю ширину — полоса не ниже 3:1, выше — если текст не влезает */
    .feed-carousels__grid--sections .feed-carousels__media {
      aspect-ratio: 3 / 1;
    }

    .feed-carousels__grid--sections .feed-carousels__media:has(> .feed-carousels__placeholder--count) {
      display: flex;
      aspect-ratio: auto;
      min-height: calc((100vw - 16px) / 3);
    }

    .feed-carousels__grid--sections
      .feed-carousels__media:has(> .feed-carousels__placeholder--count)
      > .feed-carousels__placeholder--count {
      flex: 1 1 auto;
      height: auto;
    }

    .feed-carousels__count-title {
      font-size: 13px;
    }

    .feed-carousels__count-word {
      font-size: 13px;
    }
  }
</style>
