/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  catalogSelectionFromRoute,
  catalogSelectionToQuery,
  replaceRouteCatalogQuery,
} from '@/services/catalogFiltersService';

/** Фильтры ленты на вспомогательных страницах (/drafts, /my-subscriptions): смена → переход на ленту. */
export function useBlogListingsCatalogNav() {
  const route = useRoute();
  const router = useRouter();
  const catalogFacets = ref(catalogSelectionFromRoute(route));

  function syncFacetsFromRoute() {
    const facets = catalogSelectionFromRoute(route);
    catalogFacets.value = facets;
    replaceRouteCatalogQuery(router, route, facets);
  }

  watch(
    () => route.query,
    () => {
      syncFacetsFromRoute();
    },
    { deep: true }
  );

  syncFacetsFromRoute();

  function onCatalogFacetsChange(next) {
    router.push({ name: 'blog', query: catalogSelectionToQuery(next) });
  }

  return { catalogFacets, onCatalogFacetsChange };
}
