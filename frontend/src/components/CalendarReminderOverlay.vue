<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Напоминание календаря: окно + звук за 30 / 5 минут (только при открытой вкладке).
-->
<template>
  <Teleport to="body">
    <div
      v-if="active"
      class="cal-remind"
      role="alertdialog"
      aria-modal="true"
      :aria-label="t('contacts.crmCalendar.reminderTitle')"
    >
      <div class="cal-remind__card">
        <header class="cal-remind__head">
          <strong>{{ t('contacts.crmCalendar.reminderTitle') }}</strong>
          <span class="cal-remind__badge">
            {{
              active.offsetMin === 5
                ? t('contacts.crmCalendar.reminderIn5')
                : t('contacts.crmCalendar.reminderIn30')
            }}
          </span>
        </header>
        <p class="cal-remind__title">{{ displayTitle }}</p>
        <p class="cal-remind__meta">
          <span>{{ kindLabel }}</span>
          <span v-if="formattedStarts">· {{ formattedStarts }}</span>
        </p>
        <div class="cal-remind__actions">
          <button
            v-if="showLink && linkTo"
            type="button"
            class="cal-remind__btn cal-remind__btn--primary"
            @click="openLink"
          >
            {{ t('contacts.crmCalendar.reminderOpen') }}
          </button>
          <button type="button" class="cal-remind__btn" @click="dismiss">
            {{ t('contacts.crmCalendar.reminderOk') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useAuthContext } from '@/composables/useAuth';
import {
  useCalendarReminders,
  startCalendarReminders,
  stopCalendarReminders,
  getCalendarReminderLink,
} from '@/composables/useCalendarReminders';
import { primeNotifySound } from '@/utils/notifySound';

const { t, locale } = useI18n();
const router = useRouter();
const auth = useAuthContext();
const { active, dismiss } = useCalendarReminders();

const displayTitle = computed(() => {
  const title = String(active.value?.title || '').trim();
  return title || t('contacts.crmCalendar.untitled');
});

const kindLabel = computed(() => (
  active.value?.kind === 'conference'
    ? t('contacts.crmCalendar.kindConference')
    : t('contacts.crmCalendar.kindEvent')
));

const formattedStarts = computed(() => {
  const raw = active.value?.starts_at;
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString(locale.value === 'en' ? 'en-US' : 'ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return date.toISOString();
  }
});

const showLink = computed(() => active.value?.offsetMin === 5);
const linkTo = computed(() => getCalendarReminderLink(active.value));

function openLink() {
  const to = linkTo.value;
  dismiss();
  if (to) router.push(to);
}

function syncWatcher(loggedIn) {
  if (loggedIn && auth.userId.value != null && auth.userId.value !== '') {
    startCalendarReminders(auth.userId.value);
  } else {
    stopCalendarReminders();
  }
}

onMounted(() => {
  primeNotifySound();
  syncWatcher(Boolean(auth.isAuthenticated.value));
});

watch(
  () => [auth.isAuthenticated.value, auth.userId.value],
  ([ok]) => syncWatcher(Boolean(ok))
);

onBeforeUnmount(() => {
  stopCalendarReminders();
});
</script>

<style scoped>
.cal-remind {
  position: fixed;
  inset: 0;
  z-index: 1300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(15, 23, 42, 0.45);
}

.cal-remind__card {
  width: min(400px, 100%);
  padding: 18px 18px 16px;
  border-radius: 12px;
  border: 1px solid var(--theme-border, #e2e5ea);
  background: var(--theme-bg, #fff);
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.28);
}

.cal-remind__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.cal-remind__badge {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary, #409eff) 16%, white);
  color: var(--color-primary, #409eff);
  font-size: 12px;
  font-weight: 600;
}

.cal-remind__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.cal-remind__meta {
  margin: 6px 0 0;
  color: var(--color-text-light, #667);
  font-size: 13px;
}

.cal-remind__actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
}

.cal-remind__btn {
  flex: 1;
  padding: 9px 12px;
  border: 1px solid var(--color-border, #d0d5dd);
  border-radius: 8px;
  background: var(--theme-bg, #fff);
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.cal-remind__btn--primary {
  border-color: var(--color-primary, #409eff);
  background: var(--color-primary, #409eff);
  color: #fff;
}
</style>
