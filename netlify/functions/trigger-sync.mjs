// Netlify Serverless Function: Trigger GitHub Actions crawler auto-sync
import { jsonResponse, resolveGithubConfig, verifyAdminRequest } from './_adminAuth.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  // 1. Authorization Verification
  const authResult = await verifyAdminRequest(req, {
    forbiddenMessage: 'Administrator authorization required to trigger crawler sync.'
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  // 2. Parse Trigger Parameters (source_id & correlation token)
  let requestBody = {};
  try {
    requestBody = await req.json();
  } catch {}

  const sourceId = requestBody.source_id ? String(requestBody.source_id).trim() : 'all';
  const correlationId = `sync_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

  // 3. Check for GitHub PAT in server environment
  const { token: githubToken, repo: githubRepo } = resolveGithubConfig();
  if (!githubToken) {
    return jsonResponse({
      ok: false,
      status: 'unconfigured',
      message: 'GITHUB_TOKEN is not configured on Netlify. Trigger the workflow manually from GitHub Actions or set GITHUB_TOKEN.'
    }, 501);
  }

  // 4. Dispatch GitHub Actions workflow with correlation ID and source_id inputs
  try {
    const ghRes = await fetch(`https://api.github.com/repos/${githubRepo}/actions/workflows/auto-sync.yml/dispatches`, {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        'Authorization': `Bearer ${githubToken}`,
        'User-Agent': 'AdCast-Admin-Sync-Dispatcher'
      },
      body: JSON.stringify({
        ref: 'main',
        inputs: {
          source_id: sourceId,
          correlation_id: correlationId
        }
      })
    });

    if (ghRes.status === 204 || ghRes.ok) {
      let dispatchMessage = `GitHub Actions workflow auto-sync.yml dispatched for source "${sourceId}".`;
      if (sourceId === 'all') {
        dispatchMessage = 'GitHub Actions workflow auto-sync.yml dispatched for all active sources.';
      } else if (sourceId === '__health_only__') {
        dispatchMessage = 'GitHub Actions workflow auto-sync.yml dispatched for full stream health audit.';
      }

      return jsonResponse({
        ok: true,
        status: 'dispatched',
        jobId: correlationId,
        correlationId,
        sourceId,
        message: dispatchMessage
      }, 200);
    }

    const ghData = await ghRes.json().catch(() => ({}));
    return jsonResponse({
      ok: false,
      status: 'error',
      message: ghData.message || `GitHub API returned ${ghRes.status}`
    }, ghRes.status);
  } catch (err) {
    return jsonResponse({
      ok: false,
      status: 'error',
      message: err.message
    }, 500);
  }
};
