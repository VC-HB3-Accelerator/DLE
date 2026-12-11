/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Информационные разделы (как backend/constants/infoSections.js): страницы-карточки со слайдами,
 * ведут только редакторы; в общую ленту и счётчики не попадают.
 */

export const ABOUT_SECTION = 'about';

export const INFO_SECTION_SLUGS = Object.freeze([ABOUT_SECTION]);

export const isInfoSection = (slug) => INFO_SECTION_SLUGS.includes(String(slug || ''));

/** Слайды страницы из settings.info_slides (строка ленты отдаёт их полем info_slides). */
export function infoSlidesOf(page) {
  let settings = page?.settings;
  if (typeof settings === 'string') {
    try {
      settings = JSON.parse(settings);
    } catch {
      settings = null;
    }
  }
  const slides = page?.info_slides || settings?.info_slides;
  return Array.isArray(slides) ? slides.filter((slide) => slide?.type) : [];
}
