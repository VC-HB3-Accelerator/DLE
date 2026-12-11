/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Интервалы фоновых джоб: истечение сроков объявлений.
 */

/** Истечение сроков объявлений — лёгкие батчи. */
const EXPIRE_INTERVAL_MS = Math.max(
  Number(process.env.LISTING_EXPIRE_INTERVAL_MS) || 15 * 60 * 1000,
  60 * 1000
);

module.exports = {
  EXPIRE_INTERVAL_MS,
};
