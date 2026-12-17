import { getDbClient } from './db.js';
import { safeFetch } from './utils/safeFetch.js';
import { sleep } from './utils/userAgents.js';

// Common dead video phrase signatures found across tube and video platforms
const DEAD_SIGNATURES = [
  'video has been removed',
  'video deleted',
  'this video is no longer available',
  'file not found',
  '404 not found',
  'page not found',
  'video not found',
  'has been deleted',
  'no longer exists',
  'video was removed',
  'media could not be loaded',
  'content has been disabled'
];

const UNKNOWN_ESCALATION_MS = 2 * 60 * 60 * 1000;
export const HEALTH_STALE_MS = 4 * 60 * 60 * 1000;
export const DEAD_RECHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_HEALTH_BATCH_LIMIT = Math.max(20, Number(process.env.HEALTH_BATCH_LIMIT) || 200);
const HEALTH_CONCURRENCY = Math.max(1, Number(process.env.HEALTH_CONCURRENCY) || 5);
const PER_HOST_CONCURRENCY = Math.max(1, Number(process.env.HEALTH_PER_HOST_CONCURRENCY) || 2);
const PER_HOST_GAP_MS = 180;

function validateDirectMediaResponse(res) {
  const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/xhtml') || contentType.includes('application/json')) {
    return { isAlive: false, isTransient: false, isUnknown: false, retryable: false, reason: `Invalid media content-type (${contentType.split(';')[0]})` };
  }
  return { isAlive: true, isTransient: false, isUnknown: false, retryable: false, reason: null };
}

