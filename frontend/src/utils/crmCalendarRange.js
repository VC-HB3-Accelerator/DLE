/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import { partsInZone } from '@/utils/voiceCallCalendar';

const DEFAULT_TZ = 'Europe/Moscow';

function zonedMidnightUtc(year, month, day, timeZone) {
  let utc = Date.UTC(year, month - 1, day, 0, 0, 0);
  const p = partsInZone(new Date(utc), timeZone);
  const got = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
  const wanted = Date.UTC(year, month - 1, day, 0, 0, 0);
  utc += wanted - got;
  return new Date(utc);
}

function addDaysYmd(year, month, day, delta) {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function mondayOnOrBefore(year, month, day) {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const back = dow === 0 ? 6 : dow - 1;
  return addDaysYmd(year, month, day, -back);
}

export function calendarFilterBounds(preset, timeZone = DEFAULT_TZ, now = new Date(), dayDate = null) {
  const tz = timeZone || DEFAULT_TZ;
  if (preset === 'date') {
    if (!dayDate) return null;
    const base = dayDate instanceof Date ? dayDate : new Date(dayDate);
    if (Number.isNaN(base.getTime())) return null;
    const p = partsInZone(base, tz);
    const from = zonedMidnightUtc(p.year, p.month, p.day, tz);
    const n = addDaysYmd(p.year, p.month, p.day, 1);
    const to = zonedMidnightUtc(n.year, n.month, n.day, tz);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  const p = partsInZone(now, tz);
  if (preset === 'today') {
    const from = zonedMidnightUtc(p.year, p.month, p.day, tz);
    const n = addDaysYmd(p.year, p.month, p.day, 1);
    const to = zonedMidnightUtc(n.year, n.month, n.day, tz);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  if (preset === 'week') {
    const mon = mondayOnOrBefore(p.year, p.month, p.day);
    const from = zonedMidnightUtc(mon.year, mon.month, mon.day, tz);
    const end = addDaysYmd(mon.year, mon.month, mon.day, 7);
    const to = zonedMidnightUtc(end.year, end.month, end.day, tz);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  if (preset === 'month') {
    const from = zonedMidnightUtc(p.year, p.month, 1, tz);
    const nextMonth = p.month === 12 ? { year: p.year + 1, month: 1 } : { year: p.year, month: p.month + 1 };
    const to = zonedMidnightUtc(nextMonth.year, nextMonth.month, 1, tz);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  return null;
}
