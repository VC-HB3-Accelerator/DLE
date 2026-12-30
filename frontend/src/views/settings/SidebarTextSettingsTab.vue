<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
-->

<template>
  <div class="sidebar-text-tab">
    <p class="sidebar-text-tab__intro">{{ t('settings.sidebarNotice.intro') }}</p>

    <form class="sidebar-text-tab__form" @submit.prevent="handleSave">
      <label class="sidebar-text-tab__field">
        <span class="form-label">{{ t('settings.sidebarNotice.domainDescriptionLabel') }}</span>
        <textarea
          v-model="domainDescription"
          class="form-control"
          rows="6"
          :placeholder="t('settings.sidebarNotice.domainDescriptionPlaceholder')"
          :readonly="demoMode || !canManageSettings"
          :disabled="demoMode || isSaving"
          maxlength="2000"
        />
        <span class="form-hint">{{ t('settings.sidebarNotice.domainDescriptionHint') }}</span>
      </label>

      <div class="sidebar-text-tab__field">
        <span class="form-label">{{ t('settings.sidebarNotice.ogImageLabel') }}</span>
        <span class="form-hint">{{ t('settings.sidebarNotice.ogImageHint') }}</span>

        <label class="sidebar-text-tab__check">
          <input
            v-model="hideOgImage"
            type="checkbox"
            :disabled="demoMode || isSaving || isUploading || !canManageSettings"
          >
          <span>{{ t('settings.sidebarNotice.hideOgImage') }}</span>
        </label>

        <div v-if="(canManageSettings || demoMode) && !hideOgImage" class="sidebar-text-tab__og-actions">
          <button
            type="button"
            class="btn btn-primary"
            :disabled="demoMode || isSaving || isUploading"
            @click="triggerOgPick"
          >
            {{ isUploading
              ? t('settings.sidebarNotice.ogImageUploading')
              : t('settings.sidebarNotice.ogImagePick') }}
          </button>
          <button
            v-if="ogImageUrl"
            type="button"
            class="btn btn-outline"
            :disabled="isSaving || isUploading"
            @click="clearOgImage"
          >
            {{ t('settings.sidebarNotice.ogImageClear') }}
          </button>
        </div>

        <div v-if="!hideOgImage && ogPreviewUrl" class="sidebar-text-tab__og-preview">
          <img :src="ogPreviewUrl" :alt="t('settings.sidebarNotice.ogImageLabel')">
        </div>
        <p v-else-if="hideOgImage" class="form-hint">
          {{ t('settings.sidebarNotice.ogImageHiddenHint') }}
        </p>

        <input
          ref="ogFileRef"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          class="sidebar-text-tab__file"
          @change="onOgFileChange"
        >
      </div>

      <label class="sidebar-text-tab__field">
        <span class="form-label">{{ t('settings.sidebarNotice.headerTitleLabel') }}</span>
        <input
          v-model="headerTitle"
          type="text"
          class="form-control"
          :placeholder="t('settings.sidebarNotice.headerTitlePlaceholder')"
          :readonly="demoMode || !canManageSettings"
          :disabled="demoMode || isSaving"
          maxlength="200"
        >
        <span class="form-hint">{{ t('settings.sidebarNotice.headerTitleHint') }}</span>
        <div v-if="canManageSettings || demoMode" class="sidebar-text-tab__title-actions">
          <button
            type="button"
            class="btn btn-outline"
            :disabled="demoMode || isSaving || isLoadingBookTitle"
            @click="applyTitleFromBook"
          >
            {{ isLoadingBookTitle
              ? t('settings.sidebarNotice.headerTitleFromBookLoading')
              : t('settings.sidebarNotice.headerTitleFromBook') }}
          </button>
        </div>
      </label>

      <label class="sidebar-text-tab__field">
        <span class="form-label">{{ t('settings.sidebarNotice.headerDescriptionLabel') }}</span>
        <textarea
          v-model="headerDescription"
          class="form-control"
          rows="3"
          :placeholder="t('settings.sidebarNotice.headerDescriptionPlaceholder')"
          :readonly="demoMode || !canManageSettings"
          :disabled="demoMode || isSaving"
          maxlength="500"
        />
        <span class="form-hint">{{ t('settings.sidebarNotice.headerDescriptionHint') }}</span>
      </label>

      <label class="sidebar-text-tab__field">
        <span class="form-label">{{ t('settings.sidebarNotice.textLabel') }}</span>
        <textarea
          v-model="body"
          class="form-control"
          rows="8"
          :placeholder="t('settings.sidebarNotice.textPlaceholder')"
          :readonly="demoMode || !canManageSettings"
          :disabled="demoMode || isSaving"
          maxlength="4000"
        />
        <span class="form-hint">{{ t('settings.sidebarNotice.textHint') }}</span>
      </label>

      <div class="sidebar-text-tab__fixed-link">
        <span class="form-label">{{ t('settings.sidebarNotice.fixedLinkLabel') }}</span>
        <a
          class="sidebar-text-tab__privacy"
          :href="privacyDocsUrl"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ t('settings.sidebarNotice.privacyLink') }}
        </a>
        <span class="form-hint">{{ t('settings.sidebarNotice.fixedLinkHint') }}</span>
      </div>

      <p v-if="saveError" class="alert alert-danger">{{ saveError }}</p>
      <p v-if="saveSuccess" class="alert alert-success">{{ saveSuccess }}</p>

      <div v-if="canManageSettings || demoMode" class="form-actions">
        <button type="submit" class="btn btn-primary" :disabled="demoMode || isSaving || isUploading">
          {{ isSaving ? t('common.saving') : t('common.save') }}
        </button>
      </div>
    </form>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useAuthContext } from '@/composables/useAuth';
