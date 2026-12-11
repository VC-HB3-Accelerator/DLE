<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  This software is proprietary and confidential.
  Unauthorized copying, modification, or distribution is prohibited.

  For licensing inquiries: info@hb3-accelerator.com
  Website: https://hb3-accelerator.com
  GitHub: https://github.com/VC-HB3-Accelerator
-->

<template>
  <div class="email-connection">
    <form
      @submit.prevent="onSubmit"
      class="email-form-panel"
    >
      <div v-if="step === 'email'" class="email-form">
        <input
          id="email-input"
          v-model="email"
          type="email"
          :placeholder="t('identity.email.placeholder')"
          :aria-label="t('identity.email.title')"
          class="email-input"
          :disabled="isLoading"
          autocomplete="email"
        />
        <div class="form-hint">{{ t('identity.email.codeHint') }}</div>
        <label class="email-consent">
          <input v-model="privacyAccepted" type="checkbox" :disabled="isLoading" />
          <span>
            {{ t('auth.consent.prefix') }}
            <a :href="privacyDocsUrl" target="_blank" rel="noopener noreferrer" @click.stop>{{ t('auth.consent.link') }}</a>
          </span>
        </label>
        <p v-if="consentError" class="error-msg">{{ consentError }}</p>
        <button type="submit" :disabled="isLoading || !isValidEmail || !privacyAccepted" class="email-btn main-btn">
          {{ isLoading ? t('identity.email.sending') : t('identity.email.getCode') }}
        </button>
      </div>

      <div v-else class="verification-form">
        <p class="verification-info success-msg">{{ t('identity.email.codeSent') }} <b>{{ email }}</b></p>
        <label for="code-input" class="form-label">{{ t('identity.email.codeLabel') }}</label>
        <input
          id="code-input"
          v-model="code"
          type="text"
          :placeholder="t('identity.email.codePlaceholder')"
          class="code-input"
          :disabled="isLoading"
          autocomplete="one-time-code"
        />
        <div class="form-hint">{{ t('identity.email.codeVerifyHint') }}</div>
        <button type="submit" :disabled="isLoading || !code" class="verify-btn main-btn">
          {{ isLoading ? t('identity.email.verifying') : t('identity.email.verify') }}
        </button>
        <button type="button" class="reset-btn link-btn" @click="resetForm" :disabled="isLoading">
          {{ t('identity.email.changeEmail') }}
        </button>
      </div>

      <div v-if="error" class="error-msg">{{ error }}</div>
      <div class="actions">
        <slot name="actions">
          <button type="button" class="cancel-btn" @click="$emit('close')" :disabled="isLoading">
            {{ t('common.cancel') }}
          </button>
        </slot>
      </div>
    </form>
  </div>
</template>

<script setup>
  import { ref, computed } from 'vue';
  import { useI18n } from 'vue-i18n';
  import axios from '@/api/axios';
  import { useAuthContext } from '@/composables/useAuth';
  import { getPrivacyDocsUrl } from '@/constants/publishedDocs';

  const { t } = useI18n();
  const privacyDocsUrl = getPrivacyDocsUrl();
  const emit = defineEmits(['close', 'success']);
  const { checkAuth } = useAuthContext();

  const email = ref('');
  const code = ref('');
  const error = ref('');
  const consentError = ref('');
  const privacyAccepted = ref(false);
  const isLoading = ref(false);
  /** 'email' | 'code' */
  const step = ref('email');

  const isValidEmail = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value));

  const onSubmit = () => {
    if (step.value === 'code') return verifyCode();
    return requestCode();
  };

  const requestCode = async () => {
    if (step.value === 'email' && !privacyAccepted.value) {
      consentError.value = t('auth.consent.required');
      return;
    }
    consentError.value = '';
    try {
      isLoading.value = true;
      error.value = '';
      const response = await axios.post('/auth/email/request', {
        email: email.value,
        privacyAccepted: true,
      });
      if (response.data?.status === 'code_sent' || response.data?.success) {
        step.value = 'code';
      } else {
        error.value = response.data?.error || t('identity.email.sendCodeError');
      }
    } catch (err) {
      const code = err.response?.data?.code;
      error.value =
        code === 'EMAIL_UNKNOWN'
          ? t('identity.email.invalidEmail')
          : err.response?.data?.error || t('identity.email.sendCodeError');
    } finally {
      isLoading.value = false;
    }
  };

  const verifyCode = async () => {
    try {
      isLoading.value = true;
      error.value = '';
      const response = await axios.post('/auth/email/verify-code', {
        code: code.value,
      });
      if (response.data.success) {
        emit('success');
        await checkAuth();
      } else {
        error.value = response.data.error || t('identity.email.invalidCode');
      }
    } catch (err) {
      error.value = err.response?.data?.error || t('identity.email.verifyCodeError');
    } finally {
      isLoading.value = false;
    }
  };

  const resetForm = () => {
    email.value = '';
    code.value = '';
    error.value = '';
    step.value = 'email';
  };
