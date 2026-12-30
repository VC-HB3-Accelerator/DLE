'use strict';

const { chatWith, parseJsonLoose } = require('../llm');
const { fetchText, extractImageUrls, extractLinks } = require('../http');
const { safeFetchBuffer } = require('../../../backend/utils/safeHttpFetch');

function hostRoots(websites) {
  return websites
    .map((w) => {
      try {
        return new URL(w).hostname.replace(/^www\./, '');
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

async function suggestProductPages(target, { chatProvider }) {
  const { content } = await chatWith(
    chatProvider,
    [
      {
        role: 'system',
        content:
          'Верни JSON {"urls":["https://..."],"pdf_hints":["https://..."],"web_pages":["https://..."],"image_urls":["https://..."],"video_urls":["https://..."]}. urls = страницы модели на сайте производителя. web_pages/image_urls/video_urls = внешний веб (дилеры, пресса, YouTube, Wikimedia) с фото/видео ЭТОЙ модели. Только реальные URL, не выдумывай пути на rostselmash.com.',
      },
      {
        role: 'user',
        content: `brand=${target.brand}\nmodel=${target.model}\nknown_sites=${(target.websites || []).join(', ')}\nhints=${(target.hints || []).join(', ')}`,
      },
    ],
    { json: true, maxTokens: 1600 }
  );
  const parsed = parseJsonLoose(content) || {};
  const httpsOnly = (arr) =>
    Array.isArray(arr) ? arr.filter((u) => /^https?:\/\//i.test(u)) : [];
  return {
    urls: httpsOnly(parsed.urls),
    pdf_hints: httpsOnly(parsed.pdf_hints),
    web_pages: httpsOnly(parsed.web_pages),
    image_urls: httpsOnly(parsed.image_urls),
    video_urls: httpsOnly(parsed.video_urls),
  };
}

async function probeSize(url) {
  try {
    const res = await safeFetchBuffer(url, {
      timeoutMs: 30000,
      maxBytes: 12 * 1024 * 1024,
      maxRedirects: 3,
      allowedContentTypes: ['image/'],
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; B2B4OrchestratorLab/0.1; +https://b2-b4.com)' },
    });
    return {
      url: res.url,
      bytes: res.body.length,
      ok: res.body.length >= 8000,
      mime: res.contentType,
    };
  } catch {
    return { url, bytes: 0, ok: false };
  }
}

function extractViewFiles(html, pageUrl) {
  const ids = [...html.matchAll(/view_file\/?\?id=(\d+)/gi)].map((m) => m[1]);
  const base = new URL(pageUrl);
  return [...new Set(ids)].map((id) => `${base.origin}/view_file/?id=${id}`);
}

function extractVideoUrls(html, pageUrl) {
  const out = new Set();
  const re = /(?:src|href)=["']([^"']+\.mp4[^"']*)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      out.add(new URL(m[1], pageUrl).href.split('#')[0]);
    } catch {
      /* ignore */
    }
  }
  const yt = html.matchAll(
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{6,})/gi
  );
  for (const ym of yt) {
    out.add(`https://www.youtube.com/watch?v=${ym[1]}`);
  }
  return [...out];
}

async function crawlPages(seedUrls, { maxPages = 10, hostAllow = null, linkHint = null } = {}) {
  const queue = [...seedUrls];
  const seen = new Set();
  const images = [];
  const pages = [];
  const pdfs = [];
  const videos = [];

  while (queue.length && pages.length < maxPages) {
    const url = queue.shift();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    let got;
    try {
      got = await fetchText(url);
    } catch (e) {
      pages.push({ url, error: e.message });
      continue;
    }
    pages.push({ url, status: got.status, finalUrl: got.url });
    if (!got.ok) continue;

    for (const vf of extractViewFiles(got.text, got.url)) pdfs.push(vf);
    for (const v of extractVideoUrls(got.text, got.url)) videos.push(v);

    const imgs = extractImageUrls(got.text, got.url);
    for (const u of imgs) {
      if (/flag|logo|favicon|icon|sprite/i.test(u)) continue;
      images.push({ url: u, fromPage: got.url });
    }

    const hosts = hostAllow || (() => {
      try {
        return [new URL(got.url).hostname.replace(/^www\./, '')];
      } catch {
        return [];
      }
    })();
    const links = extractLinks(got.text, got.url, Array.isArray(hostAllow) ? hostAllow : hosts);
    for (const l of links) {
      if (
        linkHint
          ? linkHint.test(l)
          : /product|catalog|model|combine|tractor|nova|acros|torum|photo|gallery|media|buklet|news|press/i.test(l)
      ) {
        queue.push(l);
      }
    }
  }

  const uniq = [];
  const seenImg = new Set();
  for (const im of images) {
    if (seenImg.has(im.url)) continue;
    seenImg.add(im.url);
    uniq.push(im);
  }

  const probed = [];
  for (const im of uniq.slice(0, 50)) {
    const p = await probeSize(im.url);
    if (p.ok) probed.push({ ...im, bytes: p.bytes });
  }

  return {
    pages,
    candidates: probed,
    pdfs: [...new Set(pdfs)],
    videos: [...new Set(videos)],
    raw_count: uniq.length,
  };
}

async function rankCandidates(target, candidates, { chatProvider }) {
  const sample = candidates
    .slice(0, 50)
    .map((c, i) => `${i + 1}. (${c.bytes || '?'}b) ${c.url}`)
    .join('\n');
  const sys = `Ты research-агент. Выбери URL реальных фото brand+model из интернет-поиска для РУЧНОГО отбора в пул объявления (без генерации на этом шаге).
Верни JSON:
{"picks":[{"url":"","angle_guess":"front|rear|side|cabin_dashboard|detail|context|unknown","confidence":0.0,"reason":""}]}
До 16 picks. Приоритет: чистые фото машины, разные ракурсы. Не бери логотипы, баннеры, сток-коллажи, чужие бренды.`;

  const user = `brand=${target.brand}\nmodel=${target.model}\nhints=${(target.hints || []).join(', ')}\n\nКандидаты (уже отфильтрованы по размеру):\n${sample || '(пусто)'}`;

  const { content, model } = await chatWith(
    chatProvider,
    [
      { role: 'system', content: sys },
      { role: 'user', content: user },
    ],
    { json: true, maxTokens: 3000 }
  );

  const parsed = parseJsonLoose(content) || { picks: [] };
  return { picks: parsed.picks || [], modelUsed: model };
}

async function researchTarget(target, opts) {
  const { searchInternetImages, buildSearchQuery } = require('../imageSearch');

  // PRIMARY: internet image search (Yandex / Bing / Google) — not manufacturer HTML crawl
  const query = buildSearchQuery(target.brand, target.model, (target.hints || []).slice(0, 2).join(' '));
  let imageSearch = { query, engines: [], hits: [] };
  try {
    imageSearch = await searchInternetImages(query, {
      limit: opts.imageSearchLimit || 40,
    });
  } catch (e) {
    imageSearch = { query, engines: [], hits: [], error: e.message };
  }

  const internetCandidates = (imageSearch.hits || []).map((h) => ({
    url: h.url,
    fromPage: `image_search:${h.engine || 'web'}`,
    bytes: null,
    engine: h.engine,
  }));

  // SECONDARY (optional): site crawl only if explicitly enabled — default OFF (bugfix: site-only = trash)
  const allowSiteCrawl = Boolean(opts.allowSiteCrawl);
  let brandCrawl = { pages: [], candidates: [], pdfs: [], videos: [], raw_count: 0 };
  let webCrawl = { pages: [], candidates: [], pdfs: [], videos: [], raw_count: 0 };
  let suggested = { urls: [], pdf_hints: [], web_pages: [], image_urls: [], video_urls: [] };

  if (allowSiteCrawl) {
    suggested = await suggestProductPages(target, opts);
    const brandSeeds = [...(target.websites || []), ...suggested.urls];
    const brandHosts = hostRoots(brandSeeds.length ? brandSeeds : target.websites || []);
    brandCrawl = await crawlPages([...new Set(brandSeeds)], {
      maxPages: opts.maxPages || 6,
      hostAllow: brandHosts.length ? brandHosts : null,
    });
    const webSeeds = [...(suggested.web_pages || [])].slice(0, 6);
    webCrawl =
      webSeeds.length > 0
        ? await crawlPages(webSeeds, {
            maxPages: Math.min(4, opts.maxPages || 4),
            hostAllow: null,
          })
        : { pages: [], candidates: [], pdfs: [], videos: [], raw_count: 0 };
  }

  const allCandidates = [
    ...internetCandidates,
    ...(allowSiteCrawl ? brandCrawl.candidates : []),
    ...(allowSiteCrawl ? webCrawl.candidates : []),
  ];

  const { rejectWatermarkUrl } = require('../watermarkFilter');

  const seenU = new Set();
  const merged = [];
  for (const c of allCandidates) {
    if (!c.url || seenU.has(c.url)) continue;
    const wm = rejectWatermarkUrl(c.url);
    if (!wm.ok) continue;
    seenU.add(c.url);
    merged.push(c);
  }

  // Probe sizes for shortlist (internet hits first)
  const probed = [];
  for (const c of merged.slice(0, opts.probeLimit || 36)) {
    if (c.bytes && c.bytes >= 8000) {
      probed.push(c);
      continue;
    }
    const p = await probeSize(c.url);
    if (p.ok) probed.push({ ...c, bytes: p.bytes });
  }

  const ranked =
    probed.length > 0
      ? await rankCandidates(target, probed, opts)
      : { picks: [], modelUsed: null };

  const videos = [...brandCrawl.videos, ...webCrawl.videos, ...(suggested.video_urls || [])];

  return {
    status: ranked.picks.length || probed.length ? 'ok' : 'partial',
    summary: `image_search_hits=${(imageSearch.hits || []).length} probed=${probed.length} picks=${ranked.picks.length} site_crawl=${allowSiteCrawl ? 'on' : 'off'}`,
    data: {
      query,
      image_search: {
        engines: imageSearch.engines,
        hit_count: (imageSearch.hits || []).length,
        error: imageSearch.error || null,
      },
      pages: allowSiteCrawl ? [...brandCrawl.pages, ...webCrawl.pages] : [],
      picks: ranked.picks,
      pdfs: allowSiteCrawl
        ? [...new Set([...brandCrawl.pdfs, ...webCrawl.pdfs, ...(suggested.pdf_hints || [])])]
        : [],
      videos: [...new Set(videos)],
      suggested: allowSiteCrawl ? suggested : null,
      raw_count: (imageSearch.hits || []).length + (brandCrawl.raw_count || 0),
      candidates_preview: probed.slice(0, 24).map((c) => ({
        url: c.url,
        bytes: c.bytes,
        engine: c.engine || null,
        from: c.fromPage,
      })),
      contract: 'internet_images_then_manual_keep',
    },
    modelUsed: ranked.modelUsed,
  };
}

module.exports = { researchTarget, crawlPages, rankCandidates, suggestProductPages };
