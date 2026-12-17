import {
  SITE_NAME,
  SITE_ORIGIN,
  BOT_NAV_CATEGORIES,
  CATEGORY_SEO_MAP,
  getCatalogSeoMeta,
  buildWebsiteJsonLd
} from '../../src/constants/seoCopy.js';
import { resolveCatalogSelection } from '../../src/constants/categories.js';
import { buildCategoryUrl } from '../../src/utils/seo.js';

const FALLBACK_SUPABASE_URL = 'https://hrvlgnnetoexdbaaebfo.supabase.co';
const FALLBACK_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhydmxnbm5ldG9leGRiYWFlYmZvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0NzMyMTMsImV4cCI6MjExMDA0OTIxM30.ZtBow6MB1bE4eusuSAjuHredn3FaL6y4dkoWnkK3zhM';

const BOT_UA_REGEX = /(telegrambot|whatsapp|twitterbot|facebookexternalhit|facebot|discordbot|slackbot|linkedinbot|pinterest|embedly|redditbot|skypeuripreview|applebot|googlebot|google-inspectiontool|googleother|adsbot-google|yandex|bingbot|duckduckbot|baiduspider|slurp|petalbot|semrushbot|ahrefsbot)/i;

export function isBotUserAgent(userAgent = '') {
  return BOT_UA_REGEX.test(String(userAgent || ''));
}

export function slugifyTitle(title) {
  if (!title || typeof title !== 'string') return '';
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72)
    .replace(/-$/g, '');
}

export function buildWatchPath(video) {
  if (!video?.id) return '/';
  const slug = slugifyTitle(video.title || '');
  const safeId = encodeURIComponent(String(video.id).trim());
  return slug ? `/watch/${slug}--${safeId}` : `/watch/${safeId}`;
}

export function extractVideoIdFromParam(param) {
  if (!param || typeof param !== 'string') return '';
  let decoded = param.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {}
  const sepIndex = decoded.lastIndexOf('--');
  if (sepIndex !== -1) {
    return decoded.slice(sepIndex + 2).trim();
  }
  return decoded.trim();
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getEnv(name) {
  try {
    if (typeof Deno !== 'undefined' && Deno?.env?.get) {
      return Deno.env.get(name);
    }
  } catch {}
  if (typeof process !== 'undefined' && process?.env) {
    return process.env[name];
  }
  return undefined;
}

function getSupabaseRestConfig() {
  const url = (getEnv('SUPABASE_URL') || getEnv('VITE_SUPABASE_URL') || FALLBACK_SUPABASE_URL).replace(/\/+$/, '');
  const key = getEnv('SUPABASE_ANON_KEY') || getEnv('VITE_SUPABASE_ANON_KEY') || FALLBACK_ANON_KEY;
  return { url, key };
}

function formatIsoDuration(duration, durationSeconds) {
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    const h = Math.floor(durationSeconds / 3600);
    const m = Math.floor((durationSeconds % 3600) / 60);
    const s = Math.floor(durationSeconds % 60);
    return `PT${h > 0 ? `${h}H` : ''}${m}M${s}S`;
  }
  const str = String(duration || '').trim();
  if (str.includes(':')) {
    const parts = str.split(':').map((p) => parseInt(p, 10));
    if (parts.length === 2 && !parts.some(isNaN)) return `PT${parts[0]}M${parts[1]}S`;
    if (parts.length === 3 && !parts.some(isNaN)) return `PT${parts[0]}H${parts[1]}M${parts[2]}S`;
  }
  return undefined;
}

