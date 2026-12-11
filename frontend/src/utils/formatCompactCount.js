/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Короткие счётчики лайков/просмотров:
 * 0…999 → число; от 1000 → «1K»…«999K»; от 1_000_000 → «1M».
 */

export function formatCompactCount(value) {
  const n = Math.floor(Number(value) || 0);
  if (n < 1000) return String(Math.max(0, n));
  if (n < 1_000_000) return `${Math.floor(n / 1000)}K`;
  return `${Math.floor(n / 1_000_000)}M`;
}
