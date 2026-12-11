/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Режим поля в строке BlogCatalogFilters. Всегда одно из значений — никогда null
 * (после F5 /available может опередить /filters; пустая строка = баг).
 */

export const CATALOG_BAR_FIELD_MODES = Object.freeze({
  CHIPS_PENDING: 'chips-pending',
  CHIPS: 'chips',
  LOADING: 'loading',
  SECTION_PICK: 'section-pick',
  CASCADE: 'cascade',
  SECTION: 'section',
});

/**
 * @param {{
 *   chipsOnly?: boolean,
 *   chipsOnlyPending?: boolean,
 *   loading?: boolean,
 *   filtersReady?: boolean,
 *   availableReady?: boolean,
 *   displaySection?: string,
 *   hasBarFilter?: boolean,
 * }} s
 * @returns {typeof CATALOG_BAR_FIELD_MODES[keyof typeof CATALOG_BAR_FIELD_MODES]}
 */
export function resolveCatalogBarFieldMode(s = {}) {
  if (s.chipsOnly && s.chipsOnlyPending) return CATALOG_BAR_FIELD_MODES.CHIPS_PENDING;
  if (s.chipsOnly) return CATALOG_BAR_FIELD_MODES.CHIPS;
  if (s.loading || !s.filtersReady || !s.availableReady) return CATALOG_BAR_FIELD_MODES.LOADING;
  if (!s.displaySection) return CATALOG_BAR_FIELD_MODES.SECTION_PICK;
  /* Только section в выборе (карусель типов): поле раздела, не «Сделка»/первый шаг каскада. */
  if (s.sectionOnly) return CATALOG_BAR_FIELD_MODES.SECTION;
  if (s.hasBarFilter) return CATALOG_BAR_FIELD_MODES.CASCADE;
  return CATALOG_BAR_FIELD_MODES.SECTION;
}

/**
 * Старая цепочка v-if до фикса F5: могла вернуть null (пустая строка).
 * Только для регрессионного теста.
 */
export function resolveCatalogBarFieldModeLegacyGap(s = {}) {
  if (s.chipsOnly && s.chipsOnlyPending) return CATALOG_BAR_FIELD_MODES.CHIPS_PENDING;
  if (s.chipsOnly) return CATALOG_BAR_FIELD_MODES.CHIPS;
  /* Старый баг: availableReady без filtersReady → ни одной ветки. */
  if ((s.displaySection && s.loading) || !s.availableReady) return CATALOG_BAR_FIELD_MODES.LOADING;
  if (!s.displaySection) return CATALOG_BAR_FIELD_MODES.SECTION_PICK;
  if (s.hasBarFilter && !s.sectionOnly) return CATALOG_BAR_FIELD_MODES.CASCADE;
  if (s.displaySection && s.filtersReady && !s.loading && s.availableReady) {
    return CATALOG_BAR_FIELD_MODES.SECTION;
  }
  return null;
}
