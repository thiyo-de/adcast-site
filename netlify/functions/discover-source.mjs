import { validateUrlDns } from './_ssrf.mjs';
import { verifyAdminRequest } from './_adminAuth.mjs';

// Netlify Serverless Function: Autonomous Source Discovery
export default async (req, context) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // 1. Authorization Verification (Strict Admin Role Required)
  const authResult = await verifyAdminRequest(req, {
    forbiddenMessage: 'Administrator privileges required for crawler source discovery.'
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  // 2. Parse Target URL
  let targetUrl = '';
  try {
    const body = await req.json();
    targetUrl = body.targetUrl || '';
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, message: 'Invalid JSON request body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  if (!targetUrl || !targetUrl.trim()) {
    return new Response(JSON.stringify({ ok: false, message: 'Target URL is required.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  let url = targetUrl.trim();
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `https://${url}`;
  }

  // 3. SSRF Defense: Validate URL and Resolve DNS
  try {
    await validateUrlDns(url);
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      status: 'ssrf_blocked',
      message: err.message
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  // 4. Probe Destination with Manual Redirect Validation (Max 3 Hops)
  let currentUrl = url;
  let res = null;
  let redirectCount = 0;
  const maxRedirects = 3;

  try {
    while (redirectCount <= maxRedirects) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);

      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8'
        }
      });
      clearTimeout(timeout);

      // Handle HTTP redirects: Validate target IP address before following hop
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;

        const nextUrl = new URL(location, currentUrl).href;
        await validateUrlDns(nextUrl);
        currentUrl = nextUrl;
        redirectCount++;
        continue;
      }

      break;
    }
  } catch (probeErr) {
    return new Response(JSON.stringify({
      ok: false,
      status: 'probe_error',
      message: probeErr.message || 'Failed connecting to target destination.'
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {

    const contentType = res.headers.get('content-type') || '';
    const textData = await res.text().catch(() => '');

    // Check Cloudflare / Bot Protection using the single-read body buffer
    const cfMitigated = res.headers.get('cf-mitigated') || '';
    if (cfMitigated.toLowerCase().includes('challenge') || res.status === 403 || res.status === 503) {
      if (textData.includes('cf-browser-verification') || textData.includes('challenge-platform') || textData.includes('Turnstile')) {
        return new Response(JSON.stringify({
          ok: false,
          status: 'blocked_challenge',
          message: 'Website is protected by Cloudflare bot protection / Turnstile challenge.'
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    // Check JSON API
    if (contentType.includes('application/json') || (textData.startsWith('{') && textData.endsWith('}'))) {
      try {
        const json = JSON.parse(textData);
        return new Response(JSON.stringify({
          ok: true,
          detectedType: 'json_api',
          recommendedUrl: url,
          confidence: 'high',
          details: { message: 'Direct JSON video API detected.' }
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      } catch (e) {}
    }

    // Check XML / MRSS Feed
    if (contentType.includes('xml') || textData.includes('<rss') || textData.includes('<feed')) {
      return new Response(JSON.stringify({
        ok: true,
        detectedType: 'mrss_feed',
        recommendedUrl: url,
        confidence: 'high',
        details: { message: 'MRSS video feed detected.' }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Check Dedicated CriollasX (before WordPress generic /feed/ detection)
    if (url.toLowerCase().includes('criollasx') || textData.includes('thumb-block video-preview-item')) {
      return new Response(JSON.stringify({
        ok: true,
        detectedType: 'criollasx',
        recommendedUrl: url,
        confidence: 'high',
        details: { message: 'Matched dedicated CriollasX OnlyFans/Latina video platform.' }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Check Dedicated HornyLeak
    if (url.includes('hornyleak') || textData.includes('hornyleak.tv/embed')) {
      return new Response(JSON.stringify({
        ok: true,
        detectedType: 'hornyleak',
        recommendedUrl: url,
        confidence: 'high',
        details: { message: 'Matched dedicated HornyLeak video platform.' }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Check Linked Feed in HTML head
    const feedMatch = textData.match(/<link[^>]+(?:type=["']application\/(?:rss\+xml|atom\+xml)["'])[^>]+href=["']([^"']+)["']/i);
    if (feedMatch && feedMatch[1]) {
      const feedUrl = new URL(feedMatch[1], url).href;
      return new Response(JSON.stringify({
        ok: true,
        detectedType: 'mrss_feed',
        recommendedUrl: feedUrl,
        confidence: 'high',
        details: { message: `Discovered linked feed at ${feedUrl}` }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Check Common Video HTML Card patterns
    if (textData.includes('class="video') || textData.includes('thumb') || textData.includes('/embed/')) {
      return new Response(JSON.stringify({
        ok: true,
        detectedType: 'html_scrape',
        recommendedUrl: url,
        confidence: 'medium',
        details: { message: 'HTML video catalog cards detected.' }
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({
      ok: false,
      status: 'unsupported',
      message: 'Could not automatically identify standard video catalog cards or feeds. Please specify source type manually.'
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (err) {
    return new Response(JSON.stringify({
      ok: false,
      status: 'error',
      message: err.message || 'Error occurred while probing destination.'
    }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};
