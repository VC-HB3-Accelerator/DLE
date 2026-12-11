/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Ссылки на хаб публичных документов с фильтром раздела.
 */

/** Категория юр. документов в admin_pages_simple (нижний регистр). */
export const PRIVACY_SECTION_SLUG = 'политика и согласия';

export const PUBLISHED_DOCS_PATH = '/content/published';

/** Оферта на услуги площадки. */
export const OFFER_SLUG = 'oferta-na-uslugi-b2-b4';

/** /content/published?section=политика%20и%20согласия */
export function getPrivacyDocsUrl() {
  return `${PUBLISHED_DOCS_PATH}?section=${encodeURIComponent(PRIVACY_SECTION_SLUG)}`;
}

/** Slug документа юр. пакета «Согласие на использование файлов cookie» (строится из заголовка). */
export const COOKIE_CONSENT_SLUG = 'soglasie-na-ispol-zovanie-faylov-cookie';

/** /content/published/oferta-na-uslugi-b2-b4 */
export function getOfferUrl() {
  return `${PUBLISHED_DOCS_PATH}/${OFFER_SLUG}`;
}

/** /content/published/soglasie-na-ispol-zovanie-faylov-cookie */
export function getCookieConsentUrl() {
  return `${PUBLISHED_DOCS_PATH}/${COOKIE_CONSENT_SLUG}`;
}
