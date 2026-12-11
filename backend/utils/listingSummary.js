/**
 * Текст объявления часто начинается абзацем «{краткое описание}.[ доп. фраза]», а краткое описание уже стоит
 * под заголовком (ТЗ/выполненные/TZ_LEASING_MATCH.ru.md, п. 5). Повтор убираем, доп. фразу оставляем.
 * Копия — frontend/src/utils/listingSummary.js (SPA).
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ENTITIES[k]);
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const norm = (s) => s.replace(/\s+/g, ' ').trim();

function stripSummaryLead(html, summary) {
  const sum = norm(String(summary || '')).replace(/[.\s]+$/, '');
  if (!html || !sum) return html;
  const m = /^\s*<p>([^<]*)<\/p>\s*/i.exec(html);
  if (!m) return html;
  const text = norm(decode(m[1]));
  if (!text.toLowerCase().startsWith(sum.toLowerCase())) return html;
  const tail = text.slice(sum.length);
  // Только целое предложение: «Каток.» — да, «Каток для дорог.» — нет
  if (tail && !/^[.!?…]/.test(tail)) return html;
  const rest = tail.replace(/^[.!?…\s]+/, '');
  return (rest ? `<p>${escape(rest)}</p>` : '') + html.slice(m[0].length);
}

module.exports = { stripSummaryLead };
