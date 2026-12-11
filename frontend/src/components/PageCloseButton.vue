<!--
  Copyright (c) 2024-2026 Тарабанов Александр Викторович
  All rights reserved.

  This software is proprietary and confidential.
  Unauthorized copying, modification, or distribution is prohibited.

  For licensing inquiries: info@hb3-accelerator.com
  Website: https://hb3-accelerator.com
  GitHub: https://github.com/VC-HB3-Accelerator
-->

<script setup>
/**
 * Регистрация страницы для стрелки «назад» в PageNavWidget (правый нижний угол).
 * UI не рендерит — кнопка живёт в Header.vue.
 * Стрелка всегда: history.back по SPA, иначе главная (см. usePageClose).
 */
import { watch, onBeforeUnmount } from 'vue';
import { usePageClose } from '@/composables/usePageClose';

const props = defineProps({
  /** Побочные действия перед шагом назад; получает { backPath } */
  beforeClose: {
    type: Function,
    default: null,
  },
  /** Устарело: стрелка не использует (оставлено для совместимости разметки) */
  fallback: {
    type: [String, Object],
    default: '/',
  },
  /** Устарело: стрелка не использует */
  onNavigate: {
    type: Function,
    default: null,
  },
  /** Устарело: стрелка не использует */
  preferBack: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(['close']);
const { registerPageClose } = usePageClose();

let unregister = null;

function syncRegistration() {
  if (unregister) {
    unregister();
    unregister = null;
  }
  unregister = registerPageClose({
    beforeClose: typeof props.beforeClose === 'function' ? props.beforeClose : null,
    onClose: () => emit('close'),
  });
}

watch(
  () => props.beforeClose,
  () => {
    syncRegistration();
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (unregister) {
    unregister();
    unregister = null;
  }
});
</script>

<template>
  <span v-if="false" aria-hidden="true"></span>
</template>
