import { buildCategoryUrl, buildWatchPath } from '../../src/utils/seo.js';

const DEFAULT_SITE_URL = 'https://hornyleaks.site';
const FALLBACK_SUPABASE_URL = 'https://hrvlgnnetoexdbaaebfo.supabase.co';
const FALLBACK_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhydmxnbm5ldG9leGRiYWFlYmZvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0NzMyMTMsImV4cCI6MjExMDA0OTIxM30.ZtBow6MB1bE4eusuSAjuHredn3FaL6y4dkoWnkK3zhM';

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveDurationSeconds(video) {
  if (typeof video.duration_seconds === 'number' && Number.isFinite(video.duration_seconds) && video.duration_seconds > 0) {
    return Math.min(28800, Math.floor(video.duration_seconds));
  }
  const raw = String(video.duration || '').trim();
  if (raw.includes(':')) {
    const parts = raw.split(':').map((p) => parseInt(p, 10));
    if (parts.length === 3 && !parts.some(isNaN)) return Math.min(28800, parts[0] * 3600 + parts[1] * 60 + parts[2]);
    if (parts.length === 2 && !parts.some(isNaN)) return Math.min(28800, parts[0] * 60 + parts[1]);
  }
  return 600;
}

function isValidHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function isDirectMediaUrl(url) {
  return Boolean(isValidHttpUrl(url) && /\.(mp4|m3u8|webm)(\?.*)?$/i.test(url.trim()));
}

function resolveVideoMediaTagXml(video, watchUrl) {
  const candidates = [video?.stream_url, video?.embed_url]
    .map((u) => (typeof u === 'string' ? u.trim() : ''))
    .filter((u) => isValidHttpUrl(u) && u !== watchUrl);

  const directUrl = candidates.find(isDirectMediaUrl);
  if (directUrl) {
    return `      <video:content_loc>${escapeXml(directUrl)}</video:content_loc>`;
  }

  const embedUrl = candidates[0];
  if (embedUrl) {
    return `      <video:player_loc>${escapeXml(embedUrl)}</video:player_loc>`;
  }

  return '';
}

export function buildSitemapXml(videos = [], siteOrigin = DEFAULT_SITE_URL) {
  const origin = siteOrigin.replace(/\/+$/, '');
  const nowIso = new Date().toISOString();

  const staticPages = [
    { loc: `${origin}/`, changefreq: 'hourly', priority: '1.0' },
    { loc: `${origin}/dmca`, changefreq: 'monthly', priority: '0.3' },
    { loc: `${origin}/terms`, changefreq: 'monthly', priority: '0.3' },
    { loc: `${origin}/privacy`, changefreq: 'monthly', priority: '0.3' }
  ];

  const activeVideos = (videos || []).filter(
    (v) => v && v.is_active !== false && v.health_state !== 'quarantined'
  );

  const categories = Array.from(
    new Set(
      activeVideos
        .map((v) => v?.category)
        .filter((cat) => typeof cat === 'string' && cat.trim() && cat !== 'All')
    )
  );

  const categoryPages = categories.map((cat) => ({
    loc: `${origin}${buildCategoryUrl('', cat)}`,
    changefreq: 'daily',
    priority: '0.8'
  }));

  const staticXml = [...staticPages, ...categoryPages]
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
    )
    .join('\n');

  const videoXml = (videos || [])
    .filter((v) => v && v.id && v.title && v.is_active !== false && v.health_state !== 'quarantined')
    .map((v) => {
      const watchUrl = `${origin}${buildWatchPath(v)}`;
      const thumbUrl = isValidHttpUrl(v.thumbnail_url) ? v.thumbnail_url.trim() : `${origin}/icon.png`;
      const quality = v.quality || '1080p HD';
      const category = v.category || 'Trending';
      const description = `${v.title} — Watch in ${quality} in the ${category} collection on HornyLeaks.`;
      const durationSec = resolveDurationSeconds(v);
      const pubDate = v.created_at ? new Date(v.created_at).toISOString() : nowIso;
      const ratingNum = typeof v.rating === 'number' && v.rating > 0 ? Math.min(5, Math.max(0, v.rating / 20)) : 4.8;
      const viewsNum = typeof v.views === 'number' && v.views >= 0 ? Math.floor(v.views) : 0;
      const mediaTagXml = resolveVideoMediaTagXml(v, watchUrl);

      if (!mediaTagXml) {
        return `  <url>
    <loc>${escapeXml(watchUrl)}</loc>
    <lastmod>${escapeXml(pubDate)}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>`;
      }

      const tagsXml = (Array.isArray(v.tags) ? v.tags : [])
        .slice(0, 12)
        .filter(Boolean)
        .map((tag) => `      <video:tag>${escapeXml(tag)}</video:tag>`)
        .join('\n');

      return `  <url>
    <loc>${escapeXml(watchUrl)}</loc>
    <lastmod>${escapeXml(pubDate)}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
    <video:video>
      <video:thumbnail_loc>${escapeXml(thumbUrl)}</video:thumbnail_loc>
      <video:title>${escapeXml(v.title)}</video:title>
      <video:description>${escapeXml(description)}</video:description>
${mediaTagXml}
      <video:duration>${durationSec}</video:duration>
      <video:rating>${ratingNum.toFixed(1)}</video:rating>
      <video:view_count>${viewsNum}</video:view_count>
      <video:publication_date>${escapeXml(pubDate)}</video:publication_date>
      <video:family_friendly>${category === 'Movies' ? 'yes' : 'no'}</video:family_friendly>
      <video:category>${escapeXml(category)}</video:category>
${tagsXml}
    </video:video>
  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${staticXml}
${videoXml}
</urlset>
`;
}

export async function fetchActiveVideosFromSupabase(fetchImpl = fetch) {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || FALLBACK_SUPABASE_URL).replace(/\/+$/, '');
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    FALLBACK_ANON_KEY;

  const pageSize = 500;
  const maxUrlsetRows = 45000;
  const allVideos = [];

  for (let offset = 0; offset < maxUrlsetRows; offset += pageSize) {
    const endpoint =
      `${supabaseUrl}/rest/v1/videos` +
      `?select=id,title,embed_url,thumbnail_url,duration,duration_seconds,category,tags,views,rating,quality,created_at,is_active,health_state,publication_state` +
      `&and=(or(is_active.eq.true,is_active.is.null),or(publication_state.eq.published,publication_state.is.null),or(health_state.neq.quarantined,health_state.is.null))` +
      `&order=created_at.desc` +
      `&limit=${pageSize}&offset=${offset}`;

    const res = await fetchImpl(endpoint, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: 'application/json'
      }
    });

    if (!res.ok) {
      throw new Error(`Supabase sitemap fetch failed (HTTP ${res.status})`);
    }
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    allVideos.push(...rows);
    if (rows.length < pageSize) break;
  }

  return allVideos;
}

export async function generateSitemapResponse(req, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  try {
    const reqUrl = new URL(req.url);
    const origin =
      reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1'
        ? DEFAULT_SITE_URL
        : reqUrl.origin;

    const videos = await fetchActiveVideosFromSupabase(fetchImpl);
    const xml = buildSitemapXml(videos, origin);

    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=1800, stale-while-revalidate=3600'
      }
    });
  } catch (err) {
    return new Response('Sitemap temporarily unavailable', {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  }
}

export default async (req) => generateSitemapResponse(req);
