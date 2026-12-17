import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import { isDirectVideoUrl, needsStreamResolution, store } from '../src/services/store.js';
import { api } from '../src/services/supabase.js';
import { checkStreamHealth } from '../adcast-sync-engine/src/healthChecker.js';

const mockStorage = new Map();
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: (key) => mockStorage.get(key) || null,
    setItem: (key, val) => mockStorage.set(key, String(val)),
    removeItem: (key) => mockStorage.delete(key),
    clear: () => mockStorage.clear(),
  };
}

test('store stream helpers classify direct media and resolver hosts accurately', () => {
  assert.equal(isDirectVideoUrl('https://vidserv.cc/sdfcsd.mp4'), true);
  assert.equal(isDirectVideoUrl('https://cdn.fastbytes.xyz/video?stream=1'), true);
  assert.equal(isDirectVideoUrl('https://www.hornyleak.tv/embed/33978/'), false);

  assert.equal(needsStreamResolution('https://play.onestream.today/stream/page/103714'), true);
  assert.equal(needsStreamResolution('https://www.hornyleak.tv/embed/33978/'), true);
  assert.equal(needsStreamResolution('https://vidserv.cc/sdfcsd.mp4'), false);
});

test('checkStreamHealth flags non-existent domain (ENOTFOUND) as offline instead of transient unknown', async () => {
  const res = await checkStreamHealth('https://nonexistent-dead-stream-domain-check.invalid/video.mp4');
  assert.equal(res.isAlive, false);
  assert.equal(res.isTransient, false);
  assert.equal(res.isUnknown, false);
  assert.match(res.reason, /Domain Offline \(ENOTFOUND\)/);
});

test('healthChecker.js includes media content-type validation, immediate quarantine, 2h unknown escalation, and dead-stream auto-restore', () => {
  const hcPath = path.join(rootDir, 'adcast-sync-engine', 'src', 'healthChecker.js');
  const content = fs.readFileSync(hcPath, 'utf8');

  assert.ok(content.includes('UNKNOWN_ESCALATION_MS = 2 * 60 * 60 * 1000'), 'Must escalate persistent bot-restricted unknown streams after 2h');
  assert.ok(content.includes('[FAILED -> QUARANTINED IMMEDIATELY]'), 'Must quarantine failed streams immediately on first failed check');
  assert.ok(content.includes('Invalid media content-type'), 'Must reject HTML responses for direct media');
  assert.ok(content.includes('[DEAD STREAM RE-CHECK]'), 'Must re-audit quarantined streams');
  assert.ok(content.includes('[RECOVERED -> AUTO-RESTORED]'), 'Must auto-restore recovered streams');
  assert.ok(content.includes('suppressedUrls.has(cleanUrl)'), 'Must never auto-restore suppressed URLs');
});

test('Admin.jsx provides Dead Streams filters, Delete All Shown, See Video preview modal, and Watch.jsx uses reportBrokenStream', () => {
  const adminContent = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'Admin.jsx'), 'utf8');
  assert.ok(adminContent.includes('See Video'), 'Dead Streams cards must include See Video button');
  assert.ok(adminContent.includes('Delete All Shown'), 'Dead Streams must provide Delete All Shown button across tabs');
  assert.ok(adminContent.includes('previewVideo'), 'Admin must render ad-free video preview modal');
  assert.ok(adminContent.includes('Quarantined (Hidden)'), 'Dead Streams must filter quarantined streams');
  assert.ok(adminContent.includes('Unknown / Offline'), 'Dead Streams must surface unknown streams');
  assert.ok(adminContent.includes('Re-Check Health Now'), 'Dead Streams must include manual health re-check button');
  assert.ok(!adminContent.includes('<select'), 'Admin.jsx must still contain zero raw <select> tags');

  const watchContent = fs.readFileSync(path.join(rootDir, 'src', 'pages', 'Watch.jsx'), 'utf8');
  assert.ok(watchContent.includes('reportBrokenStream'), 'Watch.jsx must route broken reports through reportBrokenStream');
});

test('Home All feed hides Movies while Categories -> Movies displays them', () => {
  const sample = [
    { id: 'm1', title: 'Movie One', category: 'Movies', created_at: '2026-12-01T10:00:00Z', views: 5000, rating: 95 },
    { id: 'h1', title: 'Hardcore One', category: 'Hardcore', created_at: '2026-12-01T09:00:00Z', views: 1000, rating: 90 },
    { id: 't1', title: 'Trending One', category: 'Trending', created_at: '2026-12-01T08:00:00Z', views: 2000, rating: 92 }
  ];
  const origGetVideos = store.getVideos;
  store.getVideos = () => sample;

  try {
    const allFeed = api.getLocalVideosPage({ page: 1, pageSize: 20, category: 'All', sort: 'newest' });
    assert.equal(allFeed.total, 2);
    assert.ok(allFeed.items.every((v) => v.category !== 'Movies'), 'Movies must be hidden from All feed');

    const trendingFeed = api.getLocalVideosPage({ page: 1, pageSize: 20, category: 'All', sort: 'trending' });
    assert.ok(trendingFeed.items.every((v) => v.category !== 'Movies'), 'Movies must be hidden across Home sort tabs');

    const moviesCategory = api.getLocalVideosPage({ page: 1, pageSize: 20, category: 'Movies', sort: 'newest' });
    assert.equal(moviesCategory.total, 1);
    assert.equal(moviesCategory.items[0].id, 'm1');

    const adultRelated = store.getRelatedVideos(sample[1], 'smart', 10, sample);
    assert.ok(adultRelated.every((v) => v.category !== 'Movies'), 'Movies must not mix into non-movie related videos');
  } finally {
    store.getVideos = origGetVideos;
  }
});

test('Pinning feature (is_pinned) is completely removed across UI, queries, and store', () => {
  for (const rel of [
    'src/components/VideoCard.jsx',
    'src/pages/Admin.jsx',
    'src/services/supabase.js',
    'src/services/store.js'
  ]) {
    const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.ok(!content.includes('is_pinned'), `${rel} must not contain is_pinned`);
    assert.ok(!content.includes('pushpin'), `${rel} must not contain pushpin icons`);
  }
});

test('healthChecker exempts external-redirect movies from stream probing', async () => {
  const { isExternalRedirectStream } = await import('../adcast-sync-engine/src/healthChecker.js');
  assert.equal(
    isExternalRedirectStream({
      embed_url: 'https://bingebang.sx/movie/play/avengers-doomsday-2026-s6gqte',
      tags: ['movies']
    }),
    true
  );
  assert.equal(
    isExternalRedirectStream({
      embed_url: 'https://example.com/movie',
      tags: ['external-redirect']
    }),
    true
  );
  assert.equal(
    isExternalRedirectStream({
      embed_url: 'https://cdn.example.com/video.mp4',
      tags: ['movies']
    }),
    false
  );
});