async function probeStreamOnce(embedUrl) {
  const isDirectMedia = /\.(mp4|m3u8|webm)(\?.*)?$/i.test(embedUrl);
  const fetchOptions = {
    timeout: 10000,
    headers: isDirectMedia ? { Range: 'bytes=0-1024' } : {}
  };

  const res = await safeFetch(embedUrl, fetchOptions);

  // Bot challenges / rate limits / hotlink 403 often still work in user browsers -> keep transient
  if (res.isChallenge) {
    return { isAlive: null, isTransient: true, isUnknown: true, retryable: false, reason: 'Cloudflare challenge active' };
  }
  if (res.status === 429 || res.status === 403) {
    return { isAlive: null, isTransient: true, isUnknown: true, retryable: false, reason: `HTTP ${res.status} Bot/Access Restriction` };
  }

  // Timeouts, dropped connections, and 5xx server failures prevent playback -> mark retryable so we verify once
  if (res.isTimeout || res.status === 408 || res.status === 0) {
    return {
      isAlive: false,
      isTransient: false,
      isUnknown: false,
      retryable: true,
      reason: res.error || (res.status === 408 ? 'HTTP 408 Request Timeout' : 'Connection dropped/refused (Status 0)')
    };
  }

  if (res.status >= 500) {
    return { isAlive: false, isTransient: false, isUnknown: false, retryable: true, reason: `HTTP ${res.status} Server Error` };
  }

  // Explicit HTTP 404 (Not Found) or 410 (Gone) indicate dead stream
  if (res.status === 404 || res.status === 410) {
    return { isAlive: false, isTransient: false, isUnknown: false, retryable: false, reason: `HTTP ${res.status} Not Found` };
  }

  // Direct media streams: verify non-HTML media response on HTTP 200 or 206
  if (isDirectMedia && (res.status === 200 || res.status === 206)) {
    return validateDirectMediaResponse(res);
  }

  // Check specific HTML title or header tags for removal notices
  if (typeof res.data === 'string') {
    const titleMatch = res.data.match(/<title[^>]*>(.*?)<\/title>/i);
    const h1Match = res.data.match(/<h1[^>]*>(.*?)<\/h1>/i);
    const headline = ((titleMatch ? titleMatch[1] : '') + ' ' + (h1Match ? h1Match[1] : '')).toLowerCase();

    for (const sig of DEAD_SIGNATURES) {
      if (headline.includes(sig)) {
        return { isAlive: false, isTransient: false, isUnknown: false, retryable: false, reason: `Source Notice: "${sig}"` };
      }
    }

    // Onestream movie wrapper pages return HTTP 200 even when the inner MP4 file is dead/HTML
    if (/onestream\.today\/stream\/page\//i.test(embedUrl)) {
      const innerMatch =
        res.data.match(/https?:\/\/[^\s"'<>]*(?:download|open)\.php\?dl=[^\s"'<>]+/i) ||
        res.data.match(/<source[^>]+src=["']([^"']+)["']/i);
      const rawInnerUrl = innerMatch ? (innerMatch[1] || innerMatch[0]) : null;
      if (!rawInnerUrl) {
        return { isAlive: false, isTransient: false, isUnknown: false, retryable: false, reason: 'Onestream page missing media source' };
      }

      let resolvedInnerUrl = rawInnerUrl;
      try {
        resolvedInnerUrl = new URL(rawInnerUrl, embedUrl).href;
      } catch {}

      // Presigned CDN URLs (e.g. R2) sign GET only, so probe with Range GET and treat >5MB streams as live media
      const mediaRes = await safeFetch(resolvedInnerUrl, {
        timeout: 10000,
        headers: { Range: 'bytes=0-1024', Referer: embedUrl }
      });

      if (mediaRes.isChallenge) {
        return { isAlive: null, isTransient: true, isUnknown: true, retryable: false, reason: 'Inner stream challenge active' };
      }
      if (mediaRes.status === 429 || mediaRes.status === 403) {
        return { isAlive: null, isTransient: true, isUnknown: true, retryable: false, reason: `Inner stream HTTP ${mediaRes.status}` };
      }
      // Some media CDNs ignore Range on GET and stream the full >5MB MP4; exceeding maxContentLength confirms live media
      if (mediaRes.status === 0 && /maxContentLength/i.test(mediaRes.error || '')) {
        return { isAlive: true, isTransient: false, isUnknown: false, retryable: false, reason: null };
      }
      if (mediaRes.isTimeout || mediaRes.status === 408 || mediaRes.status === 0 || mediaRes.status >= 500) {
        return { isAlive: false, isTransient: false, isUnknown: false, retryable: true, reason: mediaRes.error || `Inner stream HTTP ${mediaRes.status}` };
      }
      if (mediaRes.status === 404 || mediaRes.status === 410) {
        return { isAlive: false, isTransient: false, isUnknown: false, retryable: false, reason: `Inner stream HTTP ${mediaRes.status}` };
      }
      if (mediaRes.status === 200 || mediaRes.status === 206) {
        return validateDirectMediaResponse(mediaRes);
      }
    }
  }

  return { isAlive: true, isTransient: false, isUnknown: false, retryable: false, reason: null };
}

/**
 * Checks a single embed URL to see if it is still live using SSRF-safe fetch
 */
export async function checkStreamHealth(embedUrl) {
  if (!embedUrl) return { isAlive: false, isTransient: false, isUnknown: false, reason: 'Missing embed URL' };

  try {
    let result = await probeStreamOnce(embedUrl);
    if (result.retryable) {
      await sleep(1500);
      result = await probeStreamOnce(embedUrl);
    }
    const { retryable: _retryable, ...health } = result;
    return health;
  } catch (err) {
    if (err.message.includes('Blocked destination')) {
      return { isAlive: false, isTransient: false, isUnknown: false, reason: 'Blocked: Private/internal destination (SSRF Defense)' };
    }
    if (err.code === 'ENOTFOUND' || err.message?.includes('ENOTFOUND')) {
      return { isAlive: false, isTransient: false, isUnknown: false, reason: 'Domain Offline (ENOTFOUND)' };
    }
    return { isAlive: false, isTransient: false, isUnknown: false, reason: err.code || 'Network connection error' };
  }
}

async function fetchPaginatedVideos(db, applyFilter) {
  const PAGE_SIZE = 500;
  let page = 0;
  const rows = [];

  while (true) {
    let query = db
      .from('videos')
      .select('id, title, embed_url, tags, is_active, health_state, dead_reason, first_failed_at, last_health_check_at, publication_state')
      .order('id', { ascending: true })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);

    query = applyFilter(query);
    const { data, error } = await query;

    if (error) {
      console.error('[HEALTH CHECK ERROR] Failed to fetch videos page:', error.message);
      break;
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    page++;
  }

  return rows;
}

function getSafeHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase() || '__unknown__';
  } catch {
    return '__unknown__';
  }
}

export function isExternalRedirectStream(video) {
  if (!video) return false;
  const tags = Array.isArray(video.tags) ? video.tags.map((t) => String(t).toLowerCase().trim()) : [];
  if (tags.includes('external-redirect')) return true;
  const host = getSafeHostname(video.embed_url || '');
  return host === 'bingebang.sx' || host.endsWith('.bingebang.sx');
}