export function renderWatchBotHtml(video, origin = SITE_ORIGIN) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  if (!video) {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Stream Not Found | HornyLeaks</title>
  <meta name="robots" content="noindex, nofollow" />
  <meta name="description" content="The requested video stream was not found or was removed." />
</head>
<body>
  <h1>Stream Not Found</h1>
  <p><a href="${escapeHtml(cleanOrigin)}/">Return to HornyLeaks</a></p>
</body>
</html>`;
  }

  const canonicalUrl = `${cleanOrigin}${buildWatchPath(video)}`;
  const title = `${video.title} | HornyLeaks`;
  const quality = video.quality || '1080p HD';
  const category = video.category || 'Trending';
  const description = `${video.title} - Watch in ${quality} in the ${category} collection on HornyLeaks. Rated ${video.rating || 98}% with ${(video.views || 0).toLocaleString()} views.`;
  const imageUrl = /^https?:\/\//i.test(video.thumbnail_url || '') ? video.thumbnail_url.trim() : `${cleanOrigin}/icon.png`;
  const tags = Array.isArray(video.tags) ? video.tags : [];
  const baseKeywords =
    category === 'Movies'
      ? [video.title, 'Movies', ...(CATEGORY_SEO_MAP.Movies?.keywords?.split(',').map((k) => k.trim()) || [])]
      : [video.title, category, 'trending indian leaks', 'onlyfans leaks', 'fuck leaks video', 'hd video stream', 'watch online', 'hornyleaks'];
  const keywords = Array.from(new Set([...tags, ...baseKeywords])).filter(Boolean).join(', ');
  const isoDuration = formatIsoDuration(video.duration, video.duration_seconds);
  const directMediaUrl = [video.stream_url, video.embed_url].find((u) => typeof u === 'string' && /\.(mp4|m3u8|webm)(\?.*)?$/i.test(u));

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: video.title,
    description,
    thumbnailUrl: [imageUrl],
    uploadDate: video.created_at || new Date().toISOString(),
    embedUrl: video.embed_url || canonicalUrl,
    keywords,
    genre: category,
    isFamilyFriendly: category === 'Movies',
    interactionStatistic: {
      '@type': 'InteractionCounter',
      interactionType: { '@type': 'WatchAction' },
      userInteractionCount: typeof video.views === 'number' ? video.views : 0
    }
  };
  if (directMediaUrl) jsonLd.contentUrl = directMediaUrl;
  if (isoDuration) jsonLd.duration = isoDuration;

  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const categoryHref = `${cleanOrigin}${buildCategoryUrl('', category)}`;
  const isExternalRedirect =
    (Array.isArray(video.tags) && video.tags.some((t) => String(t).toLowerCase().trim() === 'external-redirect')) ||
    /bingebang\.sx/i.test(video.embed_url || '');
  const playerPreviewHtml = isExternalRedirect
    ? (/^https?:\/\//i.test(video.embed_url || '') ? `<p><a href="${escapeHtml(video.embed_url)}" rel="noopener noreferrer">Watch Full Movie</a></p>` : '')
    : directMediaUrl
      ? `<video controls preload="metadata" poster="${escapeHtml(imageUrl)}" src="${escapeHtml(directMediaUrl)}"></video>`
      : /^https?:\/\//i.test(video.embed_url || '')
        ? `<iframe src="${escapeHtml(video.embed_url)}" title="${escapeHtml(video.title)}" allowfullscreen></iframe>`
        : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="keywords" content="${escapeHtml(keywords)}" />
  <meta name="robots" content="index, follow" />${category === 'Movies' ? '' : '\n  <meta name="rating" content="RTA-5042-1996-1404-40-54-adult" />'}
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <meta property="og:type" content="video.other" />
  <meta property="og:site_name" content="HornyLeaks" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="${escapeHtml(imageUrl)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
  <script type="application/ld+json">${safeJsonLd}</script>
</head>
<body>
  <main>
    <article>
      <h1>${escapeHtml(video.title)}</h1>
      ${playerPreviewHtml}
      <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(video.title)}" />
      <p>${escapeHtml(description)}</p>
      <p>Category: <a href="${escapeHtml(categoryHref)}">${escapeHtml(category)}</a></p>
      <p><a href="${escapeHtml(cleanOrigin)}/">Browse All Streams on HornyLeaks</a></p>
    </article>
  </main>
  <footer>
    <a href="${escapeHtml(cleanOrigin)}/dmca">DMCA Removal</a> |
    <a href="${escapeHtml(cleanOrigin)}/terms">Terms of Service</a> |
    <a href="${escapeHtml(cleanOrigin)}/privacy">Privacy Policy</a> |
    <a href="${escapeHtml(cleanOrigin)}/sitemap.xml">Sitemap</a>
  </footer>
</body>
</html>`;
}

