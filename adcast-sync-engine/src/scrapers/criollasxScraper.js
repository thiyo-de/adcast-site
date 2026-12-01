import * as cheerio from 'cheerio';
import { safeFetch } from '../utils/safeFetch.js';
import { normalizeVideo, parseCount, sanitizeText } from '../utils/normalizer.js';
import { sleep } from '../utils/userAgents.js';
import { getDbClient } from '../db.js';

const CRIOLLASX_ORIGIN = 'https://criollasx.com';

/**
 * Extracts clean searchable tags from WordPress card CSS classes (tag-* / category-*).
 */
export function extractCriollasxTags(classAttr = '', fallbackCategory = 'Creator Leaks') {
  const tokens = String(classAttr || '').split(/\s+/).filter(Boolean);
  const tags = [];

  for (const token of tokens) {
    if (token.startsWith('category-')) {
      tags.push(token.slice('category-'.length).replace(/-/g, ' '));
    } else if (token.startsWith('tag-')) {
      const cleanTag = token.slice('tag-'.length).replace(/-/g, ' ');
      if (cleanTag && !tags.includes(cleanTag)) {
        tags.push(cleanTag);
      }
    }
  }

  if (tags.length === 0 && fallbackCategory) {
    tags.push(String(fallbackCategory).toLowerCase());
  }

  return Array.from(new Set(tags)).slice(0, 12);
}

/**
 * Parses catalog cards from a CriollasX listing page while filtering out sticky promo/Telegram links.
 */
