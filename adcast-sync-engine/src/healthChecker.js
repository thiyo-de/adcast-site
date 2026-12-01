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
    const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/xhtml') || contentType.includes('application/json')) {
      return { isAlive: false, isTransient: false, isUnknown: false, retryable: false, reason: `Invalid media content-type (${contentType.split(';')[0]})` };
    }
    return { isAlive: true, isTransient: false, isUnknown: false, retryable: false, reason: null };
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
  const PAGE_SIZE = 100;
  let page = 0;
  const rows = [];

  while (true) {
    let query = db
      .from('videos')
      .select('id, title, embed_url, is_active, health_state, dead_reason, first_failed_at, publication_state')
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

/**
 * Run full two-tier health audit across active streams and auto-restore recovered quarantined streams
 */
export async function runHealthCheck() {
  const startTime = Date.now();
  console.log('\n======================================================');
  console.log(`[HEALTH CHECKER] Starting Two-Tier Stream Audit at ${new Date().toISOString()}`);
  console.log('======================================================');

  const db = getDbClient();
  const videos = await fetchPaginatedVideos(db, (q) => q.or('is_active.eq.true,is_active.is.null'));

  console.log(`[AUDIT] Checking ${videos.length} active video stream(s)...`);

  let healthyCount = 0;
  let suspectCount = 0;
  let quarantinedCount = 0;
  let transientCount = 0;
  let restoredCount = 0;
  let stillDeadCount = 0;
  const now = new Date();

  for (let i = 0; i < videos.length; i++) {
    const v = videos[i];
    process.stdout.write(`  [${i + 1}/${videos.length}] Checking: "${v.title.substring(0, 32)}..." `);

    const health = await checkStreamHealth(v.embed_url);

    if (health.isTransient) {
      const firstFailedIso = v.first_failed_at || now.toISOString();
      const elapsed = now.getTime() - new Date(firstFailedIso).getTime();

      if (v.health_state === 'suspect') {
        transientCount++;
        process.stdout.write(`\x1b[35m[SUSPECT/TRANSIENT]\x1b[0m (${health.reason})\n`);
        await db
          .from('videos')
          .update({ last_health_check_at: now.toISOString() })
          .eq('id', v.id);
      } else if (elapsed >= UNKNOWN_ESCALATION_MS) {
        quarantinedCount++;
        process.stdout.write(`\x1b[31m[PERSISTENT UNREACHABLE -> QUARANTINED]\x1b[0m (${health.reason})\n`);
        await db
          .from('videos')
          .update({
            is_active: false,
            health_state: 'quarantined',
            dead_reason: `Unreachable > 2h: ${health.reason}`,
            last_health_check_at: now.toISOString()
          })
          .eq('id', v.id);
      } else {
        transientCount++;
        process.stdout.write(`\x1b[35m[UNKNOWN/TRANSIENT]\x1b[0m (${health.reason})\n`);
        await db
          .from('videos')
          .update({
            health_state: 'unknown',
            first_failed_at: firstFailedIso,
            dead_reason: health.reason,
            last_health_check_at: now.toISOString()
          })
          .eq('id', v.id);
      }
    } else if (health.isAlive === true) {
      healthyCount++;
      process.stdout.write('\x1b[32m[HEALTHY]\x1b[0m\n');

      if (v.health_state === 'suspect' || v.health_state === 'unknown' || !v.health_state) {
        await db
          .from('videos')
          .update({
            health_state: 'healthy',
            first_failed_at: null,
            dead_reason: null,
            last_health_check_at: now.toISOString()
          })
          .eq('id', v.id);
      } else {
        await db
          .from('videos')
          .update({ last_health_check_at: now.toISOString() })
          .eq('id', v.id);
      }
    } else {
      // Immediate Quarantine: move broken/unreachable stream off public cards right away.
      // Pass 2 re-checks quarantined streams automatically and restores any that recover.
      quarantinedCount++;
      process.stdout.write(`\x1b[31m[FAILED -> QUARANTINED IMMEDIATELY]\x1b[0m (${health.reason})\n`);

      await db
        .from('videos')
        .update({
          is_active: false,
          health_state: 'quarantined',
          first_failed_at: v.first_failed_at || now.toISOString(),
          dead_reason: health.reason,
          last_health_check_at: now.toISOString()
        })
        .eq('id', v.id);
    }

    // Safe delay between checks
    await sleep(200);
  }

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

  const deadStreams = await fetchPaginatedVideos(db, (q) =>
    q
      .eq('is_active', false)
      .in('health_state', ['quarantined', 'dead'])
      .or('publication_state.eq.published,publication_state.is.null')
  );

  if (deadStreams.length > 0) {
    console.log(`\n[DEAD STREAM RE-CHECK] Re-auditing ${deadStreams.length} quarantined stream(s) for auto-restore...`);
  }

  for (let i = 0; i < deadStreams.length; i++) {
    const v = deadStreams[i];
    const cleanUrl = (v.embed_url || '').trim();
    if (!cleanUrl || suppressedUrls.has(cleanUrl) || (v.dead_reason && v.dead_reason.startsWith('dmca'))) {
      continue;
    }

    process.stdout.write(`  [DEAD ${i + 1}/${deadStreams.length}] Re-checking: "${v.title.substring(0, 32)}..." `);
    const health = await checkStreamHealth(cleanUrl);

    if (health.isAlive === true) {
      restoredCount++;
      process.stdout.write('\x1b[32m[RECOVERED -> AUTO-RESTORED]\x1b[0m\n');
      await db
        .from('videos')
        .update({
          is_active: true,
          health_state: 'healthy',
          dead_reason: null,
          first_failed_at: null,
          last_health_check_at: now.toISOString()
        })
        .eq('id', v.id);
    } else {
      stillDeadCount++;
      process.stdout.write(`\x1b[31m[STILL DEAD]\x1b[0m (${health.reason})\n`);
      const updates = { last_health_check_at: now.toISOString() };
      if (!health.isTransient && health.reason) {
        updates.dead_reason = health.reason;
      }
      await db.from('videos').update(updates).eq('id', v.id);
    }

    await sleep(200);
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log('\n------------------------------------------------------');
  console.log(`[AUDIT COMPLETE] Duration: ${duration}s`);
  console.log(`Total Active Checked:     ${videos.length}`);
  console.log(`Healthy Streams:          \x1b[32m${healthyCount}\x1b[0m`);
  console.log(`Suspect Streams (Buffer): \x1b[33m${suspectCount}\x1b[0m`);
  console.log(`Transient / Unknown:      \x1b[35m${transientCount}\x1b[0m`);
  console.log(`Confirmed Quarantined:    \x1b[31m${quarantinedCount}\x1b[0m`);
  console.log(`Dead Streams Re-Checked:  ${deadStreams.length}`);
  console.log(`Auto-Restored Streams:    \x1b[32m${restoredCount}\x1b[0m`);
  console.log(`Still Dead / Quarantined: \x1b[31m${stillDeadCount}\x1b[0m`);
  console.log('------------------------------------------------------\n');
}

// Allow direct CLI execution
if (process.argv[1] && process.argv[1].endsWith('healthChecker.js')) {
  runHealthCheck().then(() => {
    console.log('[HEALTH CHECK] Finished.');
    process.exit(0);
  });
}
