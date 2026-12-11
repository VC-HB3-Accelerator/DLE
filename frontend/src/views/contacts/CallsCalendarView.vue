<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  Календарь назначения звонка (1:1 или мульти) — TZ_CALL_SYSTEM.
  Тот же UI, что на карточке /contacts/:id/conference (ConferenceAgendaCalendar).
-->

<template>
  <BaseLayout>
    <AdminPageShell
      :title="pageTitle"
      :show-close="true"
      :fallback="{ name: 'contacts-list' }"
      variant="panel"
    >
      <div class="panel section-card" v-loading="loading">
        <p class="section-description">{{ pageHint }}</p>
        <p v-if="!peerIds.length" class="error">{{ t('contacts.calls.calendar.noPeers') }}</p>
        <p v-if="loadError" class="error">{{ loadError }}</p>
        <p v-if="bookError" class="error">{{ bookError }}</p>
        <p
          v-if="peerIds.length && !slots.length && !loading && !loadError"
          class="section-description"
        >
          {{ t('chat.voiceCall.noSlots') }}
        </p>

        <ConferenceAgendaCalendar
          v-if="peerIds.length && !loadError"
          :slots="slots"
          :occupied="occupied"
          :booking-hours="bookingHours"
          :slot-minutes="slotMinutes"
          :time-zone="timeZone"
          :selected-slot="selectedSlot"
          :can-select-slot="true"
          :show-schedule-view="false"
          @range-change="onRangeChange"
          @select-slot="onSelectSlot"
        />

        <p v-if="selectedSlotLabel" class="section-description selected-hint">
          {{ t('chat.voiceCall.selectedSlotHint', { time: selectedSlotLabel }) }}
        </p>

        <div class="btn-row">
          <el-button
            v-if="canStartNow"
            type="success"
            :disabled="busy || !peerIds.length || Boolean(loadError)"
            :loading="busy"
            @click="startNow"
          >
            {{ t('contacts.calls.calendar.startNow') }}
          </el-button>
          <el-button
            type="primary"
            :disabled="!selectedSlot || busy || !peerIds.length || Boolean(loadError)"
            :loading="busy"
            @click="book"
          >
            {{ t('contacts.calls.calendar.confirm') }}
          </el-button>
        </div>
      </div>
    </AdminPageShell>
  </BaseLayout>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import BaseLayout from '@/components/BaseLayout.vue';
import AdminPageShell from '@/components/admin/AdminPageShell.vue';
import ConferenceAgendaCalendar from '@/components/chat/ConferenceAgendaCalendar.vue';
import conferenceService from '@/services/conferenceService';
import { isPastSlot, monthBoundsIso } from '@/utils/voiceCallCalendar';
import { useAuthContext } from '@/composables/useAuth';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const { userId } = useAuthContext();

const slots = ref([]);
const occupied = ref([]);
const selectedSlot = ref('');
const timeZone = ref('Europe/Moscow');
const bookingHours = ref(null);
const slotMinutes = ref(30);
const loadError = ref('');
const bookError = ref('');
const busy = ref(false);
const loading = ref(false);
const calendarRange = ref(null);

const peerIds = computed(() => {
  const me = Number(userId.value);
  const raw = route.query.ids;
  return String(raw || '')
    .split(',')
    .map((s) => Number(String(s).trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n !== me)
    .slice(0, 3);
});

const pageTitle = computed(() => (
  peerIds.value.length > 1
    ? t('contacts.calls.calendar.titleMulti')
    : t('contacts.calls.calendar.titleOne')
));

const pageHint = computed(() => (
  peerIds.value.length > 1
    ? t('contacts.calls.calendar.hintMulti', { count: peerIds.value.length })
    : t('contacts.calls.calendar.hintOne')
));
const canStartNow = computed(() => peerIds.value.length === 1);

const selectedSlotLabel = computed(() => {
  if (!selectedSlot.value) return '';
  try {
    return new Intl.DateTimeFormat(locale.value || 'ru', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timeZone.value,
    }).format(new Date(selectedSlot.value));
  } catch {
    return selectedSlot.value;
  }
});

