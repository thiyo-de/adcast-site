import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import {
  selectStreamsForAudit,
  selectDeadStreamsForRecheck,
  runWithHostConcurrency,
  DEAD_RECHECK_COOLDOWN_MS
} from '../adcast-sync-engine/src/healthChecker.js';
import {
  FALLBACK_SUPABASE_URL,
  verifyAdminRequest
} from '../netlify/functions/_adminAuth.mjs';
import {
  findMatchingWorkflowRun,
  sanitizeAndTailLogs,
  fetchJobLogsPlainText
} from '../netlify/functions/sync-status.mjs';

test('selectStreamsForAudit prioritizes flaky/unverified streams and rotates oldest healthy up to batchLimit', () => {
  const nowMs = Date.parse('2026-12-01T12:00:00Z');
  const videos = [
    { id: 'h-new', health_state: 'healthy', last_health_check_at: '2026-12-01T11:30:00Z' },
    { id: 'h-mid', health_state: 'healthy', last_health_check_at: '2026-12-01T08:00:00Z' },
    { id: 'h-old', health_state: 'healthy', last_health_check_at: '2026-12-01T02:00:00Z' },
    { id: 'u-1', health_state: 'unknown', last_health_check_at: '2026-12-01T11:00:00Z' },
    { id: 'n-1', health_state: 'healthy', last_health_check_at: null }
  ];

  const rolling = selectStreamsForAudit(videos, { fullScan: false, batchLimit: 2, nowMs });
  assert.equal(rolling.priorityCount, 2);
  assert.equal(rolling.deferredHealthyCount, 1);
  assert.deepEqual(
    rolling.queue.map((v) => v.id),
    ['u-1', 'n-1', 'h-old', 'h-mid']
  );

  const full = selectStreamsForAudit(videos, { fullScan: true, batchLimit: 2, nowMs });
  assert.equal(full.queue.length, 5);
  assert.equal(full.deferredHealthyCount, 0);
});

test('selectDeadStreamsForRecheck honors suppression list, DMCA blocks, and 6h cooldown unless fullScan', () => {
  const nowMs = Date.parse('2026-12-01T12:00:00Z');
  const suppressed = new Set(['https://suppressed.example/v.mp4']);
  const dead = [
    { id: 'd-sup', embed_url: 'https://suppressed.example/v.mp4', last_health_check_at: null },
    { id: 'd-dmca', embed_url: 'https://ok.example/dmca.mp4', dead_reason: 'dmca notice', last_health_check_at: null },
    { id: 'd-recent', embed_url: 'https://ok.example/recent.mp4', last_health_check_at: new Date(nowMs - 60 * 60 * 1000).toISOString() },
    { id: 'd-due', embed_url: 'https://ok.example/due.mp4', last_health_check_at: new Date(nowMs - DEAD_RECHECK_COOLDOWN_MS - 1000).toISOString() }
  ];

  const rolling = selectDeadStreamsForRecheck(dead, suppressed, { fullScan: false, nowMs });
  assert.equal(rolling.skippedCooldownCount, 1);
  assert.deepEqual(rolling.eligible.map((d) => d.id), ['d-due']);

  const full = selectDeadStreamsForRecheck(dead, suppressed, { fullScan: true, nowMs });
  assert.equal(full.skippedCooldownCount, 0);
  assert.deepEqual(full.eligible.map((d) => d.id), ['d-due', 'd-recent']);
});

test('runWithHostConcurrency caps concurrent probes per hostname and preserves order', async () => {
  const items = [
    { id: 1, embed_url: 'https://alpha.example/1' },
    { id: 2, embed_url: 'https://alpha.example/2' },
    { id: 3, embed_url: 'https://alpha.example/3' },
    { id: 4, embed_url: 'https://beta.example/4' },
    { id: 5, embed_url: 'https://gamma.example/5' }
  ];

  const activePerHost = new Map();
  let maxAlpha = 0;

  const out = await runWithHostConcurrency(
    items,
    async (item) => {
      const host = new URL(item.embed_url).hostname;
      const count = (activePerHost.get(host) || 0) + 1;
      activePerHost.set(host, count);
      if (host === 'alpha.example' && count > maxAlpha) maxAlpha = count;
      await new Promise((r) => setTimeout(r, 15));
      activePerHost.set(host, activePerHost.get(host) - 1);
      return item.id * 10;
    },
    { concurrency: 5, perHostLimit: 2, perHostGapMs: 0 }
  );

  assert.deepEqual(out, [10, 20, 30, 40, 50]);
  assert.ok(maxAlpha <= 2, `Expected alpha host concurrency <= 2, got ${maxAlpha}`);
});

