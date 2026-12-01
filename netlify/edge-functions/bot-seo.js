import {
  SITE_NAME,
  SITE_ORIGIN,
  BOT_NAV_CATEGORIES,
  getCatalogSeoMeta,
  buildWebsiteJsonLd
} from '../../src/constants/seoCopy.js';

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
  const keywords = Array.from(new Set([...tags, video.title, category, 'trending indian leaks', 'onlyfans leaks', 'fuck leaks video', 'hd video stream', 'watch online', 'hornyleaks'])).filter(Boolean).join(', ');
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
    isFamilyFriendly: false,
    interactionStatistic: {
      '@type': 'InteractionCounter',
      interactionType: { '@type': 'WatchAction' },
      userInteractionCount: typeof video.views === 'number' ? video.views : 0
    }
  };
  if (directMediaUrl) jsonLd.contentUrl = directMediaUrl;
  if (isoDuration) jsonLd.duration = isoDuration;

  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="keywords" content="${escapeHtml(keywords)}" />
  <meta name="robots" content="index, follow" />
  <meta name="rating" content="RTA-5042-1996-1404-40-54-adult" />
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
      <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(video.title)}" />
      <p>${escapeHtml(description)}</p>
      <p>Category: <a href="${escapeHtml(cleanOrigin)}/?category=${encodeURIComponent(category)}">${escapeHtml(category)}</a></p>
      <p><a href="${escapeHtml(cleanOrigin)}/">Browse All Streams on HornyLeaks</a></p>
    </article>
  </main>
</body>
</html>`;
}

export function renderCatalogBotHtml({ videos = [], category = 'All', page = 1, origin = SITE_ORIGIN }) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const isSpecificCat = category && category !== 'All';
  const params = new URLSearchParams();
  if (isSpecificCat) params.set('category', category);
  if (page > 1) params.set('page', String(page));
  const queryStr = params.toString();
  const canonicalUrl = queryStr ? `${cleanOrigin}/?${queryStr}` : `${cleanOrigin}/`;

  const { title, description, keywords } = getCatalogSeoMeta(isSpecificCat ? category : 'All');
  const imageUrl = `${cleanOrigin}/icon.png`;
  const safeWebsiteJsonLd = JSON.stringify(buildWebsiteJsonLd(cleanOrigin)).replace(/</g, '\\u003c');

  const itemsHtml = (videos || [])
    .map((v) => {
      const href = `${cleanOrigin}${buildWatchPath(v)}`;
      return `      <li><a href="${escapeHtml(href)}">${escapeHtml(v.title)}</a> (${escapeHtml(v.category || 'Stream')} • ${escapeHtml(v.duration || 'HD')})</li>`;
    })
    .join('\n');

  const categoriesHtml = BOT_NAV_CATEGORIES
    .map((cat) => `<a href="${escapeHtml(cleanOrigin)}/?category=${encodeURIComponent(cat)}">${escapeHtml(cat)}</a>`)
    .join(' | ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="keywords" content="${escapeHtml(keywords)}" />
  <meta name="robots" content="index, follow" />
  <meta name="rating" content="RTA-5042-1996-1404-40-54-adult" />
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
    <ul>
${itemsHtml}
    </ul>
    <p><a href="${escapeHtml(cleanOrigin)}/?page=${page + 1}${isSpecificCat ? `&category=${encodeURIComponent(category)}` : ''}">Next Page</a></p>
  </main>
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

async function fetchCatalogPage(category = 'All', page = 1) {
  const { url, key } = getSupabaseRestConfig();
  const pageSize = 20;
  const offset = (Math.max(1, page) - 1) * pageSize;
  const catFilter = category && category !== 'All'
    ? `&category=eq.${encodeURIComponent(category)}`
    : `&category=neq.Movies`;

  const endpoint =
    `${url}/rest/v1/videos` +
    `?select=id,title,category,duration,created_at` +
    `&and=(or(is_active.eq.true,is_active.is.null),or(publication_state.eq.published,publication_state.is.null),or(health_state.neq.quarantined,health_state.is.null))` +
    catFilter +
    `&order=created_at.desc&limit=${pageSize}&offset=${offset}`;

  const res = await fetch(endpoint, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' }
  });
  if (!res.ok) return [];
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

export default async (request, context) => {
  const url = new URL(request.url);
  const ua = request.headers.get('user-agent') || '';
  const forceBotPreview = url.searchParams.get('preview_bot') === '1';

  if (!forceBotPreview && !isBotUserAgent(ua)) {
    return context.next();
  }

  const origin = (url.hostname === 'localhost' || url.hostname === '127.0.0.1') ? SITE_ORIGIN : url.origin;

  if (url.pathname.startsWith('/watch')) {
    let rawParam = '';
    if (url.pathname.startsWith('/watch/')) {
      rawParam = url.pathname.replace('/watch/', '').split('/')[0];
    } else {
      rawParam = url.searchParams.get('id') || url.searchParams.get('v') || url.searchParams.get('video') || '';
    }
    const videoId = extractVideoIdFromParam(rawParam);
    const video = await fetchVideoById(videoId).catch(() => null);
    const html = renderWatchBotHtml(video, origin);
    return new Response(html, {
      status: video ? 200 : 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=900'
      }
    });
  }

  if (url.pathname === '/') {
    const category = url.searchParams.get('category') || 'All';
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const videos = await fetchCatalogPage(category, page).catch(() => []);
    const html = renderCatalogBotHtml({ videos, category, page, origin });
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=900'
      }
    });
  }

  return context.next();
};
