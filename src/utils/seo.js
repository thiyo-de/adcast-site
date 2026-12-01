/**
 * Dynamic SEO & OpenGraph Meta Tag Engine for AdCast
 * Updates document.title, OpenGraph, Twitter Cards, and schema.org/VideoObject JSON-LD.
 */

const SITE_ORIGIN = 'https://hornyleaks.site';
const DEFAULT_TITLE = 'HornyLeaks | Next-Gen Video Streaming';
const DEFAULT_DESCRIPTION = 'Watch free HD video streams, viral clips, trending collections, and featured cinema on HornyLeaks with fast playback.';
const DEFAULT_IMAGE = `${SITE_ORIGIN}/icon.png`;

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

export function buildWatchPath(videoOrId, title = '') {
  if (!videoOrId) return '/';
  const isObj = typeof videoOrId === 'object';
  const id = isObj ? videoOrId.id : videoOrId;
  if (!id) return '/';
  const rawTitle = isObj ? videoOrId.title : title;
  const slug = slugifyTitle(rawTitle);
  const safeId = encodeURIComponent(String(id).trim());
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

function getSafeLocationUrl() {
  if (typeof window === 'undefined' || !window.location?.href) return null;
  try {
    return new URL(window.location.href);
  } catch {
    return null;
  }
}

function isDirectMediaFile(url) {
  return Boolean(url && /\.(mp4|m3u8|webm)(\?.*)?$/i.test(url));
}

function setMetaTag(selector, attrName, attrValue, content) {
  let element = document.querySelector(selector);
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attrName, attrValue);
    document.head.appendChild(element);
  }
  element.setAttribute('content', content);
}

function setLinkTag(rel, href) {
  let element = document.querySelector(`link[rel="${rel}"]`);
  if (!element) {
    element = document.createElement('link');
    element.setAttribute('rel', rel);
    document.head.appendChild(element);
  }
  element.setAttribute('href', href);
}


export function formatIsoDuration(duration) {
  if (!duration) return undefined;

  if (typeof duration === 'string' && duration.startsWith('PT')) {
    return duration;
  }

  if (typeof duration === 'number') {
    const hours = Math.floor(duration / 3600);
    const minutes = Math.floor((duration % 3600) / 60);
    const seconds = Math.floor(duration % 60);
    let iso = 'PT';
    if (hours > 0) iso += `${hours}H`;
    if (minutes > 0 || hours > 0) iso += `${minutes}M`;
    iso += `${seconds}S`;
    return iso;
  }

  if (typeof duration === 'string' && duration.includes(':')) {
    const parts = duration.split(':').map(p => parseInt(p, 10));
    if (parts.length === 2 && !parts.some(isNaN)) {
      return `PT${parts[0]}M${parts[1]}S`;
    }
    if (parts.length === 3 && !parts.some(isNaN)) {
      return `PT${parts[0]}H${parts[1]}M${parts[2]}S`;
    }
  }

  if (typeof duration === 'string') {
    const numMatch = duration.match(/(\d+)/);
    if (numMatch) {
      const mins = parseInt(numMatch[1], 10);
      return `PT${mins}M`;
    }
  }

  return undefined;
}