export function parseCriollasxCatalogCards(html, pageUrl = CRIOLLASX_ORIGIN, defaultCategory = 'Creator Leaks') {
  const $ = cheerio.load(html || '');
  const cards = $('.thumb-block.video-preview-item');
  const candidates = [];
  const seenPosts = new Set();

  let expectedHost = 'criollasx.com';
  try {
    expectedHost = new URL(pageUrl).hostname.toLowerCase();
  } catch {}

  cards.each((_, el) => {
    const $el = $(el);
    if ($el.hasClass('sticky')) return;

    const linkEl = $el.find('a').first();
    const rawHref = linkEl.attr('href') || '';
    if (!rawHref || rawHref.startsWith('#')) return;

    let postUrl;
    try {
      const parsed = new URL(rawHref, pageUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
      if (parsed.hostname.toLowerCase() !== expectedHost) return;
      postUrl = parsed.href;
    } catch {
      return;
    }

    if (seenPosts.has(postUrl)) return;
    seenPosts.add(postUrl);

    const imgEl = $el.find('img').first();
    const title = sanitizeText(
      linkEl.attr('title') ||
      $el.find('.title, h2, h3, .entry-title').first().text() ||
      imgEl.attr('alt') ||
      ''
    );
    if (!title) return;

    let thumb =
      imgEl.attr('data-src') ||
      imgEl.attr('data-lazy-src') ||
      imgEl.attr('data-original') ||
      imgEl.attr('src') ||
      '';

    if (thumb && !thumb.startsWith('http')) {
      try {
        thumb = new URL(thumb, pageUrl).href;
      } catch {}
    }

    const duration = $el.find('.duration, .time, .video-time').first().text().trim() || '10:00';
    const rawViews = $el.find('.views, .view').first().text().trim();
    const classAttr = $el.attr('class') || '';
    const tags = extractCriollasxTags(classAttr, defaultCategory);

    let itemCategory = defaultCategory;
    if (/category-onlyfans|category-fansly|category-vip/i.test(classAttr)) {
      itemCategory = 'Creator Leaks';
    } else if (/category-webcamer|category-amateur/i.test(classAttr)) {
      itemCategory = 'Amateur';
    }

    candidates.push({
      postUrl,
      title,
      thumbnail_url: thumb || undefined,
      duration,
      views: rawViews ? parseCount(rawViews) : 0,
      category: itemCategory,
      tags
    });
  });

  const nextHref = $('a.next, .pagination .next a, a[rel="next"], .next.page-numbers').first().attr('href') || '';
  let nextPageUrl = null;
  if (nextHref) {
    try {
      nextPageUrl = new URL(nextHref, pageUrl).href;
    } catch {}
  }

  return { candidates, nextPageUrl };
}

/**
 * Extracts a playable iframe embed URL from a CriollasX video detail page.
 * Prefers clean Mega.nz embeds and safely converts Streamtape /v/<id> links into /e/<id>/ iframes.
 */
export function extractCriollasxEmbedUrl(detailHtml) {
  if (!detailHtml || typeof detailHtml !== 'string') return '';
  const $ = cheerio.load(detailHtml);

  const iframeUrls = $('iframe')
    .map((_, el) => $(el).attr('src') || $(el).attr('data-src') || '')
    .get()
    .map((u) => String(u).trim())
    .filter((u) => /^https?:\/\//i.test(u));

  const megaEmbed = iframeUrls.find((u) => /^https?:\/\/(?:www\.)?mega\.nz\/embed\//i.test(u));
  if (megaEmbed) return megaEmbed;

  const streamtapeIframe = iframeUrls.find((u) => /^https?:\/\/(?:www\.)?streamtape\.com\/e\//i.test(u));
  if (streamtapeIframe) return streamtapeIframe;

  const stMatch = detailHtml.match(/https?:\/\/(?:www\.)?streamtape\.com\/[ve]\/([A-Za-z0-9_-]+)/i);
  if (stMatch && stMatch[1]) {
    return `https://streamtape.com/e/${stMatch[1]}/`;
  }

  return '';
}

async function loadKnownVideoLookups() {
  const existingThumbs = new Set();
  const existingTitles = new Set();

  if (!process.env.SUPABASE_URL || (!process.env.SUPABASE_KEY && !process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    return { existingThumbs, existingTitles };
  }

  try {
    const db = getDbClient();
    const { data, error } = await db
      .from('videos')
      .select('title, thumbnail_url')
      .order('created_at', { ascending: false })
      .limit(2000);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        if (row.thumbnail_url) existingThumbs.add(String(row.thumbnail_url).trim());
        if (row.title) existingTitles.add(sanitizeText(row.title).toLowerCase());
      }
    }
  } catch {
    // Non-fatal: syncVideosToDb() still deduplicates cleanly by embed_url
  }

  return { existingThumbs, existingTitles };
}

function createFailedScrapeList(flags = {}) {
  const arr = [];
  Object.assign(arr, flags);
  return arr;
}

/**
 * Dedicated 2-hop scraper for CriollasX (WordPress catalog -> Mega.nz / Streamtape embed).
 * Evaluates only the top `targetLimit` newest catalog posts, skipping known DB entries before detail fetches.
 */
export async function scrapeCriollasX(source, limit = 10, options = {}) {
  const { url = `${CRIOLLASX_ORIGIN}/`, category = 'Creator Leaks' } = source || {};
  const targetLimit = Math.max(1, parseInt(limit, 10) || 10);
  const fetchFn = options.fetchFn || safeFetch;
  const sleepFn = options.sleepFn || sleep;
  console.log(`  [CRIOLLASX] Scraping top ${targetLimit} catalog post(s): ${url}`);

  const known = options.knownLookups || (options.skipDbLookup ? { existingThumbs: new Set(), existingTitles: new Set() } : await loadKnownVideoLookups());
  const items = [];
  const seenEmbeds = new Set();
  const seenPostUrls = new Set();
  let evaluatedCards = 0;
  let skippedKnown = 0;
  let currentUrl = url;
  let page = 1;
  const MAX_PAGES = 3;

  while (currentUrl && evaluatedCards < targetLimit && page <= MAX_PAGES) {
    if (page > 1) {
      console.log(`  [CRIOLLASX] Crawling next page (${page}): ${currentUrl}`);
      await sleepFn(1200);
    }

    const catalogRes = await fetchFn(currentUrl, { timeout: 15000 });
    if (catalogRes.isChallenge) {
      console.warn(`  [CRIOLLASX] Cloudflare challenge encountered on: ${currentUrl}`);
      if (items.length > 0 || evaluatedCards > 0) break;
      return createFailedScrapeList({
        isChallenge: true,
        challengeReason: catalogRes.challengeReason || 'Cloudflare challenge active'
      });
    }

    if (!catalogRes.ok || typeof catalogRes.data !== 'string') {
      const reason = catalogRes.isTimeout
        ? 'Request timeout fetching catalog'
        : `HTTP ${catalogRes.status || 0} fetching catalog`;
      console.warn(`  [CRIOLLASX] Failed fetching catalog: ${reason}`);
      if (items.length > 0 || evaluatedCards > 0) break;
      return createFailedScrapeList({ httpError: reason });
    }

    const { candidates, nextPageUrl } = parseCriollasxCatalogCards(catalogRes.data, currentUrl, category);
    if (candidates.length === 0) break;

    let fetchedDetails = 0;
    for (const candidate of candidates) {
      if (evaluatedCards >= targetLimit) break;
      if (seenPostUrls.has(candidate.postUrl)) continue;
      seenPostUrls.add(candidate.postUrl);
      evaluatedCards++;

      const normTitle = candidate.title.toLowerCase();
      if (
        (candidate.thumbnail_url && known.existingThumbs.has(candidate.thumbnail_url)) ||
        known.existingTitles.has(normTitle)
      ) {
        skippedKnown++;
        continue;
      }

      fetchedDetails++;
      if (fetchedDetails > 1) {
        await sleepFn(900);
      }

      const detailRes = await fetchFn(candidate.postUrl, { timeout: 15000 });
      if (detailRes.isChallenge) {
        console.warn(`  [CRIOLLASX] Challenge encountered on detail page: ${candidate.postUrl}`);
        continue;
      }
      if (!detailRes.ok || typeof detailRes.data !== 'string') {
        continue;
      }

      const embedUrl = extractCriollasxEmbedUrl(detailRes.data);
      if (!embedUrl || seenEmbeds.has(embedUrl)) continue;
      seenEmbeds.add(embedUrl);

      items.push(
        normalizeVideo({
          source_id: source?.id,
          title: candidate.title,
          embed_url: embedUrl,
          thumbnail_url: candidate.thumbnail_url,
          duration: candidate.duration,
          category: candidate.category,
          tags: candidate.tags,
          views: candidate.views
        })
      );
    }

    if (evaluatedCards >= targetLimit) break;
    currentUrl = nextPageUrl;
    page++;
  }

  console.log(`  [CRIOLLASX] Evaluated ${evaluatedCards} top post(s): ${items.length} new candidate(s), ${skippedKnown} already in catalog`);
  return items;
}
