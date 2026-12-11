/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Хвост карусели объявлений: слайды about-карточек с listing_carousel_tail.
 * Один запрос на вкладку — общий кэш для ленты, страницы и превью.
 */

import { ref } from 'vue';
import pagesService from '../services/pagesService';

const listingTailSlides = ref([]);
let inflight = null;
let loaded = false;

export function useListingCarouselTail() {
  async function ensureTail() {
    if (loaded) return listingTailSlides.value;
    if (inflight) return inflight;
    inflight = pagesService.getListingCarouselTail()
      .then((list) => {
        listingTailSlides.value = Array.isArray(list) ? list : [];
        loaded = true;
        return listingTailSlides.value;
      })
      .catch((e) => {
        console.warn('[listingCarouselTail]', e?.message || e);
        listingTailSlides.value = [];
        return listingTailSlides.value;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  return { listingTailSlides, ensureTail };
}
