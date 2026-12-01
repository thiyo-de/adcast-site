// Netlify Serverless Function: Poll GitHub Actions run status, step progress, and plain-text runner logs
import { jsonResponse, resolveGithubConfig, verifyAdminRequest } from './_adminAuth.mjs';

const ANSI_ESCAPE_REGEX = /\x1b\[[0-9;]*[a-zA-Z]/g;

export function findMatchingWorkflowRun(runs = [], correlationId = '') {
  if (!Array.isArray(runs) || runs.length === 0) return null;

  const trimmed = String(correlationId || '').trim();
  if (trimmed) {
    return (
      runs.find((run) => {
        const haystacks = [run?.name, run?.display_title];
        return haystacks.some((val) => typeof val === 'string' && val.includes(trimmed));
      }) || null
    );
  }

  return runs[0] || null;
}

export function sanitizeAndTailLogs(rawText = '', { maxLines = 260, maxChars = 48000 } = {}) {
  if (!rawText) return '';
  const stripped = String(rawText)
    .replace(ANSI_ESCAPE_REGEX, '')
    .replace(/\r\n/g, '\n');

  const lines = stripped.split('\n');
  const slicedLines = lines.length > maxLines ? lines.slice(lines.length - maxLines) : lines;
  let result = slicedLines.join('\n').trimEnd();

  if (result.length > maxChars) {
    result = result.slice(result.length - maxChars);
  }
  return result;
}

export function formatSyncStatusPayload({
  run,
  jobs = [],
  correlationId = '',
  logs = '',
  logsAvailable = false
}) {
  const primaryJob = Array.isArray(jobs) && jobs.length > 0 ? jobs[0] : null;
  const steps = Array.isArray(primaryJob?.steps)
    ? primaryJob.steps.map((step) => ({
        number: step.number,
        name: step.name,
        status: step.status,
        conclusion: step.conclusion || null,
        startedAt: step.started_at || null,
        completedAt: step.completed_at || null
      }))
    : [];

  return {
    ok: true,
    matched: Boolean(run),
    correlationId: correlationId || null,
    run: run
      ? {
          id: run.id,
          runNumber: run.run_number,
          name: run.name || run.display_title || '',
          status: run.status,
          conclusion: run.conclusion || null,
          event: run.event || '',
          htmlUrl: run.html_url || '',
          createdAt: run.created_at || null,
          updatedAt: run.updated_at || null
        }
      : null,
    job: primaryJob
      ? {
          id: primaryJob.id,
          name: primaryJob.name,
          status: primaryJob.status,
          conclusion: primaryJob.conclusion || null,
          startedAt: primaryJob.started_at || null,
          completedAt: primaryJob.completed_at || null
        }
      : null,
    steps,
    logsAvailable,
    logs
  };
}

async function fetchGithubJson(url, token, fetchImpl = fetch) {
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github.v3+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'AdCast-Admin-Sync-Status'
    }
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/**
 * Download plain-text GitHub job logs without leaking Authorization onto the signed blob redirect.
 */
export async function fetchJobLogsPlainText(jobId, githubRepo, githubToken, fetchImpl = fetch) {
  if (!jobId) return { logsAvailable: false, logs: '' };

  const initialRes = await fetchImpl(`https://api.github.com/repos/${githubRepo}/actions/jobs/${jobId}/logs`, {
    headers: {
      Accept: 'application/vnd.github.v3+json',
      Authorization: `Bearer ${githubToken}`,
      'User-Agent': 'AdCast-Admin-Sync-Status'
    },
    redirect: 'manual'
  });

  if (initialRes.status >= 300 && initialRes.status < 400) {
    const signedUrl = initialRes.headers.get('location');
    if (!signedUrl) {
      return { logsAvailable: false, logs: '' };
    }
    const blobRes = await fetchImpl(signedUrl);
    if (!blobRes.ok) {
      return { logsAvailable: false, logs: '' };
    }
    const raw = await blobRes.text();
    return { logsAvailable: true, logs: sanitizeAndTailLogs(raw) };
  }

  if (initialRes.ok) {
    const raw = await initialRes.text();
    return { logsAvailable: true, logs: sanitizeAndTailLogs(raw) };
  }

  return { logsAvailable: false, logs: '' };
}

export default async (req, context) => {
  if (req.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }

  const authResult = await verifyAdminRequest(req, {
    forbiddenMessage: 'Administrator authorization required to inspect sync status.'
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  const { token: githubToken, repo: githubRepo } = resolveGithubConfig();
  if (!githubToken) {
    return jsonResponse({
      ok: false,
      status: 'unconfigured',
      message: 'GITHUB_TOKEN is not configured on Netlify.'
    }, 501);
  }

  const reqUrl = new URL(req.url);
  const correlationId = (reqUrl.searchParams.get('correlation_id') || '').trim();
  const runIdParam = (reqUrl.searchParams.get('run_id') || '').trim();
  const includeLogs = reqUrl.searchParams.get('include_logs') !== 'false';

  try {
    let matchedRun = null;

    if (runIdParam && /^\d+$/.test(runIdParam)) {
      const runLookup = await fetchGithubJson(
        `https://api.github.com/repos/${githubRepo}/actions/runs/${runIdParam}`,
        githubToken
      );
      if (runLookup.ok && runLookup.data?.id) {
        matchedRun = runLookup.data;
      } else if (runLookup.status !== 404) {
        return jsonResponse({
          ok: false,
          status: 'error',
          message: runLookup.data?.message || `GitHub API returned ${runLookup.status}`
        }, runLookup.status);
      }
    }

    if (!matchedRun) {
      const runsLookup = await fetchGithubJson(
        `https://api.github.com/repos/${githubRepo}/actions/workflows/auto-sync.yml/runs?per_page=15`,
        githubToken
      );
      if (!runsLookup.ok) {
        return jsonResponse({
          ok: false,
          status: 'error',
          message: runsLookup.data?.message || `GitHub API returned ${runsLookup.status}`
        }, runsLookup.status);
      }
      matchedRun = findMatchingWorkflowRun(runsLookup.data?.workflow_runs || [], correlationId);
    }

    if (!matchedRun) {
      return jsonResponse({
        ok: true,
        matched: false,
        status: 'waiting_for_runner',
        correlationId: correlationId || null,
        run: null,
        job: null,
        steps: [],
        logsAvailable: false,
        logs: ''
      }, 200);
    }

    const jobsLookup = await fetchGithubJson(
      `https://api.github.com/repos/${githubRepo}/actions/runs/${matchedRun.id}/jobs`,
      githubToken
    );

    const jobs = jobsLookup.ok ? (jobsLookup.data?.jobs || []) : [];
    const primaryJob = jobs[0] || null;

    let logsResult = { logsAvailable: false, logs: '' };
    if (includeLogs && primaryJob?.id && matchedRun.status === 'completed') {
      logsResult = await fetchJobLogsPlainText(primaryJob.id, githubRepo, githubToken);
    }

    return jsonResponse(
      formatSyncStatusPayload({
        run: matchedRun,
        jobs,
        correlationId,
        logs: logsResult.logs,
        logsAvailable: logsResult.logsAvailable
      }),
      200
    );
  } catch (err) {
    return jsonResponse({
      ok: false,
      status: 'error',
      message: err.message
    }, 500);
  }
};