export function updateVideoSEO(video) {
  if (!video) return;

  const pageTitle = `${video.title} | HornyLeaks`;
  const description = `${video.title} - Watch high-definition ${video.quality || '1080p HD'} ${video.category || 'streaming'} video on HornyLeaks. Rated ${video.rating || 98}% with ${(video.views || 0).toLocaleString()} views.`;
  const imageUrl = video.thumbnail_url || DEFAULT_IMAGE;
  const loc = getSafeLocationUrl();
  const origin = loc?.origin || SITE_ORIGIN;
  const canonicalUrl = `${origin}${buildWatchPath(video)}`;

  // Construct keyword list
  const tagList = Array.isArray(video.tags) ? video.tags : [];
  const baseKeywords = [
    video.title,
    video.category,
    'viral leaks',
    'hd video stream',
    'trending videos',
    'watch online',
    'hornyleaks'
  ];
  const combinedKeywords = Array.from(new Set([...tagList, ...baseKeywords]))
    .filter(Boolean)
    .join(', ');

  // 1. Title, Meta Description & Keywords
  document.title = pageTitle;
  setMetaTag('meta[name="description"]', 'name', 'description', description);
  setMetaTag('meta[name="keywords"]', 'name', 'keywords', combinedKeywords);
  setMetaTag('meta[name="robots"]', 'name', 'robots', 'index, follow');
  setLinkTag('canonical', canonicalUrl);

  // 2. OpenGraph Meta Tags (WhatsApp, Telegram, Facebook, Discord)
  setMetaTag('meta[property="og:title"]', 'property', 'og:title', pageTitle);
  setMetaTag('meta[property="og:description"]', 'property', 'og:description', description);
  setMetaTag('meta[property="og:image"]', 'property', 'og:image', imageUrl);
  setMetaTag('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
  setMetaTag('meta[property="og:type"]', 'property', 'og:type', 'video.other');
  setMetaTag('meta[property="og:site_name"]', 'property', 'og:site_name', 'HornyLeaks');

  // 3. Twitter / X Cards
  setMetaTag('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
  setMetaTag('meta[name="twitter:title"]', 'name', 'twitter:title', pageTitle);
  setMetaTag('meta[name="twitter:description"]', 'name', 'twitter:description', description);
  setMetaTag('meta[name="twitter:image"]', 'name', 'twitter:image', imageUrl);

  // 4. Google / Yandex Rich Snippets: schema.org/VideoObject JSON-LD
  let scriptTag = document.getElementById('adcast-jsonld-video');
  if (!scriptTag) {
    scriptTag = document.createElement('script');
    scriptTag.id = 'adcast-jsonld-video';
    scriptTag.type = 'application/ld+json';
    document.head.appendChild(scriptTag);
  }

  const isoDuration = formatIsoDuration(video.duration);
  const directMediaUrl = [video.stream_url, video.embed_url].find(isDirectMediaFile) || null;
  const playerEmbedUrl = video.embed_url || canonicalUrl;

  const jsonLdData = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    'name': video.title,
    'description': description,
    'thumbnailUrl': [imageUrl],
    'uploadDate': video.created_at || new Date().toISOString(),
    'embedUrl': playerEmbedUrl,
    'keywords': combinedKeywords,
    'genre': video.category || 'Adult Entertainment',
    'isFamilyFriendly': false,
    'interactionStatistic': {
      '@type': 'InteractionCounter',
      'interactionType': { '@type': 'WatchAction' },
      'userInteractionCount': typeof video.views === 'number' ? video.views : 0
    }
  };

  if (directMediaUrl) {
    jsonLdData.contentUrl = directMediaUrl;
  }

  if (isoDuration) {
    jsonLdData.duration = isoDuration;
  }

  scriptTag.textContent = JSON.stringify(jsonLdData);
}

export function set404SEO() {
  document.title = 'Stream Not Found | HornyLeaks';
  setMetaTag('meta[name="robots"]', 'name', 'robots', 'noindex, nofollow');
  setMetaTag('meta[name="description"]', 'name', 'description', 'The requested video stream was not found or was removed.');

  const scriptTag = document.getElementById('adcast-jsonld-video');
  if (scriptTag && scriptTag.parentNode) {
    scriptTag.parentNode.removeChild(scriptTag);
  }
}

export function resetDefaultSEO() {
  const loc = getSafeLocationUrl();
  const origin = loc?.origin || SITE_ORIGIN;
  const params = loc ? new URLSearchParams(loc.search) : new URLSearchParams();
  const activeCategory = params.get('category');
  const activePage = parseInt(params.get('page') || '1', 10);
  const searchTerm = params.get('search');

  const canonicalParams = new URLSearchParams();
  if (activeCategory && activeCategory !== 'All') canonicalParams.set('category', activeCategory);
  if (Number.isFinite(activePage) && activePage > 1) canonicalParams.set('page', String(activePage));
  const canonicalQuery = canonicalParams.toString();
  const canonicalUrl = canonicalQuery ? `${origin}/?${canonicalQuery}` : `${origin}/`;

  const title = activeCategory && activeCategory !== 'All'
    ? `${activeCategory} Videos | HornyLeaks`
    : DEFAULT_TITLE;
  const description = activeCategory && activeCategory !== 'All'
    ? `Browse latest ${activeCategory} HD video streams and curated releases on HornyLeaks.`
    : DEFAULT_DESCRIPTION;

  document.title = title;
  setMetaTag('meta[name="robots"]', 'name', 'robots', searchTerm ? 'noindex, follow' : 'index, follow');
  setMetaTag('meta[name="description"]', 'name', 'description', description);
  setMetaTag('meta[name="keywords"]', 'name', 'keywords', 'viral leaks, hd video stream, trending clips, creator leaks, amateur, hardcore, movies, watch online');
  setLinkTag('canonical', canonicalUrl);
  setMetaTag('meta[property="og:title"]', 'property', 'og:title', title);
  setMetaTag('meta[property="og:description"]', 'property', 'og:description', description);
  setMetaTag('meta[property="og:image"]', 'property', 'og:image', DEFAULT_IMAGE);
  setMetaTag('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
  setMetaTag('meta[property="og:type"]', 'property', 'og:type', 'website');
  setMetaTag('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
  setMetaTag('meta[name="twitter:title"]', 'name', 'twitter:title', title);
  setMetaTag('meta[name="twitter:description"]', 'name', 'twitter:description', description);
  setMetaTag('meta[name="twitter:image"]', 'name', 'twitter:image', DEFAULT_IMAGE);

  const scriptTag = document.getElementById('adcast-jsonld-video');
  if (scriptTag && scriptTag.parentNode) {
    scriptTag.parentNode.removeChild(scriptTag);
  }
}
