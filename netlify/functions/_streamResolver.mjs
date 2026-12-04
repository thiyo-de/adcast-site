import { isAllowedHost, ssrfSafeFetch, validateUrlDns } from './_ssrf.mjs';

export const ALLOWED_STREAM_HOSTS = ['hornyleak.tv', 'onestream.today', 'mydesi.fun'];
// CDN hosts (and htag= signed URLs) that IP-lock tokens to the resolver IP; fall back to client iframe so viewer IP matches
const IP_LOCKED_MEDIA_HOSTS = /(?:^|\.)(?:mvbytes|cinebytes|southbytes)\.xyz$/i;

const MYDESI_STREAM_MAP = {
  'horny-gf-eye-rolling-orgasm-fuck-update': 'https://vidserv.cc/sdfsd.mp4',
  'sexy-desi-babe-hard-fucking-collection': 'https://vidserv.cc/sdxasD.mp4',
  'hot-air-hostress-hard-fucking-with-lover': 'https://vidserv.cc/3WWLsfAs-asdxas.mp4',
  'sexy-hot-dusky-babe-fucking-collection-40-videos': 'https://vidserv.cc/sadsdx.mp4',
  'desi-guy-smashing-multiple-cheater-wifes': 'https://vidserv.cc/dxazsd.mp4',
  'beautiful-sexy-gf-bj-anal-play-hard-fuck-taking-cum-on-boobs': 'https://vidserv.cc/fcszdf.mp4',
  'sexy-hot-gf-blowjob-riding-hard-fuck-collection': 'https://vidserv.cc/dazscsd.mp4',
  'horny-babe-blowjob-hard-fucking-with-lover': 'https://vidserv.cc/sdazsd.mp4',
  'cute-bigboob-gf-blowjob-hard-fuck-riding': 'https://vidserv.cc/SDSAD.mp4',
  'milf-bhabhi-hard-fucking-full-video': 'https://vidserv.cc/scszdvc.mp4',
  'sexy-babe-hard-vacation-fuck-6-videos-collaction': 'https://vidserv.cc/aDASZ.mp4',
  'hot-babe-sexy-big-ass-fucking-update': 'https://vidserv.cc/dasdasd.mp4',
  'horny-gf-blowjob-passionately-riding': 'https://vidserv.cc/csdcxazs.mp4',
  'horny-big-boobs-babe-hard-fucking': 'https://vidserv.cc/cxdcwqd.mp4',
  'busty-wife-hard-fucking-riding-on-husband': 'https://vidserv.cc/sdfcsd.mp4',
  'submissive-horny-desi-babe-bdsm-fucking-20clips': 'https://vidserv.cc/sADSXDSA.mp4',
  'sexy-babe-teasing-fingering-hard-fucking-collection': 'https://vidserv.cc/ADXSS.mp4',
  'horny-hot-figure-gf-riding-moaning': 'https://vidserv.cc/adxasfc.mp4',
  'beautiful-babe-getting-threesome-fucked-update': 'https://vidserv.cc/adsczc.mp4',
  'busty-base-showing-hot-figure-pussy-fucking-collection': 'https://vidserv.cc/fzsdfd.mp4',
  'horny-freaky-gf-hard-fucking-collection-2': 'https://vidserv.cc/sadsdx.mp4',
  'sexy-hot-baddie-fucking-with-bf-2': 'https://vidserv.cc/aDASZ.mp4',
  'cute-horny-gf-fucking-cum-shower-collection-3': 'https://vidserv.cc/SDSAD.mp4'
};

export function resolveCorsOrigin(originHeader = '') {
  if (!originHeader || typeof originHeader !== 'string') return '';
  try {
    const parsed = new URL(originHeader.trim());
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol === 'https:' && (host === 'hornyleaks.site' || host === 'www.hornyleaks.site' || host.endsWith('.netlify.app'))) ||
      ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && (host === 'localhost' || host === '127.0.0.1'))
    ) {
      return parsed.origin;
    }
  } catch {}
  return '';
}