export function renderStaticBotHtml({ route, origin = SITE_ORIGIN }) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const metaMap = {
    dmca: {
      title: 'DMCA & Content Removal Policy | HornyLeaks',
      description: 'Submit formal DMCA intellectual property removal requests for third-party embeds indexed on HornyLeaks.',
      heading: 'DMCA & Content Removal Policy'
    },
    terms: {
      title: 'Terms of Service | HornyLeaks',
      description: 'Read the Terms of Service and 18+ age eligibility requirements for using HornyLeaks.',
      heading: 'Terms of Service'
    },
    privacy: {
      title: 'Privacy Policy | HornyLeaks',
      description: 'Learn how HornyLeaks handles anonymous browsing, local storage, and third-party advertising partners.',
      heading: 'Privacy Policy'
    }
  };
  const info = metaMap[route] || metaMap.dmca;
  const canonicalUrl = `${cleanOrigin}/${route}`;
  const imageUrl = `${cleanOrigin}/icon.png`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(info.title)}</title>
  <meta name="description" content="${escapeHtml(info.description)}" />
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />
  <meta property="og:title" content="${escapeHtml(info.title)}" />
  <meta property="og:description" content="${escapeHtml(info.description)}" />
  <meta property="og:image" content="${escapeHtml(imageUrl)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
</head>
<body>
  <main>
    <h1>${escapeHtml(info.heading)}</h1>
    <p>${escapeHtml(info.description)}</p>
    <p><a href="${escapeHtml(cleanOrigin)}/">Return to HornyLeaks</a></p>
  </main>