async function loadSlots(range) {
  if (!peerIds.value.length) {
    slots.value = [];
    occupied.value = [];
    const raw = String(route.query.ids || '');
    const me = Number(userId.value);
    const onlySelf = raw
      .split(',')
      .map((s) => Number(String(s).trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
      .every((n) => n === me);
    loadError.value = onlySelf && me
      ? t('contacts.calls.calendar.selfForbidden')
      : t('contacts.calls.calendar.noPeers');
    return;
  }
  loading.value = true;
  loadError.value = '';
  try {
    const bounds =
      range?.from && range?.to
        ? { from: range.from, to: range.to }
        : calendarRange.value?.from && calendarRange.value?.to
          ? calendarRange.value
          : monthBoundsIso(new Date().getFullYear(), new Date().getMonth() + 1);

    const data = await conferenceService.getCallCalendarSlots({
      ids: peerIds.value,
      from: bounds.from,
      to: bounds.to,
    });
    slots.value = data.slots || [];
    occupied.value = data.occupied || [];
    bookingHours.value = data.booking_hours || null;
    slotMinutes.value = Number(data.slot_minutes) || 30;
    timeZone.value = data.time_zone || data.booking_hours?.timeZone || timeZone.value;
  } catch (error) {
    loadError.value = error.response?.data?.error || t('chat.voiceCall.slotsError');
    slots.value = [];
    occupied.value = [];
  } finally {
    loading.value = false;
  }
}

function onRangeChange({ from, to, preserveSelection }) {
  calendarRange.value = { from, to };
  if (!preserveSelection) selectedSlot.value = '';
  loadSlots({ from, to });
}

function onSelectSlot(iso) {
  bookError.value = '';
  if (!iso || isPastSlot(iso)) {
    if (iso && isPastSlot(iso)) {
      ElMessage.warning(t('chat.voiceCall.cannotBookPast'));
    }
    selectedSlot.value = '';
    return;
  }
  selectedSlot.value = iso;
}

async function book() {
  if (!selectedSlot.value || !peerIds.value.length) return;
  if (isPastSlot(selectedSlot.value)) {
    ElMessage.warning(t('chat.voiceCall.cannotBookPast'));
    selectedSlot.value = '';
    return;
  }
  busy.value = true;
  bookError.value = '';
  try {
    await conferenceService.scheduleCall({
      userIds: peerIds.value,
      scheduled_at: selectedSlot.value,
    });
    ElMessage.success(t('contacts.calls.calendar.created'));
    await router.push({ name: 'personal-calls' });
  } catch (error) {
    bookError.value = error.response?.data?.error || t('contacts.calls.calendar.createError');
    ElMessage.error(bookError.value);
  } finally {
    busy.value = false;
  }
}

async function startNow() {
  if (!canStartNow.value || !peerIds.value.length) return;
  busy.value = true;
  bookError.value = '';
  try {
    const data = await conferenceService.scheduleCall({
      userIds: peerIds.value,
      start_now: true,
    });
    const sessionId = data?.session?.id;
    if (!sessionId) throw new Error(t('contacts.calls.calendar.createError'));
    ElMessage.success(t('contacts.calls.calendar.started'));
    // Не hub-conference-live: /conferences требует edit_contacts, у роли user роутер уводит на /
    await router.push({ name: 'conference-participant-live', params: { sessionId: String(sessionId) } });
  } catch (error) {
    bookError.value = error.response?.data?.error || error.message || t('contacts.calls.calendar.createError');
    ElMessage.error(bookError.value);
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  loadSlots();
});
</script>

<style scoped>
.section-description {
  margin: 0 0 12px;
  color: var(--color-grey);
  text-align: center;
}

.selected-hint {
  margin-top: 12px;
}

.error {
  color: var(--color-danger, #c0392b);
  margin-bottom: 12px;
  text-align: center;
}

.btn-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 16px;
}

.section-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 4px 0;
}

.section-card > * {
  width: 100%;
  max-width: 520px;
}
</style>
