// Shared Netlify Functions helper: Admin JWT validation + server fallback config
export const FALLBACK_SUPABASE_URL = 'https://hrvlgnnetoexdbaaebfo.supabase.co';
export const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhydmxnbm5ldG9leGRiYWFlYmZvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0NzMyMTMsImV4cCI6MjExMDA0OTIxM30.ZtBow6MB1bE4eusuSAjuHredn3FaL6y4dkoWnkK3zhM';

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    }
  });
}

export function resolveSupabaseConfig() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || FALLBACK_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    FALLBACK_SUPABASE_ANON_KEY;

  return { supabaseUrl, supabaseKey };
}

export function resolveGithubConfig() {
  const token = process.env.GITHUB_PAT || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const repo = process.env.GITHUB_REPOSITORY || 'thiyo-de/adcast-site';
  return { token, repo };
}

export async function verifyAdminRequest(req, options = {}) {
  const {
    forbiddenMessage = 'Administrator authorization required.',
    fetchImpl = fetch
  } = options;

  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!token) {
    return {
      ok: false,
      response: jsonResponse({
        ok: false,
        status: 'unauthorized',
        message: 'Missing authorization token.'
      }, 401)
    };
  }

  const { supabaseUrl, supabaseKey } = resolveSupabaseConfig();

  try {
    const userRes = await fetchImpl(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey
      }
    });

    if (!userRes.ok) {
      return {
        ok: false,
        response: jsonResponse({
          ok: false,
          status: 'unauthorized',
          message: 'Invalid or expired administrator session.'
        }, 401)
      };
    }

    const userData = await userRes.json().catch(() => ({}));
    const isAdmin =
      userData.email === 'admin@hornyleaks.site' ||
      userData.app_metadata?.role === 'admin';

    if (!isAdmin) {
      return {
        ok: false,
        response: jsonResponse({
          ok: false,
          status: 'forbidden',
          message: forbiddenMessage
        }, 403)
      };
    }

    return {
      ok: true,
      user: userData,
      token,
      supabaseUrl,
      supabaseKey
    };
  } catch (err) {
    console.error('[AUTH ERROR]', err);
    return {
      ok: false,
      response: jsonResponse({
        ok: false,
        status: 'unauthorized',
        message: 'Authentication verification service error.'
      }, 401)
    };
  }
}