function parseTimestampMs(iso) {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Prioritize never-checked / flaky streams first, then oldest-checked healthy streams
 * up to batchLimit so 1,000+ catalogs rotate completely in ~15-25s per run.
 */
export function selectStreamsForAudit(activeVideos = [], options = {}) {
  const {
    fullScan = false,
    batchLimit = DEFAULT_HEALTH_BATCH_LIMIT,
    staleMs = HEALTH_STALE_MS,
    nowMs = Date.now()
  } = options;

  if (fullScan || activeVideos.length <= batchLimit) {
    const priorityCount = activeVideos.filter(
      (v) => v.health_state === 'unknown' || v.health_state === 'suspect' || !v.health_state || !v.last_health_check_at
    ).length;
    return {
      queue: [...activeVideos],
      priorityCount,
      deferredHealthyCount: 0,
      staleHealthyCount: 0
    };
  }

  const priority = [];
  const healthy = [];

  for (const v of activeVideos) {
    if (v.health_state === 'unknown' || v.health_state === 'suspect' || !v.health_state || !v.last_health_check_at) {
      priority.push(v);
    } else {
      healthy.push(v);
    }
  }

  healthy.sort((a, b) => parseTimestampMs(a.last_health_check_at) - parseTimestampMs(b.last_health_check_at));
  const staleHealthyCount = healthy.filter((v) => nowMs - parseTimestampMs(v.last_health_check_at) >= staleMs).length;
  const sampledHealthy = healthy.slice(0, batchLimit);

  return {
    queue: [...priority, ...sampledHealthy],
    priorityCount: priority.length,
    deferredHealthyCount: Math.max(0, healthy.length - sampledHealthy.length),
    staleHealthyCount
  };
}

/**
 * Filter out suppressed, DMCA, and recently checked quarantined streams inside the cooldown window.
 */
export function selectDeadStreamsForRecheck(deadStreams = [], suppressedUrls = new Set(), options = {}) {
  const {
    fullScan = false,
    cooldownMs = DEAD_RECHECK_COOLDOWN_MS,
    nowMs = Date.now()
  } = options;

  const eligible = [];
  let skippedCooldownCount = 0;

  for (const v of deadStreams) {
    const cleanUrl = (v.embed_url || '').trim();
    if (!cleanUrl || suppressedUrls.has(cleanUrl) || (v.dead_reason && v.dead_reason.startsWith('dmca'))) {
      continue;
    }

    if (!fullScan && v.last_health_check_at) {
      const elapsed = nowMs - parseTimestampMs(v.last_health_check_at);
      if (elapsed >= 0 && elapsed < cooldownMs) {
        skippedCooldownCount++;
        continue;
      }
    }

    eligible.push(v);
  }

  eligible.sort((a, b) => parseTimestampMs(a.last_health_check_at) - parseTimestampMs(b.last_health_check_at));
  return { eligible, skippedCooldownCount };
}

/**
 * Execute async probes across a bounded worker pool while capping per-host simultaneous requests.
 */
export async function runWithHostConcurrency(items, workerFn, options = {}) {
  const {
    concurrency = HEALTH_CONCURRENCY,
    perHostLimit = PER_HOST_CONCURRENCY,
    perHostGapMs = PER_HOST_GAP_MS,
    getUrl = (item) => item?.embed_url || ''
  } = options;

  if (!items || items.length === 0) return [];

  const pending = items.map((item, idx) => ({
    item,
    idx,
    host: getSafeHostname(getUrl(item))
  }));
  const results = new Array(items.length);
  const hostInFlight = new Map();
  const hostReadyAt = new Map();
  const workerCount = Math.min(Math.max(1, concurrency), pending.length);

  async function runWorker() {
    while (pending.length > 0) {
      const now = Date.now();
      let pickIndex = -1;

      for (let i = 0; i < pending.length; i++) {
        const candidate = pending[i];
        const activeOnHost = hostInFlight.get(candidate.host) || 0;
        const readyAt = hostReadyAt.get(candidate.host) || 0;
        if (activeOnHost < perHostLimit && now >= readyAt) {
          pickIndex = i;
          break;
        }
      }

      if (pickIndex === -1) {
        await sleep(50);
        continue;
      }

      const [entry] = pending.splice(pickIndex, 1);
      hostInFlight.set(entry.host, (hostInFlight.get(entry.host) || 0) + 1);

      try {
        results[entry.idx] = await workerFn(entry.item, entry.idx);
      } finally {
        const remaining = Math.max(0, (hostInFlight.get(entry.host) || 1) - 1);
        hostInFlight.set(entry.host, remaining);
        if (perHostGapMs > 0) {
          hostReadyAt.set(entry.host, Date.now() + perHostGapMs);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

async function batchUpdateVideoIds(db, ids, payload) {
  if (!ids || ids.length === 0) return;
  const CHUNK_SIZE = 100;

  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const { error } = await db.from('videos').update(payload).in('id', chunk);
    if (error) {
      console.warn('[HEALTH CHECK NOTICE] Batch timestamp update failed:', error.message);
    }
  }
}

/**
 * Run full two-tier health audit across active streams and auto-restore recovered quarantined streams
 */
export async function runHealthCheck(options = {}) {
  const { fullScan = false } = options;
  const startTime = Date.now();
  console.log('\n======================================================');
  console.log(`[HEALTH CHECKER] Starting Two-Tier Stream Audit (${fullScan ? 'FULL SCAN' : 'ROLLING BATCH'}) at ${new Date().toISOString()}`);
  console.log('======================================================');

  const db = getDbClient();
  const allActiveVideos = await fetchPaginatedVideos(db, (q) => q.or('is_active.eq.true,is_active.is.null'));
  const now = new Date();
  const nowIso = now.toISOString();

  const { queue: videos, priorityCount, deferredHealthyCount } = selectStreamsForAudit(allActiveVideos, {
    fullScan,
    nowMs: now.getTime()
  });

  console.log(
    `[AUDIT] Total active: ${allActiveVideos.length} | Auditing this run: ${videos.length} (${priorityCount} priority/unverified, ${Math.max(0, videos.length - priorityCount)} stale-first healthy, ${deferredHealthyCount} deferred to next cycle)`
  );

  let healthyCount = 0;
  let suspectCount = 0;
  let quarantinedCount = 0;
  let transientCount = 0;
  let restoredCount = 0;
  let stillDeadCount = 0;

  const healthyRefreshIds = [];
  const recoveredToHealthyIds = [];
  const transientRefreshIds = [];

  await runWithHostConcurrency(
    videos,
    async (v, idx) => {
      const titleSnippet = (v.title || 'Untitled').substring(0, 32);
      const health = isExternalRedirectStream(v)
        ? { isAlive: true, isTransient: false, isUnknown: false, reason: null }
        : await checkStreamHealth(v.embed_url);

      if (health.isTransient) {
        const firstFailedIso = v.first_failed_at || nowIso;
        const elapsed = now.getTime() - new Date(firstFailedIso).getTime();

        if (v.health_state === 'suspect') {
          transientCount++;
          console.log(`  [${idx + 1}/${videos.length}] "${titleSnippet}..." \x1b[35m[SUSPECT/TRANSIENT]\x1b[0m (${health.reason})`);
          transientRefreshIds.push(v.id);
        } else if (elapsed >= UNKNOWN_ESCALATION_MS) {
          quarantinedCount++;
          console.log(`  [${idx + 1}/${videos.length}] "${titleSnippet}..." \x1b[31m[PERSISTENT UNREACHABLE -> QUARANTINED]\x1b[0m (${health.reason})`);
          await db
            .from('videos')
            .update({
              is_active: false,
              health_state: 'quarantined',
              dead_reason: `Unreachable > 2h: ${health.reason}`,
              last_health_check_at: nowIso
            })
            .eq('id', v.id);
        } else {
          transientCount++;
          console.log(`  [${idx + 1}/${videos.length}] "${titleSnippet}..." \x1b[35m[UNKNOWN/TRANSIENT]\x1b[0m (${health.reason})`);
          await db
            .from('videos')
            .update({
              health_state: 'unknown',
              first_failed_at: firstFailedIso,
              dead_reason: health.reason,
              last_health_check_at: nowIso
            })
            .eq('id', v.id);
        }
      } else if (health.isAlive === true) {
        healthyCount++;
        console.log(`  [${idx + 1}/${videos.length}] "${titleSnippet}..." \x1b[32m[HEALTHY]\x1b[0m`);

        if (v.health_state === 'suspect' || v.health_state === 'unknown' || !v.health_state) {
          recoveredToHealthyIds.push(v.id);
        } else {
          healthyRefreshIds.push(v.id);
        }
      } else {
        // Immediate Quarantine: move broken/unreachable stream off public cards right away.
        // Pass 2 re-checks quarantined streams automatically and restores any that recover.
        quarantinedCount++;
        console.log(`  [${idx + 1}/${videos.length}] "${titleSnippet}..." \x1b[31m[FAILED -> QUARANTINED IMMEDIATELY]\x1b[0m (${health.reason})`);

        await db
          .from('videos')
          .update({
            is_active: false,
            health_state: 'quarantined',
            first_failed_at: v.first_failed_at || nowIso,
            dead_reason: health.reason,
            last_health_check_at: nowIso
          })
          .eq('id', v.id);
      }
    },
    { concurrency: HEALTH_CONCURRENCY, perHostLimit: PER_HOST_CONCURRENCY, perHostGapMs: PER_HOST_GAP_MS }
  );

  // Flush batched healthy and transient timestamp updates in chunks of 100
  await batchUpdateVideoIds(db, healthyRefreshIds, { last_health_check_at: nowIso });
  await batchUpdateVideoIds(db, transientRefreshIds, { last_health_check_at: nowIso });
  await batchUpdateVideoIds(db, recoveredToHealthyIds, {
    health_state: 'healthy',
    first_failed_at: null,
    dead_reason: null,
    last_health_check_at: nowIso
  });

  // Pass 2: Re-check quarantined Dead Streams and auto-restore recovered videos
  const suppressedUrls = new Set();
  try {
    const { data: suppressedRows } = await db.from('suppressed_videos').select('embed_url');
    (suppressedRows || []).forEach((row) => {
      if (row.embed_url) suppressedUrls.add(row.embed_url.trim());
    });
  } catch (supErr) {
    console.warn('[HEALTH CHECK NOTICE] Could not load suppressed_videos:', supErr.message);
  }

  const allDeadStreams = await fetchPaginatedVideos(db, (q) =>
    q
      .eq('is_active', false)
      .in('health_state', ['quarantined', 'dead'])
      .or('publication_state.eq.published,publication_state.is.null')
  );

  const { eligible: deadStreams, skippedCooldownCount } = selectDeadStreamsForRecheck(allDeadStreams, suppressedUrls, {
    fullScan,
    nowMs: now.getTime()
  });

  if (deadStreams.length > 0 || skippedCooldownCount > 0) {
    console.log(
      `\n[DEAD STREAM RE-CHECK] Re-auditing ${deadStreams.length} quarantined stream(s) for auto-restore (${skippedCooldownCount} within 6h cooldown)...`
    );
  }

  const restoredDeadIds = [];

  await runWithHostConcurrency(
    deadStreams,
    async (v, idx) => {
      const cleanUrl = (v.embed_url || '').trim();
      const titleSnippet = (v.title || 'Untitled').substring(0, 32);
      const health = isExternalRedirectStream(v)
        ? { isAlive: true, isTransient: false, isUnknown: false, reason: null }
        : await checkStreamHealth(cleanUrl);

      if (health.isAlive === true) {
        restoredCount++;
        console.log(`  [DEAD ${idx + 1}/${deadStreams.length}] "${titleSnippet}..." \x1b[32m[RECOVERED -> AUTO-RESTORED]\x1b[0m`);
        restoredDeadIds.push(v.id);
      } else {
        stillDeadCount++;
        console.log(`  [DEAD ${idx + 1}/${deadStreams.length}] "${titleSnippet}..." \x1b[31m[STILL DEAD]\x1b[0m (${health.reason})`);
        const updates = { last_health_check_at: nowIso };
        if (!health.isTransient && health.reason) {
          updates.dead_reason = health.reason;
        }
        await db.from('videos').update(updates).eq('id', v.id);
      }
    },
    { concurrency: HEALTH_CONCURRENCY, perHostLimit: PER_HOST_CONCURRENCY, perHostGapMs: PER_HOST_GAP_MS }
  );

  await batchUpdateVideoIds(db, restoredDeadIds, {
    is_active: true,
    health_state: 'healthy',
    dead_reason: null,
    first_failed_at: null,
    last_health_check_at: nowIso
  });

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log('\n------------------------------------------------------');
  console.log(`[AUDIT COMPLETE] Duration: ${duration}s`);
  console.log(`Total Active Checked:     ${videos.length}/${allActiveVideos.length}`);
  console.log(`Healthy Streams:          \x1b[32m${healthyCount}\x1b[0m`);
  console.log(`Suspect Streams (Buffer): \x1b[33m${suspectCount}\x1b[0m`);
  console.log(`Transient / Unknown:      \x1b[35m${transientCount}\x1b[0m`);
  console.log(`Confirmed Quarantined:    \x1b[31m${quarantinedCount}\x1b[0m`);
  console.log(`Dead Streams Re-Checked:  ${deadStreams.length} (${skippedCooldownCount} cooldown-skipped)`);
  console.log(`Auto-Restored Streams:    \x1b[32m${restoredCount}\x1b[0m`);
  console.log(`Still Dead / Quarantined: \x1b[31m${stillDeadCount}\x1b[0m`);
  console.log('------------------------------------------------------\n');
}

// Allow direct CLI execution
if (process.argv[1] && process.argv[1].endsWith('healthChecker.js')) {
  const fullScan = process.argv.includes('--full');
  runHealthCheck({ fullScan }).then(() => {
    console.log('[HEALTH CHECK] Finished.');
    process.exit(0);
  });
}