import {
  fetchSidebarNotice,
  saveSidebarNotice,
  uploadSiteOgImage,
} from '@/services/sidebarNoticeService';
import { getPrivacyDocsUrl } from '@/constants/publishedDocs';
import { applySiteMetaState } from '@/utils/siteMetaDescription';
import { useSiteBrand } from '@/composables/useSiteBrand';
import { useFooterDle } from '@/composables/useFooterDle';
import { formatDleDisplayTitle } from '@/utils/sitePageTitle';
import { usePermissions } from '@/composables/usePermissions';

const props = defineProps({
  demoMode: { type: Boolean, default: false },
});
const { t } = useI18n();
const { canManageSettings } = usePermissions();
const { checkAuth, checkUserAccessLevel, address, isAuthenticated } = useAuthContext();
const { setSiteBrandLocal } = useSiteBrand();
const { footerDle, selectedDleAddress, loadDleFromBlockchain } = useFooterDle();

const body = ref('');
const domainDescription = ref('');
const headerTitle = ref('');
const headerDescription = ref('');
const isLoadingBookTitle = ref(false);
const ogImageUrl = ref('');
const ogImageVersion = ref('');
const hideOgImage = ref(false);
const isSaving = ref(false);
const isUploading = ref(false);
const saveError = ref('');
const saveSuccess = ref('');
const privacyDocsUrl = getPrivacyDocsUrl();
const ogFileRef = ref(null);

const ogPreviewUrl = computed(() => {
  if (props.demoMode) return '';
  if (hideOgImage.value) return '';
  const custom = String(ogImageUrl.value || '').trim();
  if (!custom || custom === '/og-default.png' || custom.endsWith('/og-default.png')) return '';
  const url = custom;
  let abs = url;
  if (!(url.startsWith('http') || url.startsWith('data:') || url.startsWith('/')) && typeof window !== 'undefined') {
    abs = `${window.location.origin}/${url.replace(/^\/+/, '')}`;
  }
  if (!custom || !ogImageVersion.value || abs.startsWith('data:')) return abs;
  return `${abs}${abs.includes('?') ? '&' : '?'}v=${encodeURIComponent(ogImageVersion.value)}`;
});

function formatSaveError(error) {
  const data = error.response?.data;
  if (typeof data?.error === 'string') return data.error;
  if (data?.error?.message) return data.error.message;
  if (data?.message) return data.message;
  return error.message || t('settings.sidebarNotice.saveError');
}

function applyLoaded(data) {
  body.value = data.body || '';
  domainDescription.value = data.domainDescription || '';
  headerTitle.value = data.headerTitle || '';
  headerDescription.value = data.headerDescription || '';
  const loadedImage = String(data.ogImageUrl || '').trim();
  ogImageUrl.value = (!loadedImage || loadedImage === '/og-default.png' || loadedImage.endsWith('/og-default.png'))
    ? ''
    : loadedImage;
  ogImageVersion.value = data.updatedAt || '';
  hideOgImage.value = Boolean(data.hideOgImage);
}

async function loadSettings() {
  try {
    const data = await fetchSidebarNotice({ force: true });
    applyLoaded(data);
  } catch (error) {
    console.error('[SidebarTextTab] load failed:', error);
    saveError.value = t('settings.sidebarNotice.loadError');
  }
}

