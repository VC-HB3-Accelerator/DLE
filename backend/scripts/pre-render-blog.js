/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 * 
 * This software is proprietary and confidential.
 * Unauthorized copying, modification, or distribution is prohibited.
 * 
 * For licensing inquiries: info@hb3-accelerator.com
 * Website: https://hb3-accelerator.com
 * GitHub: https://github.com/VC-HB3-Accelerator
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { initDbPool, getQuery } = require('../db');
const { extractCoverFromHtml, buildCoverHtml, resolveSocialPreviewImage, resolveSocialPreviewVideo, parsePageSeo } = require('../utils/blogCoverUtils');
const { ensureOgShareJpeg, ensureDefaultOgShareJpeg } = require('../utils/ogSharePoster');
const { sanitizeCmsHtml, jsonLdString } = require('../utils/sanitizeCmsHtml');
const { getNotice } = require('../services/sidebarNoticeService');

// URL бэкенда для запроса статей (тот же контейнер)
const BACKEND_API_URL = process.env.BACKEND_API_URL || 'http://localhost:8000';

// Конфигурация
// В Docker используем имя контейнера, локально - localhost
const BASE_URL = process.env.PRERENDER_BASE_URL || 
                 process.env.FRONTEND_URL || 
                 (process.env.NODE_ENV === 'production' ? 'http://dapp-frontend:5173' : 'http://localhost:5173');
const OUTPUT_DIR = process.env.PRERENDER_OUTPUT_DIR || 
                   (process.env.NODE_ENV === 'production' 
                     ? '/app/frontend_dist/blog' 
                     : path.join(__dirname, '../../frontend/dist/blog'));
const PUBLISHED_OUTPUT_DIR = process.env.PRERENDER_PUBLISHED_OUTPUT_DIR ||
                   (process.env.NODE_ENV === 'production'
                     ? '/app/frontend_dist/content/published'
                     : path.join(__dirname, '../../frontend/dist/content/published'));

// Путь к шаблону index.html фронтенда (для app-shell)
const FRONTEND_INDEX_HTML = process.env.PRERENDER_INDEX_TEMPLATE || 
                            (process.env.NODE_ENV === 'production'
                              ? '/app/frontend_dist/index.html'
                              : path.join(__dirname, '../../frontend/dist/index.html'));
const TIMEOUT = 30000; // 30 секунд на загрузку страницы

/**
 * Загружает app-shell (index.html) по URL, если локальный файл недоступен (например на VDS нет frontend/dist).
 */
function fetchAppShellFromUrl(urlString) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlString);
    } catch (e) {
      reject(new Error('Неверный URL для app-shell: ' + urlString));
      return;
    }
    const mod = url.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      fn();
    };
    const req = mod.request(url, { method: 'GET' }, (res) => {
      if (res.statusCode !== 200) {
        finish(() => reject(new Error(`HTTP ${res.statusCode}`)));
        res.resume();
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        finish(() => {
          try {
            resolve(Buffer.concat(chunks).toString('utf8'));
          } catch (e) {
            reject(e);
          }
        });
      });
    });
    req.on('error', (err) => finish(() => reject(err)));
    // Wall-clock: TLS/hairpin к своему HTTPS с VDS иначе крутит CPU без req timeout.
    const timer = setTimeout(() => {
      req.destroy();
      finish(() => reject(new Error('Timeout')));
    }, 8000);
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

/**
 * App-shell: сначала свежий файл (после выгрузки dist), URL — запасной.
 * Иначе docker exec ходит на https://домен с этого же VDS и может зависнуть.
 */
async function getAppShellTemplate() {
  try {
    const html = fs.readFileSync(FRONTEND_INDEX_HTML, 'utf8');
    if (html && html.includes('<div id="app')) {
      console.log('[pre-render] App-shell взят из файла:', FRONTEND_INDEX_HTML);
      return html;
    }
  } catch (e) {
    console.warn('[pre-render] Нет файла app-shell:', FRONTEND_INDEX_HTML, e.message);
  }

  const baseUrl = process.env.PRERENDER_BASE_URL || BASE_URL;
  if (baseUrl && (baseUrl.startsWith('http://') || baseUrl.startsWith('https://'))) {
    const shellUrl = baseUrl.replace(/\/$/, '') + '/';
    try {
      const html = await fetchAppShellFromUrl(shellUrl);
      if (html && html.includes('<div id="app')) {
        console.log('[pre-render] App-shell загружен по URL:', shellUrl);
        return normalizeAppShell(html);
      }
    } catch (err) {
      console.warn('[pre-render] Не удалось загрузить app-shell по URL:', err.message);
    }
  }
  return null;
}

/**
 * Нормализует app-shell:
 * - очищает #app от уже отрендеренного контента (если он есть),
 * - чтобы при пререндере не утащить случайный error-state в итоговый HTML.
 */
