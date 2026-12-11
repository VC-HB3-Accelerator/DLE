<!-- Приглашение в уже идущую конференцию («Начать сейчас»): видно на любой странице. -->
<template>
  <Transition name="conference-invite">
    <section
      v-if="current"
      class="conference-invite"
      role="dialog"
      aria-live="assertive"
      :aria-label="t('conferenceInvite.title')"
    >
      <header class="conference-invite__head">
        <strong>{{ t('conferenceInvite.title') }}</strong>
        <span v-if="visibleInvites.length > 1" class="conference-invite__more">
          +{{ visibleInvites.length - 1 }}
        </span>
      </header>
      <p class="conference-invite__text">
        {{ t('conferenceInvite.from', { name: hostLabel(current) }) }}
      </p>
      <p class="conference-invite__meta">
        {{ current.title || t('conferenceInvite.untitled') }} · #{{ current.id }}
      </p>
      <div class="conference-invite__actions">
        <button
          type="button"
          class="conference-invite__button conference-invite__button--join"
          :disabled="joiningId === current.id"
          @click="join(current)"
        >
          {{ t('conferenceInvite.join') }}
        </button>
        <button
          type="button"
          class="conference-invite__button"
          :disabled="joiningId === current.id"
          @click="dismiss(current.id)"
        >
          {{ t('conferenceInvite.dismiss') }}
        </button>
      </div>
    </section>
  </Transition>
</template>

<script setup>
  import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
  import { useI18n } from 'vue-i18n';
  import { useRoute, useRouter } from 'vue-router';
  import { ElMessage } from 'element-plus';
  import conferenceService from '@/services/conferenceService';
  import wsModule from '@/services/websocketService';
  import { dismissConferenceInvite, isConferenceInviteDismissed } from '@/utils/conferenceInvites';
  import { playNotifySound, primeNotifySound } from '@/utils/notifySound';

  // Старые «live», которые никто не завершил, не должны всплывать часами
  const FRESH_MS = 30 * 60 * 1000;
  const LIVE_ROUTES = [
    'conference-participant-live',
    'contact-conference-live',
    'hub-conference-live',
  ];

  const { t } = useI18n();
  const route = useRoute();
  const router = useRouter();
  const { websocketService } = wsModule;

  const invites = ref([]);
  const joiningId = ref(null);
  // Вошёл через окно — больше не всплывать в этой вкладке; баннер в личке остаётся для повторного входа
  const joinedIds = ref([]);
  const unsubscribers = [];
  let reloadTimer = null;

  const visibleInvites = computed(() => {
    const openSessionId = LIVE_ROUTES.includes(route.name) ? Number(route.params.sessionId) : null;
    const now = Date.now();
    return invites.value.filter((inv) => {
      if (inv.status !== 'live' || isConferenceInviteDismissed(inv.id)) return false;
      if (joinedIds.value.includes(Number(inv.id))) return false;
      if (Number(inv.id) === openSessionId) return false;
      const startedAt = Date.parse(inv.started_at || inv.updated_at || '');
      return Number.isFinite(startedAt) && now - startedAt < FRESH_MS;
    });
  });

  const current = computed(() => visibleInvites.value[0] || null);

  // Звонок — один раз на приглашение: перезагрузки списка по WS не должны звенеть повторно
  const soundedIds = new Set();
  watch(
    () => current.value?.id,
    (id) => {
      if (id == null || soundedIds.has(Number(id))) return;
      soundedIds.add(Number(id));
      playNotifySound();
    }
  );

  function hostLabel(inv) {
    return inv.host_name || t('conferenceInvite.hostFallback', { id: inv.host_id ?? '' });
  }

  async function load() {
    try {
      const data = await conferenceService.listMyInvites();
      invites.value = data?.invites || [];
    } catch {
      /* следующее событие или возврат на вкладку */
    }
  }

  function scheduleLoad() {
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(load, 300);
  }

  function dismiss(id) {
    dismissConferenceInvite(id);
  }

  async function join(inv) {
    joiningId.value = inv.id;
    try {
      const data = await conferenceService.joinSession(inv.id);
      joinedIds.value = [...joinedIds.value, Number(inv.id)];
      await router.push({
        name: 'conference-participant-live',
        params: { sessionId: String(data?.session?.id || inv.id) },
      });
    } catch (e) {
      ElMessage.error(e?.response?.data?.error || t('conferenceInvite.joinError'));
    } finally {
      joiningId.value = null;
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') scheduleLoad();
  }

  onMounted(() => {
    primeNotifySound();
    unsubscribers.push(
      websocketService.onPersistent('conference-invites-updated', scheduleLoad),
      websocketService.onPersistent('connected', scheduleLoad)
    );
    document.addEventListener('visibilitychange', onVisibilityChange);
    websocketService.ensureConnected();
    load();
  });

  onBeforeUnmount(() => {
    unsubscribers.forEach((off) => off());
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (reloadTimer) clearTimeout(reloadTimer);
  });
</script>

<style scoped>
  .conference-invite {
    position: fixed;
    top: 16px;
    right: 16px;
    z-index: 1290;
    width: min(340px, calc(100vw - 32px));
    padding: 14px 16px;
    border: 1px solid var(--theme-border, #e2e5ea);
    border-radius: 12px;
    background: var(--theme-bg, #fff);
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.2);
    font-size: 14px;
    line-height: 1.45;
  }

  .conference-invite__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }

  .conference-invite__more {
    padding: 1px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, #1f9d55 15%, white);
    color: #1f7a45;
    font-size: 12px;
    font-weight: 600;
  }

  .conference-invite__text {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .conference-invite__meta {
    margin: 2px 0 12px;
    color: var(--color-text-light, #667);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .conference-invite__actions {
    display: flex;
    gap: 8px;
  }

  .conference-invite__button {
    flex: 1;
    padding: 8px 12px;
    border: 1px solid var(--color-border, #d0d5dd);
    border-radius: 8px;
    background: var(--theme-bg, #fff);
    color: inherit;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .conference-invite__button--join {
    border-color: #1f9d55;
    background: #1f9d55;
    color: #fff;
  }

  .conference-invite__button:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .conference-invite-enter-active,
  .conference-invite-leave-active {
    transition:
      opacity 0.25s ease,
      transform 0.25s ease;
  }

  .conference-invite-enter-from,
  .conference-invite-leave-to {
    opacity: 0;
    transform: translateY(-12px);
  }

  @media (max-width: 520px) {
    .conference-invite {
      top: 12px;
      right: 12px;
      left: 12px;
      width: auto;
    }
  }
</style>
