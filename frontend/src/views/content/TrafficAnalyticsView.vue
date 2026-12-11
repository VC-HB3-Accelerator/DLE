<!-- Обезличенная аналитика посещений публичных страниц. -->
<template>
  <BaseLayout
    :is-authenticated="isAuthenticated"
    :identities="identities"
    :token-balances="tokenBalances"
    :is-loading-tokens="isLoadingTokens"
    @auth-action-completed="$emit('auth-action-completed')"
  >
    <AdminPageShell :show-close="true" :fallback="{ name: 'content-list' }">
      <main class="traffic">
        <header class="traffic__header">
          <div>
            <h1 class="traffic__title">Посещения сайта</h1>
            <p class="traffic__lead">
              Обезличенная статистика публичных страниц. Боты и служебные разделы не учитываются.
            </p>
          </div>
          <button class="traffic__refresh" type="button" :disabled="loading" @click="load">
            Обновить
          </button>
        </header>

        <div class="traffic__periods" aria-label="Период отчёта">
          <button
            v-for="option in periods"
            :key="option.days"
            type="button"
            class="traffic__period"
            :class="{ 'traffic__period--active': days === option.days }"
            @click="setPeriod(option.days)"
          >
            {{ option.label }}
          </button>
        </div>

        <p v-if="loading" class="traffic__status">Загрузка…</p>
        <p v-else-if="error" class="traffic__error">{{ error }}</p>

        <template v-else>
          <section class="traffic__cards" aria-label="Основные показатели">
            <article class="traffic__card">
              <span>Посетители</span>
              <strong>{{ number(totals.visitors) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Новые</span>
              <strong>{{ number(totals.new_visitors) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Вернувшиеся</span>
              <strong>{{ number(totals.returning_visitors) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Просмотры страниц</span>
              <strong>{{ number(totals.page_views) }}</strong>
            </article>
          </section>

          <section
            class="traffic__cards traffic__cards--engagement"
            aria-label="Реакции и подписки"
          >
            <article class="traffic__card">
              <span>Лайки</span>
              <strong>{{ number(totals.reactions) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Комментарии</span>
              <strong>{{ number(totals.comments) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Новые подписки</span>
              <strong>{{ number(totals.new_subscriptions) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Активные подписки</span>
              <strong>{{ number(totals.active_subscriptions) }}</strong>
            </article>
            <article class="traffic__card">
              <span>Уведомления подписчикам</span>
              <strong>{{ number(totals.notifications_sent) }}</strong>
            </article>
          </section>

          <section class="traffic__panel">
            <h2>Динамика по дням</h2>
            <div v-if="series.length" class="traffic__chart">
              <div
                v-for="point in series"
                :key="point.day"
                class="traffic__bar-column"
                :title="`${formatDate(point.day)}: ${point.page_views} просмотров, ${point.visitors} посетителей, ${point.reactions || 0} лайков, ${point.comments || 0} комментариев`"
              >
                <span class="traffic__bar-value">{{ point.page_views || '' }}</span>
                <span
                  class="traffic__bar"
                  :style="{ height: `${barHeight(point.page_views)}%` }"
                ></span>
                <span class="traffic__bar-label">{{ shortDate(point.day) }}</span>
              </div>
            </div>
            <p v-else class="traffic__empty">Данных за выбранный период пока нет.</p>
          </section>

          <div class="traffic__columns">
            <section class="traffic__panel traffic__panel--wide">
              <h2>Популярные страницы</h2>
              <div v-if="pages.length" class="traffic__table-wrap">
                <table class="traffic__table">
                  <thead>
                    <tr>
                      <th>Страница</th>
                      <th>Посетители</th>
                      <th>Просмотры</th>
                      <th>Лайки</th>
                      <th>Комментарии</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="page in pages" :key="page.path">
                      <td>
                        <a :href="page.path" target="_blank" rel="noopener">{{ page.path }}</a>
                      </td>
                      <td>{{ number(page.visitors) }}</td>
                      <td>{{ number(page.page_views) }}</td>
                      <td>{{ number(page.reactions) }}</td>
                      <td>{{ number(page.comments) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="traffic__empty">Просмотров пока нет.</p>
            </section>

            <div class="traffic__side">
              <section class="traffic__panel">
                <h2>Источники</h2>
                <ul v-if="sources.length" class="traffic__list">
                  <li v-for="source in sources" :key="source.source">
                    <span>{{ source.source }}</span>
                    <strong>{{ number(source.visitors) }}</strong>
                  </li>
                </ul>
                <p v-else class="traffic__empty">Нет данных.</p>
              </section>

              <section class="traffic__panel">
                <h2>Устройства</h2>
                <ul v-if="devices.length" class="traffic__list">
                  <li v-for="device in devices" :key="device.device">
                    <span>{{ deviceLabel(device.device) }}</span>
                    <strong>{{ number(device.visitors) }}</strong>
                  </li>
                </ul>
                <p v-else class="traffic__empty">Нет данных.</p>
              </section>
            </div>
          </div>

          <p class="traffic__note">
            Сбор начат после запуска этой страницы аналитики. Новый посетитель — браузер, впервые
            зафиксированный системой. История хранится 90 дней.
          </p>
          <p class="traffic__note">
            Лайки включают все типы реакций; снятая реакция в отчёте не учитывается, а смена типа
            переносит её на дату смены. Скрытые комментарии не считаются. Отписки не учитываются:
            при отписке подписка удаляется вместе с историей её уведомлений. Уведомление засчитано,
            если подписчик получил его хотя бы по одному каналу.
          </p>
        </template>
      </main>
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
  import { computed, onMounted, ref } from 'vue';
  import BaseLayout from '../../components/BaseLayout.vue';
  import AdminPageShell from '../../components/admin/AdminPageShell.vue';
  import { getTrafficSummary } from '../../services/trafficAnalyticsService';

  defineProps({
    isAuthenticated: { type: Boolean, default: false },
    identities: { type: Array, default: () => [] },
    tokenBalances: { type: Object, default: () => ({}) },
    isLoadingTokens: { type: Boolean, default: false },
  });
  defineEmits(['auth-action-completed']);

  const periods = [
    { days: 1, label: 'Сегодня' },
    { days: 7, label: '7 дней' },
    { days: 30, label: '30 дней' },
  ];
  const days = ref(7);
  const loading = ref(true);
  const error = ref('');
  const totals = ref({
    visitors: 0,
    new_visitors: 0,
    returning_visitors: 0,
    page_views: 0,
    reactions: 0,
    comments: 0,
    new_subscriptions: 0,
    active_subscriptions: 0,
    notifications_sent: 0,
  });
  const series = ref([]);
  const pages = ref([]);
  const sources = ref([]);
  const devices = ref([]);
  const maxViews = computed(() =>
    Math.max(1, ...series.value.map((point) => Number(point.page_views) || 0))
  );

  async function load() {
    loading.value = true;
    error.value = '';
    try {
      const data = await getTrafficSummary(days.value);
      totals.value = data.totals || totals.value;
      series.value = data.series || [];
      pages.value = data.pages || [];
      sources.value = data.sources || [];
      devices.value = data.devices || [];
    } catch (requestError) {
      error.value =
        requestError?.response?.data?.error ||
        requestError?.message ||
        'Не удалось загрузить аналитику';
    } finally {
      loading.value = false;
    }
  }

  function setPeriod(value) {
    if (days.value === value) return;
    days.value = value;
    load();
  }

  function number(value) {
    return new Intl.NumberFormat('ru-RU').format(Number(value) || 0);
  }

  function parseDay(value) {
    return new Date(`${String(value).slice(0, 10)}T12:00:00`);
  }

  function formatDate(value) {
    return parseDay(value).toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  function shortDate(value) {
    return parseDay(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  }

  function barHeight(value) {
    const amount = Number(value) || 0;
    return amount ? Math.max(8, Math.round((amount / maxViews.value) * 100)) : 2;
  }

  function deviceLabel(device) {
    return (
      {
        desktop: 'Компьютеры',
        mobile: 'Телефоны',
        tablet: 'Планшеты',
      }[device] || device
    );
  }

  onMounted(load);
</script>

<style scoped>
  .traffic {
    max-width: 1180px;
    margin: 0 auto;
    padding: var(--spacing-lg);
  }

  .traffic__header {
    display: flex;
    gap: var(--spacing-md);
    align-items: flex-start;
    justify-content: space-between;
  }

  .traffic__title {
    margin: 0 0 var(--spacing-xs);
    font-size: var(--font-size-2xl);
  }

  .traffic__lead,
  .traffic__status,
  .traffic__empty,
  .traffic__note {
    color: var(--theme-text-muted);
  }

  .traffic__lead {
    margin: 0;
  }

  .traffic__refresh,
  .traffic__period {
    padding: 8px 14px;
    border: 1px solid var(--theme-border);
    border-radius: 7px;
    background: var(--theme-bg, #fff);
    color: inherit;
    cursor: pointer;
  }

  .traffic__refresh:disabled {
    cursor: wait;
    opacity: 0.6;
  }

  .traffic__periods {
    display: flex;
    gap: var(--spacing-xs);
    margin: var(--spacing-lg) 0;
  }

  .traffic__period--active {
    border-color: var(--color-primary, #2563eb);
    background: var(--color-primary, #2563eb);
    color: #fff;
  }

  .traffic__error {
    color: var(--color-danger, #c0392b);
  }

  .traffic__cards {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--spacing-md);
    margin-bottom: var(--spacing-md);
  }

  .traffic__cards--engagement {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }

  .traffic__card,
  .traffic__panel {
    border: 1px solid var(--theme-border);
    border-radius: 10px;
    background: var(--theme-bg, #fff);
  }

  .traffic__card {
    padding: var(--spacing-md);
  }

  .traffic__card span {
    display: block;
    margin-bottom: var(--spacing-xs);
    color: var(--theme-text-muted);
    font-size: var(--font-size-sm);
  }

  .traffic__card strong {
    font-size: 2rem;
    line-height: 1;
  }

  .traffic__panel {
    min-width: 0;
    padding: var(--spacing-md);
  }

  .traffic__panel h2 {
    margin: 0 0 var(--spacing-md);
    font-size: var(--font-size-lg);
  }

  .traffic__chart {
    display: flex;
    height: 220px;
    gap: 4px;
    align-items: flex-end;
    overflow-x: auto;
    padding-top: 24px;
  }

  .traffic__bar-column {
    display: flex;
    min-width: 24px;
    height: 100%;
    flex: 1 0 24px;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
  }

  .traffic__bar-value {
    min-height: 18px;
    color: var(--theme-text-muted);
    font-size: 11px;
  }

  .traffic__bar {
    width: min(100%, 28px);
    min-height: 2px;
    border-radius: 4px 4px 0 0;
    background: var(--color-primary, #2563eb);
  }

  .traffic__bar-label {
    margin-top: 5px;
    color: var(--theme-text-muted);
    font-size: 10px;
    white-space: nowrap;
  }

  .traffic__columns {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(240px, 1fr);
    gap: var(--spacing-md);
    margin-top: var(--spacing-md);
  }

  .traffic__side {
    display: grid;
    gap: var(--spacing-md);
  }

  .traffic__table-wrap {
    overflow-x: auto;
  }

  .traffic__table {
    width: 100%;
    border-collapse: collapse;
  }

  .traffic__table th,
  .traffic__table td {
    padding: 9px 8px;
    border-bottom: 1px solid var(--theme-border);
    text-align: right;
  }

  .traffic__table th:first-child,
  .traffic__table td:first-child {
    max-width: 560px;
    text-align: left;
    word-break: break-word;
  }

  .traffic__list {
    display: grid;
    gap: var(--spacing-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .traffic__list li {
    display: flex;
    gap: var(--spacing-sm);
    justify-content: space-between;
  }

  .traffic__note {
    margin: var(--spacing-md) 0 0;
    font-size: var(--font-size-sm);
  }

  @media (max-width: 1000px) {
    .traffic__cards--engagement {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 800px) {
    .traffic__cards,
    .traffic__cards--engagement {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .traffic__columns {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 520px) {
    .traffic {
      padding: var(--spacing-md);
    }

    .traffic__header {
      flex-direction: column;
    }

    .traffic__cards,
    .traffic__cards--engagement {
      grid-template-columns: 1fr;
    }
  }
</style>
