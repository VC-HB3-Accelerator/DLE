<!-- Cookie-баннер: согласие на обезличенную статистику посещений; исчезает после выбора. -->
<template>
  <Transition name="cookie-consent">
    <section
      v-if="visible"
      class="cookie-consent"
      role="dialog"
      aria-live="polite"
      :aria-label="t('cookieBanner.title')"
    >
      <p class="cookie-consent__text">
        {{ t('cookieBanner.text') }}
        <a class="cookie-consent__link" :href="cookieConsentUrl" target="_blank" rel="noopener">
          {{ t('cookieBanner.more') }}
        </a>
      </p>
      <div class="cookie-consent__actions">
        <button type="button" class="cookie-consent__button" @click="choose('granted')">
          {{ t('cookieBanner.accept') }}
        </button>
        <button type="button" class="cookie-consent__button" @click="choose('denied')">
          {{ t('cookieBanner.decline') }}
        </button>
      </div>
    </section>
  </Transition>
</template>

<script setup>
  import { onMounted, onUnmounted, ref } from 'vue';
  import { useI18n } from 'vue-i18n';
  import eventBus from '../utils/eventBus';
  import {
    COOKIE_SETTINGS_EVENT,
    analyticsBlockedByBrowser,
    getAnalyticsConsent,
    setAnalyticsConsent,
  } from '../utils/analyticsConsent';
  import { getCookieConsentUrl } from '../constants/publishedDocs';

  const { t } = useI18n();
  const visible = ref(false);
  const cookieConsentUrl = getCookieConsentUrl();
  let unsubscribe = null;

  function choose(value) {
    setAnalyticsConsent(value);
    visible.value = false;
  }

  onMounted(() => {
    visible.value = !analyticsBlockedByBrowser() && getAnalyticsConsent() === null;
    unsubscribe = eventBus.on(COOKIE_SETTINGS_EVENT, () => {
      visible.value = true;
    });
  });

  onUnmounted(() => unsubscribe?.());
</script>

<style scoped>
  .cookie-consent {
    position: fixed;
    bottom: 16px;
    left: 16px;
    z-index: 2147483001;
    width: min(360px, calc(100vw - 32px));
    padding: 14px 16px;
    border: 1px solid var(--theme-border, #e2e5ea);
    border-radius: 10px;
    background: var(--theme-bg, #fff);
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
    color: inherit;
    font-size: 13px;
    line-height: 1.45;
  }

  .cookie-consent__text {
    margin: 0 0 12px;
  }

  .cookie-consent__link {
    color: var(--color-primary, #2563eb);
    white-space: nowrap;
  }

  .cookie-consent__actions {
    display: flex;
    gap: 8px;
  }

  .cookie-consent__button {
    flex: 1;
    padding: 7px 12px;
    border: 1px solid var(--color-primary, #2563eb);
    border-radius: 7px;
    background: var(--theme-bg, #fff);
    color: var(--color-primary, #2563eb);
    font: inherit;
    cursor: pointer;
  }

  .cookie-consent__button:hover {
    background: var(--color-primary, #2563eb);
    color: #fff;
  }

  .cookie-consent-enter-active,
  .cookie-consent-leave-active {
    transition:
      opacity 0.25s ease,
      transform 0.25s ease;
  }

  .cookie-consent-enter-from,
  .cookie-consent-leave-to {
    opacity: 0;
    transform: translateY(12px);
  }

  @media (max-width: 520px) {
    .cookie-consent {
      right: 12px;
      bottom: 12px;
      left: 12px;
      width: auto;
    }
  }
</style>