function normalizeAppShell(html) {
  if (!html || typeof html !== 'string') return html;

  // Скрипт шапки перезаписывает og:image на /og-default.png — для статьи это ломает превью.
  html = html.replace(
    /<script>\s*\(function \(\) \{[\s\S]*?fetch\(['"]\/api\/settings\/sidebar-notice['"]\)[\s\S]*?<\/script>\s*/i,
    '\n'
  );

  // Оставляем пустой корневой контейнер приложения перед </body>.
  const appWithBodyRegex = /<div id="app"[^>]*>[\s\S]*<\/div>\s*<\/body>/i;
  if (appWithBodyRegex.test(html)) {
    return html.replace(appWithBodyRegex, '<div id="app"></div>\n</body>');
  }

  return html;
}

/**
 * Вставляет SEO-теги и контент в app-shell
 */
function ogImageMetaTags({ ogImage, ogImageType, ogImageWidth, ogImageHeight }) {
  if (!ogImage) return '';
  const url = escapeHtml(ogImage);
  let tags = `\n  <meta property="og:image" content="${url}">\n  <meta property="og:image:secure_url" content="${url}">`;
  if (ogImageType) tags += `\n  <meta property="og:image:type" content="${escapeHtml(ogImageType)}">`;
  if (ogImageWidth) tags += `\n  <meta property="og:image:width" content="${escapeHtml(String(ogImageWidth))}">`;
  if (ogImageHeight) tags += `\n  <meta property="og:image:height" content="${escapeHtml(String(ogImageHeight))}">`;
  return tags;
}

function applySeoToAppShell(template, seo) {
  const {
    canonical,
    title,
    description = '',
    ogType = 'website',
    ogImage = '',
    ogImageType = '',
    ogImageWidth = '',
    ogImageHeight = '',
    ogVideo = '',
    ogVideoType = 'video/mp4',
    ogSiteName = '',
    bodyHtml = '',
    jsonLd = null,
    robots = 'index, follow',
  } = seo;

  if (!template || typeof template !== 'string' || !template.includes('<div id="app')) {
    return null;
  }

  let html = normalizeAppShell(template);
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);

  if (html.match(/<meta\s+name=["']description["'][^>]*>/i)) {
    html = html.replace(
      /<meta\s+name=["']description["'][^>]*>/i,
      `<meta name="description" content="${safeDescription}">`
    );
  } else {
    html = html.replace(/<\/head>/i, `  <meta name="description" content="${safeDescription}">\n</head>`);
  }

  html = html
    .replace(/<link\s+rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:url["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:title["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:description["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:type["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:site_name["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:image(?::[a-z_]+)?["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:video(?::[a-z_]+)?["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']twitter:card["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']twitter:title["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']twitter:description["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']twitter:image["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']robots["'][^>]*>\s*/gi, '')
    .replace(/<script\s+type=["']application\/ld\+json["'][\s\S]*?<\/script>\s*/gi, '');

  const jsonLdBlock = jsonLd
    ? `\n  <script type="application/ld+json">${jsonLdString(jsonLd)}</script>`
    : '';

  const ogImageTag = ogImageMetaTags({ ogImage, ogImageType, ogImageWidth, ogImageHeight });
  const ogVideoTag = ogVideo
    ? `\n  <meta property="og:video" content="${escapeHtml(ogVideo)}">\n  <meta property="og:video:type" content="${escapeHtml(ogVideoType || 'video/mp4')}">`
    : '';
  const twitterImageTag = ogImage
    ? `\n  <meta name="twitter:image" content="${escapeHtml(ogImage)}">`
    : '';
  const siteNameTag = ogSiteName
    ? `\n  <meta property="og:site_name" content="${escapeHtml(ogSiteName)}">`
    : '';

  const ogBlock = `
  <link rel="canonical" href="${canonical}">
  <meta property="og:title" content="${safeTitle}">
  <meta property="og:description" content="${safeDescription}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:type" content="${ogType}">${siteNameTag}${ogImageTag}${ogVideoTag}
  <meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">
  <meta name="twitter:title" content="${safeTitle}">
  <meta name="twitter:description" content="${safeDescription}">${twitterImageTag}
  <meta name="robots" content="${escapeHtml(robots)}">`;

  // OG сразу после charset: краулеры часто не читают теги после большого <script>.
  if (/<meta\s+charset=/i.test(html)) {
    html = html.replace(/(<meta\s+charset=["'][^"']+["']\s*\/?>)/i, `$1${ogBlock}`);
  } else if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (m) => `${m}${ogBlock}`);
  } else {
    html = html.replace(/<\/head>/i, `${ogBlock}\n</head>`);
  }
  if (jsonLdBlock) {
    html = html.replace(/<\/head>/i, `${jsonLdBlock}\n</head>`);
  }

  const appWithBodyRegex = /<div id="app"[^>]*>[\s\S]*<\/div>\s*<\/body>/i;
  if (appWithBodyRegex.test(html)) {
    html = html.replace(appWithBodyRegex, `<div id="app">${bodyHtml}</div>\n</body>`);
  } else if (html.includes('<div id="app"></div>')) {
    html = html.replace('<div id="app"></div>', `<div id="app">${bodyHtml}</div>`);
  }

  return html;
}

/**
 * Создает директорию если её нет
 */
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Ожидает загрузки контента на странице
 */
async function waitForContent(page, selector, timeout = TIMEOUT) {
  try {
    await page.waitForSelector(selector, { timeout });
    // Дополнительная задержка для полной загрузки контента и рендера (API + Vue)
    await new Promise(resolve => setTimeout(resolve, 5000));
  } catch (error) {
    console.warn(`[pre-render] Селектор ${selector} не найден, продолжаем...`);
    // Всё равно даём время на подгрузку (API может быть медленнее)
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
}

/**
 * Рендерит страницу и возвращает HTML
 */
async function renderPage(browser, url, options = {}) {
  if (!browser) {
    throw new Error('Браузер не инициализирован');
  }
  
  const page = await browser.newPage();
  
  try {
    // Устанавливаем viewport
    await page.setViewport({ width: 1920, height: 1080 });
    
    // Устанавливаем таймауты
    page.setDefaultNavigationTimeout(TIMEOUT);
    page.setDefaultTimeout(TIMEOUT);
    
    // Для статей: ждём ответ API /api/pages/blog/ перед снимком
    let waitApiPromise = null;
    if (options.waitForApiPattern) {
      waitApiPromise = page.waitForResponse(
        (response) => {
          const ok = response.url().includes(options.waitForApiPattern) && response.status() === 200;
          if (ok) console.log(`[pre-render] Получен ответ API: ${response.url().split('?')[0]}`);
          return ok;
        },
        { timeout: TIMEOUT }
      ).catch((err) => {
        console.warn('[pre-render] Ожидание API истекло или ошибка:', err.message);
        return null;
      });
    }
    
    // Переходим на страницу
    console.log(`[pre-render] Загрузка: ${url}`);
    await page.goto(url, { 
      waitUntil: 'domcontentloaded',
      timeout: TIMEOUT 
    });
    
    // Дождаться ответа API (если задано), затем дать время на рендер Vue
    if (waitApiPromise) {
      await waitApiPromise;
      await new Promise(resolve => setTimeout(resolve, 6000));
    }
    
    // Ждем появления контента по селектору (долгая пауза на случай медленного API)
    if (options.waitForSelector) {
      await waitForContent(page, options.waitForSelector, 45000);
    }
    
    // Получаем HTML
    const html = await page.content();
    
    if (!html || html.trim().length === 0) {
      throw new Error('Получен пустой HTML');
    }
    
    // Оптимизируем HTML: удаляем скрипты, которые не нужны для SEO
    const optimizedHtml = optimizeHtml(html, url);
    
    return optimizedHtml;
  } catch (error) {
    console.error(`[pre-render] Ошибка при рендеринге ${url}:`, error.message);
    throw error;
  } finally {
    try {
      await page.close();
    } catch (closeError) {
      console.warn(`[pre-render] Ошибка при закрытии страницы: ${closeError.message}`);
    }
  }
}

/**
 * Оптимизирует HTML для статического контента
 */
function optimizeHtml(html, url) {
  // Удаляем скрипты, которые выполняются только на клиенте
  // Но оставляем мета-теги и структуру
  let optimized = html;
  
  // Удаляем inline скрипты, которые не нужны для SEO
  optimized = optimized.replace(/<script[^>]*>(?!.*application\/ld\+json)[\s\S]*?<\/script>/gi, '');
  
  // Оставляем JSON-LD разметку
  optimized = optimized.replace(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, 
    '<script type="application/ld+json">$1</script>');
  
  // Удаляем WebSocket подключения
  optimized = optimized.replace(/new WebSocket\([^)]+\)/gi, '');
  
  // Удаляем console.log для уменьшения размера
  optimized = optimized.replace(/console\.(log|warn|error)\([^)]*\)/gi, '');
  
  return optimized;
}

/**
 * Экранирует HTML для безопасной вставки в текст/атрибуты
 */
function escapeHtml(s) {
  if (s == null) return '';
  const str = String(s);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatArticleDate(date) {
  if (!date) return '';
  try {
    return new Date(date).toLocaleDateString('ru-RU', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  } catch {
    return String(date).slice(0, 10);
  }
}

function sanitizeFileSlug(slug) {
  return sanitizeSlug(slug);
}

/**
 * Удаляет pre-render HTML для slug (blog + published), включая .bak.
 */
function removeHtmlForSlug(slug) {
  const sanitized = sanitizeFileSlug(slug);
  if (!sanitized) return;

  const dirs = [OUTPUT_DIR, PUBLISHED_OUTPUT_DIR];
  for (const dir of dirs) {
    for (const name of [`${sanitized}.html`, `${sanitized}.html.bak`]) {
      const filePath = path.join(dir, name);
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(`[pre-render] Удалён orphan: ${filePath}`);
        }
      } catch (e) {
        console.warn(`[pre-render] Не удалось удалить ${filePath}:`, e.message);
      }
    }
  }
}

/**
 * Stub HTML для старых slug (алиасы): meta refresh + canonical + noindex.
 */
function buildRedirectStubHtml({ canonicalUrl, targetPath }) {
  const safeCanonical = escapeHtml(canonicalUrl);
  const safeHref = escapeHtml(targetPath);
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Redirect</title>
  <link rel="canonical" href="${safeCanonical}">
  <meta name="robots" content="noindex, follow">
  <meta http-equiv="refresh" content="0;url=${safeHref}">
</head>
<body>
  <p><a href="${safeHref}">Перейти к актуальной странице</a></p>
</body>
</html>`;
}

async function getSlugAliases(pageId = null) {
  try {
    const params = [];
    let sql = `
      SELECT a.slug AS alias_slug, p.slug AS canonical_slug, p.id AS page_id, p.show_in_blog
      FROM admin_page_slug_aliases a
      INNER JOIN admin_pages_simple p ON p.id = a.page_id
      WHERE p.visibility = 'public' AND p.status = 'published'
    `;
    if (pageId) {
      params.push(pageId);
      sql += ` AND a.page_id = $1`;
    }
    const { rows } = await getQuery()(sql, params);
    return rows || [];
  } catch (e) {
    console.warn('[pre-render] Не удалось загрузить slug aliases:', e.message);
    return [];
  }
}

async function writeAliasRedirectStubs({ publicBaseUrl, pageId = null, onlyBlog = null }) {
  const aliases = await getSlugAliases(pageId);
  for (const row of aliases) {
    if (!row.alias_slug || !row.canonical_slug) continue;
    if (row.alias_slug === row.canonical_slug) continue;

    const isBlog = !!row.show_in_blog;
    if (onlyBlog === true && !isBlog) continue;
    if (onlyBlog === false && isBlog) continue;

    const pathPrefix = isBlog ? '/blog' : '/content/published';
    const outputDir = isBlog ? OUTPUT_DIR : PUBLISHED_OUTPUT_DIR;
    const canonicalUrl = `${publicBaseUrl}${pathPrefix}/${encodeURIComponent(row.canonical_slug)}`;
    const targetPath = `${pathPrefix}/${encodeURIComponent(row.canonical_slug)}`;
    const html = buildRedirectStubHtml({ canonicalUrl, targetPath });
    const outPath = path.join(outputDir, `${sanitizeFileSlug(row.alias_slug)}.html`);
    saveHtml(html, outPath, outputDir);
  }
}

/**
 * Собирает HTML страницы статьи с абсолютным canonical
 * @param {string} pathPrefix - /blog или /content/published
 */
async function loadOgSiteName() {
  try {
    const notice = await getNotice();
    const name = String(notice.headerTitle || '').replace(/\s+/g, ' ').trim();
    if (name) return name.slice(0, 80);
    const value = String(notice.domainDescription || '').trim();
    const part = value.split(/\s+[—–-]\s+/)[0].trim();
    return (part || value).slice(0, 80);
  } catch (e) {
    console.warn('[pre-render] site_name:', e.message);
    return '';
  }
}

async function resolveArticleOgImage(article, cover, content, baseUrl, slug) {
  const seoObj = parsePageSeo(article.seo);
  const sourceUrl = resolveSocialPreviewImage({
    seo: seoObj,
    cover,
    content,
    settings: article.settings,
    listingMedia: article.listing_media,
    baseUrl,
  });
  let ogImage = sourceUrl || '';
  let ogImageType = '';
  let ogImageWidth = '';
  let ogImageHeight = '';
  try {
    const poster = await ensureOgShareJpeg({
      sourceUrl,
      slug: sanitizeSlug(slug),
      distRoot: path.dirname(OUTPUT_DIR),
      baseUrl,
    });
    if (poster?.url) {
      ogImage = poster.url;
      ogImageType = poster.type;
      ogImageWidth = poster.width;
      ogImageHeight = poster.height;
    }
  } catch (e) {
    console.warn('[pre-render] OG poster:', e.message);
  }
  return { ogImage, ogImageType, ogImageWidth, ogImageHeight };
}

async function buildArticleHtml(article, baseUrl, appShellTemplate, pathPrefix = '/blog', ogSiteName = '') {
  const slug = (article.slug || '').trim();
  const canonical = `${baseUrl}${pathPrefix}/${encodeURIComponent(slug)}`;
  const title = article.title || 'Статья';
  const description = article.summary || title;
  const content = article.content != null ? await sanitizeCmsHtml(String(article.content)) : '';
  const dateLabel = formatArticleDate(article.created_at);
  const category = article.category ? String(article.category).trim() : '';
  const cover = article.cover_url
    ? { cover_url: article.cover_url, cover_type: article.cover_type || 'image' }
    : extractCoverFromHtml(content);
  const coverUrl = cover.cover_url
    ? (cover.cover_url.startsWith('http') ? cover.cover_url : `${baseUrl}${cover.cover_url.startsWith('/') ? '' : '/'}${cover.cover_url}`)
    : '';
  const coverHtml = coverUrl
    ? buildCoverHtml({ cover_url: coverUrl, cover_type: cover.cover_type }, title, escapeHtml)
    : '';

  const { ogImage, ogImageType, ogImageWidth, ogImageHeight } = await resolveArticleOgImage(
    article,
    cover,
    content,
    baseUrl,
    slug,
  );
  const ogVideoMeta = resolveSocialPreviewVideo({
    cover,
    content,
    settings: article.settings,
    listingMedia: article.listing_media,
    baseUrl
  });
  const ogVideo = ogVideoMeta?.url || '';
  const ogVideoType = ogVideoMeta?.mime || 'video/mp4';

  const metaParts = [];
  if (dateLabel) {
    metaParts.push(`<span class="meta-item">${escapeHtml(dateLabel)}</span>`);
  }
  if (category) {
    metaParts.push(`<span class="meta-item">${escapeHtml(category)}</span>`);
  }
  const metaHtml = metaParts.length
    ? `<div class="page-meta">${metaParts.join('\n')}</div>`
    : '';

  const articleInnerHtml = `
  <article class="docs-content">
    ${coverHtml}
    <header class="page-header">
      <h1 class="page-title">${escapeHtml(title)}</h1>
      ${article.summary ? `<p class="page-summary">${escapeHtml(article.summary)}</p>` : ''}
      ${metaHtml}
    </header>
    <div class="page-content">${content}</div>
  </article>
  `;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    description,
    datePublished: article.created_at || undefined,
    dateModified: article.updated_at || article.created_at || undefined,
    mainEntityOfPage: canonical,
    url: canonical
  };
  if (category) {
    jsonLd.articleSection = category;
  }
  if (ogImage) {
    jsonLd.image = ogImage;
  }

  const fromShell = applySeoToAppShell(appShellTemplate, {
    canonical,
    title,
    description,
    ogType: 'article',
    ogImage,
    ogImageType,
    ogImageWidth,
    ogImageHeight,
    ogVideo,
    ogVideoType,
    ogSiteName,
    bodyHtml: articleInnerHtml,
    jsonLd,
    robots: 'index, follow',
  });

  if (fromShell) return fromShell;

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${canonical}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:type" content="article">${ogSiteName ? `\n  <meta property="og:site_name" content="${escapeHtml(ogSiteName)}">` : ''}${ogImageMetaTags({ ogImage, ogImageType, ogImageWidth, ogImageHeight })}${ogVideo ? `\n  <meta property="og:video" content="${escapeHtml(ogVideo)}">\n  <meta property="og:video:type" content="${escapeHtml(ogVideoType)}">` : ''}
  <meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">${ogImage ? `\n  <meta name="twitter:image" content="${escapeHtml(ogImage)}">` : ''}
  <meta name="robots" content="index, follow">
  <script type="application/ld+json">${jsonLdString(jsonLd)}</script>
</head>
<body>${articleInnerHtml}</body>
</html>`;
}

/**
 * Ссылка в SEO-списке: /blog и published со slug → /prefix/slug;
 * published без slug → /content/published?page=id (как в DocsSidebar).
 */
function buildListItemHref(item, baseUrl, pathPrefix) {
  if (!item) return null;
  const slug = typeof item.slug === 'string' ? item.slug.trim() : '';
  if (slug) {
    return `${baseUrl}${pathPrefix}/${encodeURIComponent(slug)}`;
  }
  if (pathPrefix === '/content/published' && item.id != null && item.id !== '') {
    return `${baseUrl}${pathPrefix}?page=${encodeURIComponent(String(item.id))}`;
  }
  return null;
}

function listItemLabel(item) {
  if (!item) return '';
  return item.title || item.slug || (item.id != null ? String(item.id) : '');
}

/**
 * HTML для списковых страниц (/blog, /content/published)
 */
function buildListPageHtml({
  title,
  description,
  pathPrefix,
  items,
  baseUrl,
  appShellTemplate,
  ogSiteName = '',
  listOgPoster = null,
}) {
  const canonical = `${baseUrl}${pathPrefix}`;
  const listable = (items || []).filter((a) => a && buildListItemHref(a, baseUrl, pathPrefix));
  const listItems = listable
    .map((a) => {
      const href = buildListItemHref(a, baseUrl, pathPrefix);
      const label = listItemLabel(a);
      const itemTitle = escapeHtml(label);
      const itemSummary = a.summary ? String(a.summary).trim() : '';
      const cover = a.cover_url
        ? { cover_url: a.cover_url, cover_type: a.cover_type || 'image' }
        : extractCoverFromHtml(a.content || '');
      const coverSrc = cover.cover_url
        ? (cover.cover_url.startsWith('http')
          ? cover.cover_url
          : `${baseUrl}${cover.cover_url.startsWith('/') ? '' : '/'}${cover.cover_url}`)
        : '';
      const coverHtml = coverSrc
        ? buildCoverHtml({ cover_url: coverSrc, cover_type: cover.cover_type }, label, escapeHtml)
        : '';
      const summaryHtml = itemSummary
        ? `<p class="article-summary">${escapeHtml(itemSummary)}</p>`
        : '';
      const categoryHtml = a.category
        ? `<p class="article-category">${escapeHtml(String(a.category))}</p>`
        : '';
      return `<li class="seo-list-item">
  <article>
    ${coverHtml}
    <h2 class="article-title"><a href="${href}">${itemTitle}</a></h2>
    ${categoryHtml}
    ${summaryHtml}
  </article>
</li>`;
    })
    .join('\n');

  const bodyHtml = `
  <main class="seo-prerender-list docs-content">
    <header class="page-header">
      <h1 class="page-title">${escapeHtml(title)}</h1>
      <p class="page-summary">${escapeHtml(description)}</p>
    </header>
    <nav aria-label="Список страниц"><ul class="seo-article-list">${listItems}</ul></nav>
  </main>`;

  const itemListElements = listable.map((a, index) => {
    const href = buildListItemHref(a, baseUrl, pathPrefix);
    const el = {
      '@type': 'ListItem',
      position: index + 1,
      url: href,
      name: listItemLabel(a)
    };
    if (a.summary) {
      el.description = String(a.summary).trim();
    }
    return el;
  });

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title,
    description,
    url: canonical,
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: itemListElements
    }
  };

  const listOgImage = (listOgPoster && listOgPoster.url)
    ? listOgPoster.url
    : resolveSocialPreviewImage({ baseUrl });

  return applySeoToAppShell(appShellTemplate, {
    canonical,
    title,
    description,
    ogType: 'website',
    ogImage: listOgImage,
    ogImageType: listOgPoster?.type || '',
    ogImageWidth: listOgPoster?.width || '',
    ogImageHeight: listOgPoster?.height || '',
    ogSiteName,
    bodyHtml,
    jsonLd,
    robots: 'index, follow',
  });
}

function fetchJsonFromApi(apiPath) {
  return new Promise((resolve, reject) => {
    const url = new URL(apiPath, BACKEND_API_URL);
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(url, { method: 'GET', timeout: 15000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        try {
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode !== 200) {
            return reject(new Error(`API ${apiPath} вернул ${res.statusCode}`));
          }
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.end();
  });
}

function fetchArticleFromApi(slug, pathPrefix) {
  const apiPath = pathPrefix === '/blog'
    ? `/api/pages/blog/${encodeURIComponent(slug)}`
    : `/api/pages/published/${encodeURIComponent(slug)}`;
  return fetchJsonFromApi(apiPath);
}

/**
 * Очищает slug для использования в имени файла
 */
function sanitizeSlug(slug) {
  if (!slug) return 'page';
  // Удаляем небезопасные символы для имени файла
  return slug.replace(/[^a-z0-9\-_]/gi, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}

/**
 * Сохраняет HTML в файл (путь должен быть внутри baseDir)
 */
function saveHtml(html, filePath, baseDir) {
  try {
    ensureDir(path.dirname(filePath));

    const resolvedPath = path.resolve(filePath);
    const baseResolved = path.resolve(baseDir);

    if (!resolvedPath.startsWith(baseResolved)) {
      throw new Error(`Небезопасный путь: ${filePath}`);
    }

    fs.writeFileSync(resolvedPath, html, 'utf8');
    console.log(`[pre-render] Сохранено: ${resolvedPath}`);
  } catch (error) {
    console.error(`[pre-render] Ошибка сохранения файла ${filePath}:`, error.message);
    throw error;
  }
}

/**
 * Переименовывает старые .html в .bak перед регенерацией
 */
function archiveHtmlFilesInDir(dir) {
  ensureDir(dir);
  try {
    const entries = fs.readdirSync(dir);
    for (const name of entries) {
      if (name.endsWith('.html')) {
        const p = path.join(dir, name);
        fs.renameSync(p, `${p}.bak`);
        console.log(`[pre-render] Архив: ${p} -> ${p}.bak`);
      }
    }
  } catch (e) {
    console.warn(`[pre-render] Не удалось архивировать HTML в ${dir}:`, e.message);
  }
}

/**
 * Проверяет, что HTML подходит для публикации как SEO-страница статьи.
 * Отсекаем error-state, чтобы не сохранять "Документ не найден" как индексируемую страницу.
 */
function isRenderableArticleHtml(html, article = {}) {
  if (!html || typeof html !== 'string') return false;

  const lower = html.toLowerCase();
  const errorMarkers = [
    'документ не найден',
    'страница не найдена',
    'запрашиваемый документ не существует или не опубликован',
    'class="error-state"',
    "class='error-state'"
  ];

  if (errorMarkers.some((marker) => lower.includes(String(marker).toLowerCase()))) {
    return false;
  }

  // Минимальная структурная проверка контента статьи
  const hasArticleRoot = lower.includes('docs-content') || lower.includes('<article');
  if (!hasArticleRoot) return false;

  if (article && article.title) {
    const title = String(article.title).trim().toLowerCase();
    if (title.length > 0 && !lower.includes(title)) {
      return false;
    }
  }

  return true;
}

/**
 * Получает список статей блога через тот же API, что использует SPA.
 * Это гарантирует, что список для пререндеринга совпадает со списком на /blog.
 */
async function getBlogArticles() {
  try {
    // for_seo=1 — все public+blog страницы, без подборки фильтра ленты.
    // Иначе Publish новой статьи не видит slug: membership пишется после prerender.
    const url = new URL('/api/pages/blog/all', BACKEND_API_URL);
    url.searchParams.set('for_seo', '1');
    const mod = url.protocol === 'https:' ? https : http;

    console.log('[pre-render] Запрос списка статей через API:', url.toString());

    const articles = await new Promise((resolve, reject) => {
      const req = mod.request(url, { method: 'GET', timeout: 15000 }, (res) => {
        const chunks = [];

        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          try {
            const body = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode !== 200) {
              console.warn('[pre-render] API /api/pages/blog/all вернул статус', res.statusCode, 'тело:', body);
              return reject(new Error(`API /api/pages/blog/all вернул ${res.statusCode}`));
            }
            const data = JSON.parse(body);
            if (!Array.isArray(data)) {
              console.warn('[pre-render] API /api/pages/blog/all вернул не массив, формат:', typeof data);
              return resolve([]);
            }
            resolve(data);
          } catch (e) {
            console.error('[pre-render] Ошибка парсинга ответа /api/pages/blog/all:', e.message);
            reject(e);
          }
        });
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout /api/pages/blog/all'));
      });

      req.end();
    });

    console.log(`[pre-render] Список статей из API: ${articles.length}`);

    // Фильтруем на всякий случай и оставляем только статьи с валидным slug
    return (articles || [])
      .filter((a) => a && typeof a.slug === 'string' && a.slug.trim() !== '')
      .map((a) => ({
        id: a.id,
        slug: a.slug,
        title: a.title || a.slug,
        summary: a.summary || '',
        category: a.category || null,
        created_at: a.created_at || null,
        cover_url: a.cover_url || null,
        cover_type: a.cover_type || null,
        og_image: a.og_image || null,
      }));
  } catch (error) {
    console.error('[pre-render] Ошибка получения статей через API /api/pages/blog/all:', error.message || error);
    return [];
  }
}

async function getPublishedPages() {
  try {
    // Только non-blog (как /api/pages/published/all и sitemap).
    // /public/all включает show_in_blog — из‑за этого появлялись дубли с разными canonical.
    const data = await fetchJsonFromApi('/api/pages/published/all');
    if (!Array.isArray(data)) return [];
    return data
      .filter((a) => a && a.id != null)
      .map((a) => ({
        id: a.id,
        slug: typeof a.slug === 'string' && a.slug.trim() ? a.slug.trim() : null,
        title: a.title || a.slug || String(a.id),
        summary: a.summary || '',
        category: a.category || null,
        created_at: a.created_at || null,
        cover_url: a.cover_url || null,
        cover_type: a.cover_type || null,
        og_image: a.og_image || null,
        seo: a.seo || null,
        content: a.content || '',
      }));
  } catch (error) {
    console.error('[pre-render] Ошибка /api/pages/published/all:', error.message || error);
    return [];
  }
}

/**
 * Для статей блога под /content/published/:slug — stub noindex + canonical → /blog/:slug.
 * Убирает конфликт «две user-каноники» в GSC на устаревших HTML.
 */
function writeBlogPublishedRedirectStubs(blogArticles, publicBaseUrl) {
  for (const article of blogArticles || []) {
    const slug = typeof article?.slug === 'string' ? article.slug.trim() : '';
    if (!slug) continue;
    const canonicalUrl = `${publicBaseUrl}/blog/${encodeURIComponent(slug)}`;
    const targetPath = `/blog/${encodeURIComponent(slug)}`;
    const html = buildRedirectStubHtml({ canonicalUrl, targetPath });
    const outPath = path.join(PUBLISHED_OUTPUT_DIR, `${sanitizeFileSlug(slug)}.html`);
    saveHtml(html, outPath, PUBLISHED_OUTPUT_DIR);
  }
}

async function renderArticlesToDir({
  articles,
  pathPrefix,
  outputDir,
  appShellTemplate,
  publicBaseUrl,
  specificSlug,
  ogSiteName = '',
}) {
  let articlesToRender = articles;
  if (specificSlug) {
    const wanted = specificSlug.trim();
    articlesToRender = articles.filter((a) => a.slug && a.slug.trim() === wanted);
    if (articlesToRender.length === 0) {
      console.warn(`[pre-render] Slug "${wanted}" нет в списке ${pathPrefix}, рендер по API статьи`);
      articlesToRender = [{ slug: wanted }];
    }
  }

  for (const article of articlesToRender) {
    try {
      if (!article.slug || typeof article.slug !== 'string' || article.slug.trim() === '') {
        continue;
      }
      const sanitizedSlug = sanitizeSlug(article.slug);
      console.log(`[pre-render] ${pathPrefix}/${sanitizedSlug}`);
      let articleHtml = null;
      try {
        const data = await fetchArticleFromApi(article.slug, pathPrefix);
        articleHtml = await buildArticleHtml(data, publicBaseUrl, appShellTemplate, pathPrefix, ogSiteName);
      } catch (apiErr) {
        console.warn(`[pre-render] API (${pathPrefix}): ${apiErr.message}`);
      }
      if (articleHtml && isRenderableArticleHtml(articleHtml, article)) {
        saveHtml(articleHtml, path.join(outputDir, `${sanitizedSlug}.html`), outputDir);
      } else {
        console.warn(`[pre-render] Пропуск ${sanitizedSlug}: невалидный HTML`);
      }
    } catch (error) {
      console.error(`[pre-render] Ошибка ${article.slug}:`, error.message);
    }
  }
}

/**
 * Pre-render SEO HTML (блог + published)
 */
async function preRenderBlog(options = {}) {
  const legacyList = options.renderList;
  const legacyArticles = options.renderArticles;

  const renderBlogList = options.renderBlogList ?? legacyList ?? true;
  const renderBlogArticles = options.renderBlogArticles ?? legacyArticles ?? true;
  const renderPublishedList = options.renderPublishedList ?? legacyList ?? true;
  const renderPublishedArticles = options.renderPublishedArticles ?? legacyArticles ?? true;
  const specificSlug = options.specificSlug || null;

  console.log('[pre-render] Старт SEO pre-render...');
  console.log(`[pre-render] Blog dir: ${OUTPUT_DIR}`);
  console.log(`[pre-render] Published dir: ${PUBLISHED_OUTPUT_DIR}`);

  ensureDir(OUTPUT_DIR);
  ensureDir(PUBLISHED_OUTPUT_DIR);

  if (!specificSlug) {
    archiveHtmlFilesInDir(OUTPUT_DIR);
    archiveHtmlFilesInDir(PUBLISHED_OUTPUT_DIR);
  } else {
    // При точечном prerender не оставляем старый HTML с тем же именем как «статью»,
    // stub aliases перезапишутся ниже.
    removeHtmlForSlug(specificSlug);
  }

  const publicBaseUrl = process.env.PUBLIC_SITE_URL ||
    (BASE_URL.startsWith('https') ? BASE_URL.replace(/\/$/, '') : 'https://hb3-accelerator.com');
  const ogSiteName = await loadOgSiteName();
  const listOgPoster = await ensureDefaultOgShareJpeg({
    distRoot: path.dirname(OUTPUT_DIR),
    baseUrl: publicBaseUrl,
  });

  const appShellTemplate = await getAppShellTemplate();
  if (!appShellTemplate) {
    const message = '[pre-render] App-shell не найден — SEO HTML не собран';
    console.error(message);
    throw new Error(message);
  }

  const blogArticles = await getBlogArticles();
  const publishedPages = await getPublishedPages();
  console.log(`[pre-render] Блог: ${blogArticles.length}, Published: ${publishedPages.length}`);

  if (renderBlogList) {
    const listHtml = buildListPageHtml({
      title: 'Блог',
      description: 'Публикации и статьи VC HB3 Accelerator',
      pathPrefix: '/blog',
      items: blogArticles,
      baseUrl: publicBaseUrl,
      appShellTemplate,
      ogSiteName,
      listOgPoster,
    });
    if (listHtml) {
      saveHtml(listHtml, path.join(OUTPUT_DIR, 'index.html'), OUTPUT_DIR);
    }
  }

  if (renderPublishedList) {
    const listHtml = buildListPageHtml({
      title: 'Публичные документы - HB3 Accelerator',
      description: 'Опубликованные документы и материалы платформы Digital Legal Entity.',
      pathPrefix: '/content/published',
      items: publishedPages,
      baseUrl: publicBaseUrl,
      appShellTemplate,
      ogSiteName,
      listOgPoster,
    });
    if (listHtml) {
      saveHtml(listHtml, path.join(PUBLISHED_OUTPUT_DIR, 'index.html'), PUBLISHED_OUTPUT_DIR);
    }
  }

  if (renderBlogArticles) {
    const blogSource = blogArticles.length > 0
      ? blogArticles
      : (specificSlug ? [{ slug: specificSlug, title: specificSlug }] : []);
    await renderArticlesToDir({
      articles: blogSource,
      pathPrefix: '/blog',
      outputDir: OUTPUT_DIR,
      appShellTemplate,
      publicBaseUrl,
      specificSlug,
      ogSiteName,
    });
  }

  if (renderPublishedArticles) {
    const publishedSource = publishedPages.length > 0
      ? publishedPages
      : (specificSlug ? [{ slug: specificSlug, title: specificSlug }] : []);
    await renderArticlesToDir({
      articles: publishedSource,
      pathPrefix: '/content/published',
      outputDir: PUBLISHED_OUTPUT_DIR,
      appShellTemplate,
      publicBaseUrl,
      specificSlug,
      ogSiteName,
    });
  }

  // Blog→published stubs: после published-статей, чтобы не оставить indexable дубль
  try {
    if (renderPublishedArticles || renderBlogArticles) {
      const stubsSource = specificSlug
        ? blogArticles.filter((a) => a.slug && a.slug.trim() === specificSlug.trim())
        : blogArticles;
      if (stubsSource.length) {
        writeBlogPublishedRedirectStubs(stubsSource, publicBaseUrl);
      }
    }
  } catch (blogStubErr) {
    console.warn('[pre-render] Ошибка blog→published stubs:', blogStubErr.message);
  }

  // Redirect stubs для старых slug (после статей, чтобы не затереть канон)
  try {
    if (specificSlug) {
      const all = [...blogArticles, ...publishedPages];
      const matched = all.find((a) => a.slug && a.slug.trim() === specificSlug.trim());
      if (matched?.id) {
        await writeAliasRedirectStubs({ publicBaseUrl, pageId: matched.id });
      }
    } else {
      await writeAliasRedirectStubs({ publicBaseUrl });
    }
  } catch (aliasErr) {
    console.warn('[pre-render] Ошибка записи alias stubs:', aliasErr.message);
  }

  console.log('[pre-render] Завершено успешно');
  return {
    ok: true,
    specificSlug,
    blogDir: OUTPUT_DIR,
    publishedDir: PUBLISHED_OUTPUT_DIR,
  };
}

/**
 * Синхронная публикация SEO HTML для одной страницы (до ответа Publish).
 * @param {object} page - строка страницы (slug, show_in_blog, title?, content?)
 * @returns {Promise<{ready:boolean,url?:string,path?:string,pathPrefix?:string,error?:string,skipped?:boolean}>}
 */
async function publishSeoForPage(page) {
  const slug = String(page?.slug || '').trim();
  if (!slug) {
    return { ready: false, skipped: true, error: 'slug missing' };
  }

  const showInBlog = page.show_in_blog === true
    || page.show_in_blog === 'true'
    || page.show_in_blog === 1
    || page.show_in_blog === '1';
  const pathPrefix = showInBlog ? '/blog' : '/content/published';
  const outputDir = showInBlog ? OUTPUT_DIR : PUBLISHED_OUTPUT_DIR;
  const publicBaseUrl = (process.env.PUBLIC_SITE_URL
    || (BASE_URL.startsWith('https') ? BASE_URL.replace(/\/$/, '') : 'https://hb3-accelerator.com')
  ).replace(/\/$/, '');
  const publicUrl = `${publicBaseUrl}${pathPrefix}/${encodeURIComponent(slug)}`;
  const filePath = path.join(outputDir, `${sanitizeSlug(slug)}.html`);

  try {
    await preRenderBlog({
      renderBlogList: showInBlog,
      renderBlogArticles: showInBlog,
      renderPublishedList: !showInBlog,
      renderPublishedArticles: !showInBlog,
      specificSlug: slug,
    });

    // После blog-publish гарантируем stub на published-пути (canonical → /blog)
    if (showInBlog) {
      writeBlogPublishedRedirectStubs([{ slug }], publicBaseUrl);
    }

    if (!fs.existsSync(filePath)) {
      return {
        ready: false,
        url: publicUrl,
        path: filePath,
        pathPrefix,
        error: 'SEO HTML file not found after prerender'
      };
    }

    const html = fs.readFileSync(filePath, 'utf8');
    // title из БД может быть зашифрован — проверяем структуру без требования title
    if (!isRenderableArticleHtml(html, {})) {
      return {
        ready: false,
        url: publicUrl,
        path: filePath,
        pathPrefix,
        error: 'SEO HTML failed validation'
      };
    }

    return {
      ready: true,
      url: publicUrl,
      path: filePath,
      pathPrefix
    };
  } catch (error) {
    console.error('[pre-render] publishSeoForPage error:', error);
    return {
      ready: false,
      url: publicUrl,
      path: filePath,
      pathPrefix,
      error: error.message || String(error)
    };
  }
}

// Если скрипт запущен напрямую
if (require.main === module) {
  (async () => {
    try {
      // docker exec -T: stdout блок-буфер — прогресс не видно, кажется зависанием
      try { process.stdout.write(''); } catch (_) { /* ignore */ }

      // Инициализируем БД
      await initDbPool();
      
      // Парсим аргументы командной строки
      const args = process.argv.slice(2);
      const noList = args.includes('--no-list');
      const noArticles = args.includes('--no-articles');
      const options = {
        renderBlogList: !noList,
        renderBlogArticles: !noArticles,
        renderPublishedList: !noList,
        renderPublishedArticles: !noArticles,
        specificSlug: args.find((arg) => arg.startsWith('--slug='))?.split('=')[1] || null,
      };
      
      await preRenderBlog(options);
      process.exit(0);
    } catch (error) {
      console.error('[pre-render] Фатальная ошибка:', error);
      process.exit(1);
    }
  })();
}

module.exports = { preRenderBlog, removeHtmlForSlug, publishSeoForPage };