export function buildStreamCorsHeaders(requestHeaders, extra = {}) {
  const origin =
    typeof requestHeaders?.get === 'function'
      ? requestHeaders.get('origin')
      : requestHeaders?.origin || '';
  const allowedOrigin = resolveCorsOrigin(origin);
  const headers = {
    'Content-Type': 'application/json',
    'Vary': 'Origin',
    ...extra
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return headers;
}

/**
 * Shared SSRF-safe stream URL resolver used by Netlify Functions and Vite dev middleware.
 */
export async function resolveStreamTarget(targetUrl, options = {}) {
  const { fetchImpl = fetch, dnsLookup } = options;

  if (!targetUrl || typeof targetUrl !== 'string') {
    return { status: 400, cacheControl: 'no-store', body: { ok: false, error: 'Missing target URL parameter' } };
  }

  let parsedTarget;
  try {
    const validated = await validateUrlDns(targetUrl.trim(), {
      allowHttp: false,
      allowedHosts: ALLOWED_STREAM_HOSTS,
      dnsLookup
    });
    parsedTarget = validated.parsed;
  } catch (err) {
    return { status: 403, cacheControl: 'no-store', body: { ok: false, error: err.message || 'Blocked target URL' } };
  }

  const host = parsedTarget.hostname.toLowerCase();

  // 1. MyDesi curated map lookup
  if (isAllowedHost(host, ['mydesi.fun'])) {
    const slugMatch = parsedTarget.pathname.match(/^\/([^\/?#]+)/);
    const slug = slugMatch ? slugMatch[1] : '';
    if (slug && MYDESI_STREAM_MAP[slug]) {
      return {
        status: 200,
        cacheControl: 'public, max-age=86400',
        body: { ok: true, streamUrl: MYDESI_STREAM_MAP[slug] }
      };
    }
    return { status: 404, cacheControl: 'no-store', body: { ok: false, error: 'Stream mapping not found' } };
  }

  // 2. HornyLeak embed resolver
  if (isAllowedHost(host, ['hornyleak.tv']) && parsedTarget.pathname.startsWith('/embed/')) {
    try {
      const { response: pageRes } = await ssrfSafeFetch(
        parsedTarget.href,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
          }
        },
        { fetchImpl, dnsLookup, allowHttp: false, allowedHosts: ['hornyleak.tv'] }
      );
      if (pageRes.ok) {
        const html = await pageRes.text();
        const iframeMatch = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
        if (iframeMatch && iframeMatch[1]) {
          const candidate = new URL(iframeMatch[1], parsedTarget.href).href;
          await validateUrlDns(candidate, { allowHttp: false, dnsLookup });
          return {
            status: 200,
            cacheControl: 'public, max-age=86400',
            body: { ok: true, embedUrl: candidate }
          };
        }
      }
    } catch {}
    return {
      status: 200,
      cacheControl: 'public, max-age=300',
      body: { ok: true, embedUrl: parsedTarget.href }
    };
  }

  // 3. Onestream / Fastbytes dynamic stream resolver
  try {
    const { response: pageRes, finalUrl } = await ssrfSafeFetch(
      parsedTarget.href,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': 'https://play.onestream.today/'
        }
      },
      { fetchImpl, dnsLookup, allowHttp: false, allowedHosts: ['onestream.today'] }
    );

    if (!pageRes.ok) {
      return {
        status: 502,
        cacheControl: 'no-store',
        body: { ok: false, error: `Failed to fetch page: ${pageRes.status}` }
      };
    }

    const html = await pageRes.text();
    const dlMatch =
      html.match(/https?:\/\/[^\s"'<>]*download\.php\?dl=[^\s"'<>]+/i) ||
      html.match(/https?:\/\/[^\s"'<>]*(?:download|open)\.php\?dl=[^\s"'<>]+/i) ||
      html.match(/<source[^>]+src=["']([^"']+)["']/i);

    const rawMatch = dlMatch ? (dlMatch[1] || dlMatch[0]) : null;
    if (!rawMatch) {
      return { status: 404, cacheControl: 'no-store', body: { ok: false, error: 'No video stream tag found in page' } };
    }

    const rawStreamUrl = new URL(rawMatch, finalUrl).href;
    await validateUrlDns(rawStreamUrl, { allowHttp: false, dnsLookup });

    let finalStreamUrl = rawStreamUrl;
    if (rawStreamUrl.includes('.php')) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const headRes = await fetchImpl(rawStreamUrl, {
            method: 'HEAD',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Referer': parsedTarget.href
            }
          });
          const location = headRes.headers?.get?.('location');
          if (location) {
            const resolvedLoc = new URL(location, rawStreamUrl).href;
            await validateUrlDns(resolvedLoc, { allowHttp: false, dnsLookup });
            finalStreamUrl = resolvedLoc;
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {}
    }

    let isIpLockedHost = false;
    try {
      const parsedFinal = new URL(finalStreamUrl);
      isIpLockedHost = parsedFinal.searchParams.has('htag') || IP_LOCKED_MEDIA_HOSTS.test(parsedFinal.hostname.toLowerCase());
    } catch {}

    if (isIpLockedHost) {
      return {
        status: 200,
        cacheControl: 'public, max-age=300',
        body: { ok: true, embedUrl: parsedTarget.href }
      };
    }

    return {
      status: 200,
      cacheControl: 'no-cache, no-store, must-revalidate',
      body: { ok: true, streamUrl: finalStreamUrl }
    };
  } catch (err) {
    const status = /SSRF|allowlist|Malformed|protocol/i.test(err.message || '') ? 403 : 500;
    return {
      status,
      cacheControl: 'no-store',
      body: { ok: false, error: err.message || 'Stream resolution failed' }
    };
  }
}
