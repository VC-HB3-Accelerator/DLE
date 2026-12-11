<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->

<template>
  <div
    v-if="visible"
    class="listing-contact"
    :class="{ 'listing-contact--icon': iconOnly }"
    @click.stop
  >
    <template v-if="iconOnly">
      <button
        v-if="showChat"
        type="button"
        class="listing-contact__icon-btn"
        :disabled="busy"
        :title="t('blog.listingContact.chat')"
        :aria-label="t('blog.listingContact.chat')"
        @click="onChat"
      >
        <span class="listing-contact__icon-wrap">
          <BlogGlyph name="messages" />
        </span>
        <span class="listing-contact__text">{{ t('blog.listingContact.chat') }}</span>
      </button>
      <button
        v-if="showCall"
        type="button"
        class="listing-contact__icon-btn"
        :disabled="busy"
        :title="t('blog.listingContact.call')"
        :aria-label="t('blog.listingContact.call')"
        @click="onCall"
      >
        <span class="listing-contact__icon-wrap">
          <BlogGlyph name="phone" />
        </span>
        <span class="listing-contact__text">{{ t('blog.listingContact.call') }}</span>
      </button>
    </template>
    <template v-else>
      <button
        v-if="showChat"
        type="button"
        class="btn btn-outline btn-sm listing-contact__btn"
        :disabled="busy"
        @click="onChat"
      >
        {{ t('blog.listingContact.chat') }}
      </button>
      <button
        v-if="showCall"
        type="button"
        class="btn btn-outline btn-sm listing-contact__btn"
        :disabled="busy"
        @click="onCall"
      >
        {{ t('blog.listingContact.call') }}
      </button>
    </template>
    <p v-if="message && !iconOnly" class="listing-contact__msg">{{ message }}</p>
  </div>
</template>

<script setup>
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import eventBus from '../../utils/eventBus';
import { useAuthContext } from '../../composables/useAuth';
import { useNotifications } from '../../composables/useNotifications';
import listingContactService from '../../services/listingContactService';
import {
  loadListingIntent,
  clearListingIntent,
} from '../../utils/listingIntent';
import { listingPath } from '../../constants/listingsPath';
import BlogGlyph from './BlogGlyph.vue';

const props = defineProps({
  pageId: { type: Number, required: true },
  pageSlug: { type: String, default: '' },
  ownerUserId: { type: [Number, String], default: null },
  isAuthenticated: { type: Boolean, default: false },
  compact: { type: Boolean, default: false },
  /** Иконки в стиле ряда лайк/шара/просмотры (карточка ленты) */
  iconOnly: { type: Boolean, default: false },
});

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

function consultPrefix() {
  return t('blog.listingContact.consultPrefix');
}
const auth = useAuthContext();
const { showErrorMessage } = useNotifications();

const editorConfigured = ref(false);
const bookingEditorUserId = ref(null);
const busy = ref(false);
const message = ref('');
const intentHandled = ref(false);

const currentUserId = computed(() => {
  const id = Number(auth.userId?.value);
  return Number.isInteger(id) && id > 0 ? id : null;
});

const ownerId = computed(() => {
  const owner = Number(props.ownerUserId);
  return Number.isInteger(owner) && owner > 0 ? owner : null;
});

const isOwnListing = computed(() => {
  if (!ownerId.value || !currentUserId.value) return false;
  return ownerId.value === currentUserId.value;
});

/** Гость: нужен редактор. Вошедший: нужен автор. Не себе. */
const showChat = computed(() => {
  if (!props.pageId || isOwnListing.value) return false;
  if (props.isAuthenticated) return Boolean(ownerId.value);
  return Boolean(editorConfigured.value && bookingEditorUserId.value);
});

const showCall = computed(
  () => editorConfigured.value && props.pageId && !isOwnListing.value
);

const visible = computed(() => showChat.value || showCall.value);

async function loadStatus() {
  try {
    const data = await listingContactService.getStatus();
    editorConfigured.value = Boolean(data?.editor_configured);
    const ed = Number(data?.booking_editor_user_id);
    bookingEditorUserId.value = Number.isInteger(ed) && ed > 0 ? ed : null;
  } catch {
    editorConfigured.value = false;
    bookingEditorUserId.value = null;
  }
}

function openVoiceCallModal() {
  eventBus.emit('open-voice-call', { pageId: props.pageId });
}

function onCall() {
  clearListingIntent();
  openVoiceCallModal();
}

function buildConsultText(slug) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const path = listingPath(slug || props.pageSlug || props.pageId);
  return `${consultPrefix()} ${origin}${path}`;
}

async function onChat() {
  if (busy.value || !showChat.value) return;
  busy.value = true;
  message.value = '';
  try {
    clearListingIntent();

    // Гость → главная `/` (гостевой чат → редактор). Вошедший → public автора.
    if (!props.isAuthenticated) {
      const ask = buildConsultText(props.pageSlug);
      await router.push({
        path: '/',
        query: { ask, sendAsk: '1' },
      });
      return;
    }

    const result = await listingContactService.consult({
      pageId: props.pageId,
      messagePrefix: consultPrefix(),
      isAuthenticated: true,
    });
    const targetId = Number(result?.targetUserId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      throw new Error(t('blog.listingContact.sendError'));
    }
    await router.push({
      name: 'contact-details',
      params: { id: String(targetId) },
      query: {
        listingAsk: String(props.pageId),
        listingSlug: props.pageSlug || result?.slug || '',
        listingAskDone: '1',
      },
    });
  } catch (e) {
    const errText = e?.response?.data?.error || e?.message || t('blog.listingContact.sendError');
    showErrorMessage(errText);
    message.value = errText;
  } finally {
    busy.value = false;
  }
}

async function resumeIntent() {
  if (!props.isAuthenticated || intentHandled.value || !showCall.value) return;
  const intent = loadListingIntent();
  if (!intent || Number(intent.page_id) !== Number(props.pageId)) return;
  intentHandled.value = true;
  clearListingIntent();
  if (intent.action === 'call') {
    openVoiceCallModal();
  }
}

function onAuthSuccess() {
  resumeIntent();
}

let unsubAuth = null;

onMounted(() => {
  loadStatus();
  unsubAuth = eventBus.on('auth-success', onAuthSuccess);
});

onBeforeUnmount(() => {
  if (typeof unsubAuth === 'function') unsubAuth();
});

watch(
  () => [props.isAuthenticated, props.pageId, editorConfigured.value, showCall.value],
  () => {
    resumeIntent();
  }
);
</script>

<style scoped>
.listing-contact {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}

.listing-contact--icon {
  flex-wrap: nowrap;
  gap: 0;
}

.listing-contact__btn {
  flex: 0 0 auto;
}

.listing-contact__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.2rem;
  margin: 0;
  padding: 0.2rem 0.35rem;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  line-height: 1;
  opacity: 0.85;
  transition: opacity 0.15s ease, background 0.15s ease;
}

.listing-contact__icon-btn:hover:not(:disabled) {
  opacity: 1;
  background: rgba(127, 127, 127, 0.12);
}

.listing-contact__icon-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.listing-contact__icon-wrap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.25em;
  height: 1.25em;
}

.listing-contact__icon-btn :deep(.blog-glyph) {
  width: 100%;
  height: 100%;
}

.listing-contact--icon .listing-contact__text {
  display: none;
}

.listing-contact__msg {
  flex: 1 1 100%;
  margin: 0;
  font-size: 0.82rem;
  opacity: 0.9;
}
</style>
