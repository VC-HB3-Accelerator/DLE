/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Срок размещения объявления (listing_term_days): 7 / 30 дней, 0 — бессрочно (только редактор).
 */

export const LISTING_TERM_PERMANENT = 0;
export const DEFAULT_LISTING_TERM_DAYS = 7;
const LISTING_TERM_DAYS = [7, 30];

/** Варианты выпадающего списка; бессрочно — редактору или если уже выставлено редактором. */
export function listingTermOptions(t, { canSetPermanent = false, current } = {}) {
  const options = LISTING_TERM_DAYS.map((days) => ({
    value: days,
    label: t('content.listingTerm.days', { n: days }),
  }));
  if (canSetPermanent || Number(current) === LISTING_TERM_PERMANENT) {
    options.push({ value: LISTING_TERM_PERMANENT, label: t('content.listingTerm.permanent') });
  }
  return options;
}

export function normalizeListingTerm(value) {
  const days = Number(value);
  return days === LISTING_TERM_PERMANENT || LISTING_TERM_DAYS.includes(days)
    ? days
    : DEFAULT_LISTING_TERM_DAYS;
}
