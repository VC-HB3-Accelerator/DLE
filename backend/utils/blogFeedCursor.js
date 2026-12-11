const CURSOR_VERSION = 1;
const CURSOR_MAX_LENGTH = 2048;

function cursorError() {
  return Object.assign(new Error('Некорректный указатель страницы ленты'), {
    status: 400,
    expose: true,
  });
}

function encodeBlogFeedCursor(value) {
  return Buffer.from(JSON.stringify({ v: CURSOR_VERSION, ...value }), 'utf8').toString('base64url');
}

function decodeBlogFeedCursor(raw) {
  if (raw === 'start') return null;
  if (typeof raw !== 'string' || !raw || raw.length > CURSOR_MAX_LENGTH) throw cursorError();

  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const validKey = parsed.k == null || (
      typeof parsed.k === 'object'
      && (parsed.k.m == null || /^-?\d+$/.test(String(parsed.k.m)))
      && typeof parsed.k.t === 'string'
      && Number.isFinite(Date.parse(parsed.k.t))
      && Number.isInteger(parsed.k.o)
      && Number.isInteger(parsed.k.i)
      && parsed.k.i > 0
    );
    if (
      parsed.v !== CURSOR_VERSION
      || typeof parsed.s !== 'string'
      || !Number.isInteger(parsed.p)
      || parsed.p < 0
      || !Number.isInteger(parsed.n)
      || parsed.n < 0
      || !validKey
    ) {
      throw cursorError();
    }
    return parsed;
  } catch (error) {
    if (error?.expose) throw error;
    throw cursorError();
  }
}

/**
 * Свежесть размещения. TZ §3.4: после бэкфилла show_in_blog всегда с listing_fresh_at
 * (= created_at или NOW() при публикации). Индекс — по колонке, не по COALESCE(timestamptz).
 */
const BLOG_FEED_FRESH_AT_SQL = 'p.listing_fresh_at';

function buildBlogFeedKeyset({ key, metricSql, oldestFirst, params }) {
  if (!key) return '';

  const dateSql = BLOG_FEED_FRESH_AT_SQL;
  const orderSql = 'COALESCE(p.order_index, 0)';
  const idSql = 'p.id';
  let metricPlaceholder = null;
  if (metricSql) {
    params.push(String(key.m));
    metricPlaceholder = `$${params.length}`;
  }
  params.push(key.t);
  const datePlaceholder = `$${params.length}`;
  params.push(key.o);
  const orderPlaceholder = `$${params.length}`;
  params.push(key.i);
  const idPlaceholder = `$${params.length}`;

  if (oldestFirst) {
    return `((${dateSql}, ${orderSql}, ${idSql}) > (${datePlaceholder}::timestamptz, ${orderPlaceholder}::int, ${idPlaceholder}::int))`;
  }

  const descendingSql = `${dateSql}, -${orderSql}, ${idSql}`;
  const descendingValues = `${datePlaceholder}::timestamptz, (-${orderPlaceholder}::int), ${idPlaceholder}::int`;
  if (!metricSql) return `((${descendingSql}) < (${descendingValues}))`;
  return `((${metricSql}, ${descendingSql}) < (${metricPlaceholder}::bigint, ${descendingValues}))`;
}

function rowToBlogFeedKey(row, metricSql) {
  const createdAt = row.sort_created_at instanceof Date
    ? row.sort_created_at.toISOString()
    : String(row.sort_created_at);
  return {
    m: metricSql ? String(row.sort_metric) : null,
    t: createdAt,
    o: Number(row.sort_order) || 0,
    i: Number(row.id),
  };
}

module.exports = {
  BLOG_FEED_FRESH_AT_SQL,
  buildBlogFeedKeyset,
  decodeBlogFeedCursor,
  encodeBlogFeedCursor,
  rowToBlogFeedKey,
};
