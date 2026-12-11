/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * iCalendar (.ics) для писем о подтверждённом звонке (Google / Outlook / Zoom).
 */

function pad(n) {
  return String(n).padStart(2, '0');
}

/** UTC → YYYYMMDDTHHMMSSZ */
function toIcsUtc(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line) {
  const s = String(line);
  if (s.length <= 75) return s;
  const parts = [];
  let rest = s;
  parts.push(rest.slice(0, 75));
  rest = rest.slice(75);
  while (rest.length) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  return parts.join('\r\n');
}

/**
 * @param {object} session — conference_sessions row / mapped
 * @param {{ joinUrl?: string|null, durationMinutes?: number, organizerEmail?: string|null }} [opts]
 * @returns {string|null} ICS body or null if no scheduled_at
 */
function buildConferenceIcs(session, opts = {}) {
  const start = session?.scheduled_at ? new Date(session.scheduled_at) : null;
  if (!start || Number.isNaN(start.getTime())) return null;

  const minutes = Math.min(Math.max(Number(opts.durationMinutes) || 30, 10), 180);
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  const dtStart = toIcsUtc(start);
  const dtEnd = toIcsUtc(end);
  const dtStamp = toIcsUtc(new Date());
  if (!dtStart || !dtEnd || !dtStamp) return null;

  const id = Number(session.id) || 0;
  const title = session.title || `Звонок #${id}`;
  const joinUrl = opts.joinUrl ? String(opts.joinUrl) : '';
  const descParts = [];
  if (joinUrl) descParts.push(`Подключение: ${joinUrl}`);
  descParts.push('Мероприятие из b2-b4.com');
  const description = descParts.join('\n');

  const uid = `conference-${id}@b2-b4.com`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//b2-b4.com//Conference//RU',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
  ];
  if (joinUrl) {
    lines.push(`URL:${joinUrl}`);
  }
  if (opts.organizerEmail) {
    lines.push(`ORGANIZER:mailto:${String(opts.organizerEmail).trim()}`);
  }
  lines.push(
    'STATUS:CONFIRMED',
    'SEQUENCE:0',
    'END:VEVENT',
    'END:VCALENDAR'
  );

  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

/**
 * Вложение для nodemailer / EmailBot.sendEmail
 */
function buildConferenceIcsAttachment(session, opts = {}) {
  const content = buildConferenceIcs(session, opts);
  if (!content) return null;
  const id = Number(session.id) || 'call';
  return {
    filename: `conference-${id}.ics`,
    content,
    contentType: 'text/calendar; charset=utf-8; method=REQUEST',
    contentDisposition: 'attachment'
  };
}

module.exports = {
  buildConferenceIcs,
  buildConferenceIcsAttachment,
  toIcsUtc
};
