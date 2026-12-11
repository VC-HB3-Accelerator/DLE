/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

import { ref, onMounted, onUnmounted } from 'vue';
import websocketServiceModule from '../services/websocketService';

const { websocketService } = websocketServiceModule;

export function useTagsWebSocket() {
  const tagsUpdateCallbacks = ref([]);
  const isSubscribed = ref(false);

  function onTagsUpdate(callback) {
    // Проверяем, не зарегистрирован ли уже этот колбэк
    if (!tagsUpdateCallbacks.value.includes(callback)) {
      tagsUpdateCallbacks.value.push(callback);
    }

    // Возвращаем функцию для отписки
    return () => {
      const index = tagsUpdateCallbacks.value.indexOf(callback);
      if (index > -1) {
        tagsUpdateCallbacks.value.splice(index, 1);
      }
    };
  }

  function handleTagsUpdate(data) {
    // Вызываем все зарегистрированные колбэки
    tagsUpdateCallbacks.value.forEach((callback, index) => {
      try {
        callback(data);
      } catch (error) {
        console.error('🏷️ [useTagsWebSocket] Ошибка в колбэке #', index, ':', error);
      }
    });
  }

  onMounted(() => {
    // Проверяем, не подписаны ли уже
    if (isSubscribed.value) return;
    websocketService.on('tags-updated', handleTagsUpdate);
    isSubscribed.value = true;
  });

  onUnmounted(() => {
    if (isSubscribed.value) {
      websocketService.off('tags-updated', handleTagsUpdate);
      isSubscribed.value = false;
    }
    // Очищаем все колбэки
    tagsUpdateCallbacks.value = [];
  });

  return {
    onTagsUpdate
  };
}
