// Netlify Serverless Function: Dynamic Stream Resolver (SSRF-hardened)
import { buildStreamCorsHeaders, resolveStreamTarget } from './_streamResolver.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: buildStreamCorsHeaders(req.headers)
    });
  }

  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), {
      status: 405,
      headers: buildStreamCorsHeaders(req.headers, { 'Cache-Control': 'no-store' })
    });
  }

  const urlObj = new URL(req.url);
  const targetUrl = urlObj.searchParams.get('url');
  const result = await resolveStreamTarget(targetUrl);

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: buildStreamCorsHeaders(req.headers, {
      'Cache-Control': result.cacheControl || 'no-store'
    })
  });
};
