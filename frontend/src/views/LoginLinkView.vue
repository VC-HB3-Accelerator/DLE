<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.
  Вход по одноразовой ссылке «Войти и открыть беседу» из письма или Telegram (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 7.1).
  Ссылка тратится POST-запросом отсюда: почтовые сканеры без JavaScript её не тратят.
-->
<template>
  <BaseLayout>
    <div class="login-link">
      <div class="login-link__card" v-loading="loading">
        <h1>{{ t('auth.loginLink.title') }}</h1>
        <p v-if="!error">{{ t('auth.loginLink.working') }}</p>
        <template v-else>
          <el-alert type="error" :closable="false" show-icon>
            <template #title>{{ error }}</template>
          </el-alert>
          <el-button class="login-link__btn" type="primary" @click="login">{{ t('auth.loginLink.login') }}</el-button>
        </template>
      </div>
    </div>
  </BaseLayout>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import BaseLayout from '@/components/BaseLayout.vue';
import api from '@/api/axios';
import { useAuthContext } from '@/composables/useAuth';
import eventBus from '@/utils/eventBus';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { updateAuth } = useAuthContext();

const loading = ref(true);
const error = ref('');

function login() {
  eventBus.emit('open-auth-sidebar', { method: 'email' });
}

function takeTokenAndClearAddressBar() {
  const hashToken = new URLSearchParams(window.location.hash.slice(1)).get('token');
  const token = String(hashToken || route.query.token || '').trim();
  const cleanQuery = new URLSearchParams(window.location.search);
  cleanQuery.delete('token');
  const query = cleanQuery.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}`
  );
  return token;
}

onMounted(async () => {
  const token = takeTokenAndClearAddressBar();
  try {
    if (!token) throw new Error(t('auth.loginLink.error'));
    const { data } = await api.post('/auth/login-link/consume', { token }, { withCredentials: true });
    await updateAuth({
      authenticated: true,
      authType: data.authType,
      userId: data.userId,
      email: data.email || null,
      userAccessLevel: data.userAccessLevel,
    });
    await router.replace(data.redirect || { name: 'personal-messages' });
  } catch (e) {
    error.value = e?.response?.data?.error || e?.message || t('auth.loginLink.error');
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.login-link {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  padding: 24px;
  box-sizing: border-box;
}

.login-link__card {
  width: 100%;
  max-width: 420px;
  text-align: center;
}

.login-link__card h1 {
  margin: 0 0 10px;
  font-size: 1.35rem;
}

.login-link__card p {
  margin: 0 0 16px;
  color: var(--color-grey, #606266);
}

.login-link__btn {
  margin-top: 16px;
}
</style>