</body>
</html>`;
}

function renderBotListItemHtml(v, cleanOrigin, fallbackImageUrl) {
  const href = `${cleanOrigin}${buildWatchPath(v)}`;
  const thumb = /^https?:\/\//i.test(v.thumbnail_url || '') ? v.thumbnail_url.trim() : fallbackImageUrl;
  return `      <li><a href="${escapeHtml(href)}"><img src="${escapeHtml(thumb)}" alt="${escapeHtml(v.title)}" width="320" height="180" /> ${escapeHtml(v.title)}</a> (${escapeHtml(v.category || 'Stream')} • ${escapeHtml(v.duration || 'HD')})</li>`;
}

export function renderCatalogBotHtml({ videos = [], featuredMovies = [], category = 'All', page = 1, search = '', pageSize = 20, origin = SITE_ORIGIN }) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const isSpecificCat = category && category !== 'All';
  const cleanSearch = String(search || '').trim();
  const isEmptyExtraPage = page > 1 && (!Array.isArray(videos) || videos.length === 0);
  const canonicalUrl = buildCategoryUrl(cleanOrigin, isSpecificCat ? category : 'All', page);

  const baseMeta = getCatalogSeoMeta(isSpecificCat ? category : 'All', page);
  const title = cleanSearch ? `Search "${cleanSearch}" | HornyLeaks` : baseMeta.title;
  const description = cleanSearch ? `Search results for ${cleanSearch} on HornyLeaks.` : baseMeta.description;
  const keywords = baseMeta.keywords;
  const robotsContent = cleanSearch || isEmptyExtraPage ? 'noindex, follow' : 'index, follow';
  const imageUrl = `${cleanOrigin}/icon.png`;
  const safeWebsiteJsonLd = JSON.stringify(buildWebsiteJsonLd(cleanOrigin)).replace(/</g, '\\u003c');

  const showFeaturedSection = !isSpecificCat && !cleanSearch && page === 1 && Array.isArray(featuredMovies) && featuredMovies.length > 0;
  const featuredHtml = showFeaturedSection
    ? `    <section aria-label="Featured Movies">\n      <h2>Featured Movies</h2>\n      <ul>\n${featuredMovies.map((v) => renderBotListItemHtml(v, cleanOrigin, imageUrl)).join('\n')}\n      </ul>\n    </section>\n`
    : '';

  const itemsHtml = (videos || [])
    .map((v) => renderBotListItemHtml(v, cleanOrigin, imageUrl))
    .join('\n');

  const categoriesHtml = [
    `<a href="${escapeHtml(cleanOrigin)}/">All Videos</a>`,
    ...BOT_NAV_CATEGORIES.map((cat) => `<a href="${escapeHtml(`${cleanOrigin}${buildCategoryUrl('', cat)}`)}">${escapeHtml(cat)}</a>`)
  ].join(' | ');

  const hasNextPage = Array.isArray(videos) && videos.length >= pageSize;
  const nextPageHref = hasNextPage
    ? `${cleanOrigin}${buildCategoryUrl('', isSpecificCat ? category : 'All', page + 1)}${cleanSearch ? `&search=${encodeURIComponent(cleanSearch)}` : ''}`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="keywords" content="${escapeHtml(keywords)}" />
  <meta name="robots" content="${robotsContent}" />${isSpecificCat && category === 'Movies' ? '' : '\n  <meta name="rating" content="RTA-5042-1996-1404-40-54-adult" />'}
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:image" content="${escapeHtml(imageUrl)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(imageUrl)}" />
  <script type="application/ld+json">${safeWebsiteJsonLd}</script>
</head>
<body>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(description)}</p>
    <nav>${categoriesHtml}</nav>
  </header>
  <main>
${featuredHtml}    <ul>
${itemsHtml}
    </ul>
    ${hasNextPage ? `<p><a href="${escapeHtml(nextPageHref)}">Next Page</a></p>` : ''}
  </main>
  <footer>
    <a href="${escapeHtml(cleanOrigin)}/dmca">DMCA Removal</a> |
    <a href="${escapeHtml(cleanOrigin)}/terms">Terms of Service</a> |
    <a href="${escapeHtml(cleanOrigin)}/privacy">Privacy Policy</a> |
    <a href="${escapeHtml(cleanOrigin)}/sitemap.xml">Sitemap</a>
  </footer>
</body>
</html>`;
}

async function fetchVideoById(videoId) {
  if (!videoId) return null;
  const { url, key } = getSupabaseRestConfig();
  const endpoint =
    `${url}/rest/v1/videos` +
    `?select=id,title,embed_url,thumbnail_url,duration,duration_seconds,category,tags,views,rating,quality,created_at,is_active,health_state,publication_state` +
    `&id=eq.${encodeURIComponent(videoId)}` +
    `&and=(or(is_active.eq.true,is_active.is.null),or(publication_state.eq.published,publication_state.is.null))` +
    `&limit=1`;
  const res = await fetch(endpoint, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' }
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

async function fetchFeaturedMovies(limit = 4) {
  const { url, key } = getSupabaseRestConfig();
  const endpoint =
    `${url}/rest/v1/videos` +
    `?select=id,title,thumbnail_url,category,duration,created_at` +
    `&category=eq.Movies&is_featured=eq.true` +
    `&and=(or(is_active.eq.true,is_active.is.null),or(publication_state.eq.published,publication_state.is.null),or(health_state.neq.quarantined,health_state.is.null))` +
    `&order=created_at.desc&limit=${Math.max(1, Math.min(12, Number(limit) || 4))}`;

  const res = await fetch(endpoint, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' }
  });
  if (!res.ok) return [];
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

async function fetchCatalogPage(category = 'All', page = 1, { sort = 'newest', search = '' } = {}) {
  const { url, key } = getSupabaseRestConfig();
  const pageSize = 20;
  const offset = (Math.max(1, page) - 1) * pageSize;
  const resolved = resolveCatalogSelection(category, search, sort);
  const catFilter = resolved.category && resolved.category !== 'All'
    ? `&category=eq.${encodeURIComponent(resolved.category)}`
    : `&category=neq.Movies`;
  const cleanSearch = String(resolved.search || '').trim();
  const searchFilter = cleanSearch
    ? `&or=(title.ilike.*${encodeURIComponent(cleanSearch)}*,category.ilike.*${encodeURIComponent(cleanSearch)}*)`
    : '';
  const orderCol = resolved.sort === 'views' ? 'views.desc' : resolved.sort === 'rating' ? 'rating.desc' : 'created_at.desc';

  const endpoint =
    `${url}/rest/v1/videos` +
    `?select=id,title,thumbnail_url,category,duration,created_at` +
    `&and=(or(is_active.eq.true,is_active.is.null),or(publication_state.eq.published,publication_state.is.null),or(health_state.neq.quarantined,health_state.is.null))` +
    catFilter +
    searchFilter +
    `&order=${orderCol}&limit=${pageSize}&offset=${offset}`;

  const res = await fetch(endpoint, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' }
  });
  if (!res.ok) return [];
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

function buildBotHtmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': status === 200 ? 'public, max-age=300, s-maxage=900' : 'no-store',
      'Vary': 'User-Agent'
    }
  });
}