test('verifyAdminRequest resolves Supabase fallback URL cleanly and enforces admin identity', async () => {
  const missingReq = new Request('https://example.com/.netlify/functions/trigger-sync', { method: 'POST' });
  const missingRes = await verifyAdminRequest(missingReq);
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.response.status, 401);

  let requestedUrl = '';
  const nonAdminReq = new Request('https://example.com/.netlify/functions/sync-status', {
    headers: { Authorization: 'Bearer fake-token' }
  });
  const nonAdminRes = await verifyAdminRequest(nonAdminReq, {
    fetchImpl: async (url) => {
      requestedUrl = url;
      return new Response(JSON.stringify({ email: 'viewer@example.com' }), { status: 200 });
    }
  });
  assert.equal(requestedUrl, `${FALLBACK_SUPABASE_URL}/auth/v1/user`);
  assert.equal(nonAdminRes.ok, false);
  assert.equal(nonAdminRes.response.status, 403);

  const adminReq = new Request('https://example.com/.netlify/functions/sync-status', {
    headers: { Authorization: 'Bearer admin-token' }
  });
  const adminRes = await verifyAdminRequest(adminReq, {
    fetchImpl: async () => new Response(JSON.stringify({ email: 'admin@hornyleaks.site' }), { status: 200 })
  });
  assert.equal(adminRes.ok, true);
  assert.equal(adminRes.user.email, 'admin@hornyleaks.site');
});

test('sync-status helpers match correlation_id strictly, tail logs without ANSI codes, and drop Authorization on redirect', async () => {
  const runs = [
    { id: 50, name: 'HornyLeaks Sync [all] (sync_old_111)', status: 'completed' },
    { id: 51, name: 'HornyLeaks Sync [src-cx] (sync_new_222)', status: 'in_progress' }
  ];

  assert.equal(findMatchingWorkflowRun(runs, 'sync_new_222')?.id, 51);
  assert.equal(findMatchingWorkflowRun(runs, 'sync_not_queued_yet'), null, 'Must never return stale run while awaiting correlation_id');
  assert.equal(findMatchingWorkflowRun(runs, '')?.id, 50);

  const cleaned = sanitizeAndTailLogs('\x1b[32m[HEALTHY]\x1b[0m line1\r\nline2\r\nline3', { maxLines: 2 });
  assert.equal(cleaned, 'line2\nline3');

  const callLog = [];
  const logResult = await fetchJobLogsPlainText(999, 'thiyo-de/adcast-site', 'gh-secret', async (url, init = {}) => {
    callLog.push({ url, headers: init.headers || {}, redirect: init.redirect });
    if (url.includes('api.github.com')) {
      return new Response('', {
        status: 302,
        headers: { location: 'https://pipelines.actions.githubusercontent.com/signed-log?sig=abc' }
      });
    }
    return new Response('\x1b[32m[CRIOLLASX]\x1b[0m +10 new', { status: 200 });
  });

  assert.equal(callLog[0].redirect, 'manual');
  assert.equal(callLog[0].headers.Authorization, 'Bearer gh-secret');
  assert.equal(callLog[1].url, 'https://pipelines.actions.githubusercontent.com/signed-log?sig=abc');
  assert.equal(callLog[1].headers.Authorization, undefined, 'Signed blob redirect request must NOT include GitHub Authorization header');
  assert.equal(logResult.logsAvailable, true);
  assert.equal(logResult.logs, '[CRIOLLASX] +10 new');
});

test('SEO semantic H1, extended Google inspection UAs, Admin Live Sync Terminal, and workflow run-name are wired', () => {
  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Home.jsx'), 'utf8');
  assert.ok(homeSrc.includes('<h1 className='), 'Home catalog feed heading must use semantic <h1>');

  const ageSrc = fs.readFileSync(path.join(rootDir, 'src/services/ageVerification.js'), 'utf8');
  const botSeoSrc = fs.readFileSync(path.join(rootDir, 'netlify/edge-functions/bot-seo.js'), 'utf8');
  assert.ok(ageSrc.includes('google-inspectiontool'), 'ageVerification crawler list must include Google InspectionTool');
  assert.ok(botSeoSrc.includes('google-inspectiontool'), 'bot-seo UA regex must include Google InspectionTool');

  const adminSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Admin.jsx'), 'utf8');
  assert.ok(adminSrc.includes("source.type || source.source_type || 'json_api'"));
  assert.ok(adminSrc.includes('Live Sync Terminal'));
  assert.ok(adminSrc.includes('handleInspectLatestRun'));
  assert.ok(!adminSrc.includes('<select'), 'Admin.jsx must contain zero raw <select> tags');

  const workflowYml = fs.readFileSync(path.join(rootDir, '.github/workflows/auto-sync.yml'), 'utf8');
  assert.ok(workflowYml.includes('run-name:'));
  assert.ok(workflowYml.includes('github.event.inputs.correlation_id'));
  assert.ok(workflowYml.includes('--full'));
});
