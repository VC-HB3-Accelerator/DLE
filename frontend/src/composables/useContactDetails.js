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

import { ref, watch, inject, provide, computed } from 'vue';
import { useRoute } from 'vue-router';
import contactsService from '@/services/contactsService.js';

export const CONTACT_DETAILS_KEY = Symbol('contactDetails');

function createEmptyContact() {
  return {
    id: null,
    name: '',
    email: '',
    telegram: '',
    wallet: '',
    preferred_language: [],
    is_blocked: false,
    created_at: null,
  };
}

/** Гость после консультации по объявлению: карточка без GET /users (requireAuth). */
function createListingAskStub(id) {
  const n = Number(id);
  return {
    id: Number.isInteger(n) && n > 0 ? n : id,
    name: '',
    email: '',
    telegram: '',
    wallet: '',
    preferred_language: [],
    is_blocked: false,
    created_at: null,
    _listingAskStub: true,
  };
}

export function provideContactDetails(userId) {
  const route = useRoute();
  const contact = ref(null);
  const isLoading = ref(true);
  const isCreateMode = computed(() => userId.value === 'new');

  async function reloadContact() {
    if (!userId.value) {
      contact.value = null;
      isLoading.value = false;
      return;
    }

    if (isCreateMode.value) {
      contact.value = createEmptyContact();
      isLoading.value = false;
      return;
    }

    // Фоновое обновление того же контакта не должно размонтировать дочерние вкладки
    // (иначе теряются открытые формы, например ввод кода email).
    const isBackgroundReload = contact.value?.id != null
      && String(contact.value.id) === String(userId.value);
    if (!isBackgroundReload) {
      isLoading.value = true;
    }
    try {
      contact.value = await contactsService.getContactById(userId.value);
    } catch (error) {
      const listingAsk = String(route.query?.listingAsk || '').trim();
      if (listingAsk) {
        contact.value = createListingAskStub(userId.value);
      } else if (!isBackgroundReload || error?.response?.status === 404) {
        contact.value = null;
      }
    } finally {
      isLoading.value = false;
    }
  }

  watch(userId, reloadContact, { immediate: true });

  const context = {
    userId,
    contact,
    isLoading,
    isCreateMode,
    reloadContact,
  };

  provide(CONTACT_DETAILS_KEY, context);
  return context;
}

export function useContactDetailsContext() {
  const context = inject(CONTACT_DETAILS_KEY);
  if (!context) {
    throw new Error('useContactDetailsContext must be used within ContactDetailsLayout');
  }
  return context;
}