export async function handleBotSeoRequest(request, context = { next: () => new Response(null, { status: 204 }) }, deps = {}) {
  const url = new URL(request.url);
  const ua = request.headers.get('user-agent') || '';
  const forceBotPreview = url.searchParams.get('preview_bot') === '1';

  if (!forceBotPreview && !isBotUserAgent(ua)) {
    return context.next();
  }

  const origin = (url.hostname === 'localhost' || url.hostname === '127.0.0.1') ? SITE_ORIGIN : url.origin;
  const fetchVideo = deps.fetchVideoById || fetchVideoById;
  const fetchCatalog = deps.fetchCatalogPage || fetchCatalogPage;

  if (url.pathname === '/dmca' || url.pathname === '/terms' || url.pathname === '/privacy') {
    const html = renderStaticBotHtml({ route: url.pathname.slice(1), origin });
    return buildBotHtmlResponse(html, 200);
  }

  if (url.pathname.startsWith('/watch')) {
    let rawParam = '';
    if (url.pathname.startsWith('/watch/')) {
      rawParam = url.pathname.replace('/watch/', '').split('/')[0];
    } else {
      rawParam = url.searchParams.get('id') || url.searchParams.get('v') || url.searchParams.get('video') || '';
    }
    const videoId = extractVideoIdFromParam(rawParam);
    const video = await fetchVideo(videoId).catch(() => null);
    const html = renderWatchBotHtml(video, origin);
    return buildBotHtmlResponse(html, video ? 200 : 404);
  }

  if (url.pathname === '/') {
    const category = url.searchParams.get('category') || 'All';
    const search = url.searchParams.get('search') || '';
    const sort = url.searchParams.get('sort') || 'newest';
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const shouldIncludeFeatured = (!category || category === 'All') && !search.trim() && page === 1;
    const fetchFeatured = deps.fetchFeaturedMovies || (deps.fetchCatalogPage ? async () => [] : fetchFeaturedMovies);
    const [videos, featuredMovies] = await Promise.all([
      fetchCatalog(category, page, { sort, search }).catch(() => []),
      shouldIncludeFeatured ? fetchFeatured(1).catch(() => []) : Promise.resolve([])
    ]);
    const isEmptyExtraPage = page > 1 && (!Array.isArray(videos) || videos.length === 0);
    const html = renderCatalogBotHtml({ videos, featuredMovies, category, page, search, pageSize: 20, origin });
    return buildBotHtmlResponse(html, isEmptyExtraPage ? 404 : 200);
  }

  return context.next();
}

export default async (request, context) => handleBotSeoRequest(request, context);