function triggerOgPick() {
  ogFileRef.value?.click();
}

function clearOgImage() {
  ogImageUrl.value = '';
  if (ogFileRef.value) ogFileRef.value.value = '';
}

async function applyTitleFromBook() {
  isLoadingBookTitle.value = true;
  saveError.value = '';
  try {
    let dle = footerDle.value;
    const address = selectedDleAddress.value || dle?.address;
    if (address && (!dle?.name || dle.name.startsWith('DLE '))) {
      dle = await loadDleFromBlockchain(address, dle?.chainId ?? null);
    }
    const line = formatDleDisplayTitle(dle?.name, dle?.symbol);
    if (!line) {
      saveError.value = t('settings.sidebarNotice.headerTitleFromBookEmpty');
      return;
    }
    headerTitle.value = line.slice(0, 200);
  } catch (error) {
    saveError.value = formatSaveError(error);
  } finally {
    isLoadingBookTitle.value = false;
  }
}

async function onOgFileChange(event) {
  const file = event.target?.files?.[0];
  if (!file) return;
  isUploading.value = true;
  saveError.value = '';
  try {
    ogImageUrl.value = await uploadSiteOgImage(file);
    hideOgImage.value = false;
  } catch (error) {
    saveError.value = formatSaveError(error);
  } finally {
    isUploading.value = false;
    if (ogFileRef.value) ogFileRef.value.value = '';
  }
}

async function handleSave() {
  if (props.demoMode || !canManageSettings.value) return;
  isSaving.value = true;
  saveError.value = '';
  saveSuccess.value = '';
  try {
    const data = await saveSidebarNotice({
      body: body.value,
      domainDescription: domainDescription.value,
      headerTitle: headerTitle.value,
      headerDescription: headerDescription.value,
      ogImageUrl: ogImageUrl.value,
      hideOgImage: hideOgImage.value,
    });
    applyLoaded(data);
    setSiteBrandLocal({
      headerTitle: headerTitle.value,
      headerDescription: headerDescription.value,
      ogImageUrl: ogImageUrl.value,
      updatedAt: data?.updatedAt || '',
      hideOgImage: hideOgImage.value,
    });
    applySiteMetaState({
      domainDescription: domainDescription.value,
      headerTitle: headerTitle.value,
      headerDescription: headerDescription.value,
      ogImageUrl: ogImageUrl.value,
      hideOgImage: hideOgImage.value,
    });
    saveSuccess.value = t('settings.sidebarNotice.saved');
  } catch (error) {
    saveError.value = formatSaveError(error);
  } finally {
    isSaving.value = false;
  }
}

async function initPage() {
  if (props.demoMode) return;
  await checkAuth();
  if (isAuthenticated.value && address.value) {
    await checkUserAccessLevel(address.value);
  }
  await loadSettings();
}

watch(
  () => isAuthenticated.value,
  (authenticated) => {
    if (props.demoMode) return;
    if (authenticated) loadSettings();
  }
);

onMounted(initPage);
</script>

<style scoped>
.sidebar-text-tab__intro {
  margin: 0 0 var(--spacing-lg);
  color: var(--color-text-light);
  line-height: 1.5;
  max-width: 720px;
}

.sidebar-text-tab__form {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
  max-width: 720px;
}

.sidebar-text-tab__field,
.sidebar-text-tab__fixed-link {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.sidebar-text-tab__check {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.95rem;
  cursor: pointer;
  width: fit-content;
}

.sidebar-text-tab__og-actions,
.sidebar-text-tab__title-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sidebar-text-tab__og-preview {
  width: clamp(22px, 4.2vw + 10px, 32px);
  height: clamp(22px, 4.2vw + 10px, 32px);
  border-radius: 6px;
  overflow: hidden;
  background: var(--color-white, #fff);
  border: 2px solid var(--color-white, #fff);
  box-shadow: 0 0 0 1px var(--color-border, #e9ecef);
}

.sidebar-text-tab__og-preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.sidebar-text-tab__file {
  display: none;
}

.sidebar-text-tab__privacy {
  color: var(--color-primary);
  font-weight: 600;
  text-decoration: underline;
  width: fit-content;
}

@media (max-width: 768px) {
  .sidebar-text-tab, .settings-panel {
    max-width: 100%;
    box-sizing: border-box;
  }
}
</style>