</script>

<style scoped>
.email-connection {
  width: 100%;
  display: flex;
  justify-content: center;
}
.email-form-panel {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 1.2rem;
  margin: 0;
  padding: 0;
  background: none;
  border-radius: 0;
  box-shadow: none;
}
.form-label {
  font-size: 1rem;
  color: var(--color-primary, #2e7d32);
  margin-bottom: 0.3rem;
  font-weight: 500;
}
.form-hint {
  font-size: 0.95rem;
  color: var(--color-grey, #888);
  margin-bottom: 0.5rem;
  margin-top: -0.3rem;
}
.email-input, .code-input {
  border: 1px solid var(--color-grey, #ccc);
  border-radius: 4px;
  padding: 0 1rem;
  font-size: 1rem;
  margin-bottom: 0.7rem;
  outline: none;
  width: 100%;
  height: 44px;
  box-shadow: none;
  transition: none;
}
.email-input:focus, .code-input:focus {
  border-color: var(--color-primary, #2e7d32);
}
.email-btn, .verify-btn, .main-btn, .cancel-btn {
  width: 100%;
  height: 44px;
  background: var(--color-primary, #2e7d32);
  color: #fff;
  border: none;
  border-radius: 4px;
  font-size: 1.05rem;
  cursor: pointer;
  margin-bottom: 0.5rem;
  font-weight: 500;
  box-shadow: none;
  transition: none;
}
.email-btn:disabled, .verify-btn:disabled, .main-btn:disabled {
  background: var(--color-grey-light, #e0e0e0);
  color: #aaa;
  cursor: not-allowed;
}
.reset-btn.link-btn {
  background: none;
  border: none;
  color: var(--color-primary, #2e7d32);
  text-decoration: underline;
  cursor: pointer;
  font-size: 0.95rem;
  margin-top: 0.2rem;
  margin-bottom: 0.5rem;
  width: 100%;
  height: 44px;
  text-align: left;
  padding-left: 0;
}
.reset-btn.link-btn:disabled {
  color: #aaa;
  cursor: not-allowed;
}
.error-msg {
  color: #d32f2f;
  font-size: 1.05rem;
  margin-top: 0.2rem;
  margin-bottom: 0.2rem;
  text-align: left;
  font-weight: 500;
}
.email-consent {
  display: flex;
  flex-direction: row;
  justify-content: flex-start;
  align-items: flex-start;
  gap: 0.5rem;
  width: 100%;
  box-sizing: border-box;
  font-size: 0.9rem;
  line-height: 1.35;
  margin: 0.35rem 0 0.5rem;
  text-align: left;
}
.email-consent input[type="checkbox"] {
  width: 1rem;
  height: 1rem;
  min-width: 1rem;
  max-width: 1rem;
  margin: 0.15rem 0 0;
  flex-shrink: 0;
  accent-color: var(--color-primary, #2e7d32);
}
.email-consent span {
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
}
.email-consent a {
  color: inherit;
}
.success-msg {
  color: var(--color-primary, #2e7d32);
  font-size: 1.05rem;
  font-weight: 500;
}
.verification-info {
  margin-bottom: 0.7rem;
}
.actions {
  display: flex;
  justify-content: flex-start;
  align-items: center;
  width: 100%;
  margin-top: 0.5rem;
}
.cancel-btn {
  background: var(--color-grey-light, #e0e0e0);
  color: var(--color-dark, #222);
  border: none;
  border-radius: 4px;
  font-size: 1rem;
  font-weight: 400;
  margin-bottom: 0;
  margin-top: 0.2rem;
  box-shadow: none;
  transition: none;
}
.cancel-btn:hover {
  background: var(--color-grey, #bdbdbd);
}

@media (max-width: 768px) {
  .email-connection,
  .email-form-panel {
    max-width: 100%;
    box-sizing: border-box;
  }
  .email-input,
  .code-input,
  .email-btn,
  .verify-btn,
  .main-btn {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
  }
  .email-btn,
  .verify-btn,
  .main-btn {
    height: var(--button-height-mobile);
  }
}
</style>
