import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const mockStorage = new Map();
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: (key) => mockStorage.get(key) || null,
    setItem: (key, val) => mockStorage.set(key, String(val)),
    removeItem: (key) => mockStorage.delete(key),
    clear: () => mockStorage.clear(),
  };
}

import {
  resolveCatalogSelection,
  getCardTopicLabel,
  computeCategoryCounts,
  getAvailableCategories
} from '../src/constants/categories.js';
import { mixFreshSourceWindow, api } from '../src/services/supabase.js';
import { showRecommendationAdAfter } from '../src/services/adRendering.js';
import { store } from '../src/services/store.js';
import { classifyAdultCategory } from '../adcast-sync-engine/src/utils/normalizer.js';

test('mixFreshSourceWindow interleaves distinct sources inside 48h window without dragging old fillers to top', () => {
  const nowMs = Date.parse('2026-12-01T15:00:00Z');
  const sample = [
    { id: 'c1', source_id: 'criollasx', created_at: '2026-12-01T14:30:00Z' },
    { id: 'c2', source_id: 'criollasx', created_at: '2026-12-01T14:29:00Z' },
    { id: 'c3', source_id: 'criollasx', created_at: '2026-12-01T14:28:00Z' },
    { id: 'h1', source_id: 'hornyleak', created_at: '2026-12-01T10:00:00Z' },
    { id: 'h2', source_id: 'hornyleak', created_at: '2026-11-30T16:00:00Z' },
    { id: 'old1', source_id: 'hornyleak', created_at: '2026-11-24T12:00:00Z' }
  ];

  const mixed = mixFreshSourceWindow(sample, { windowHours: 48, minFreshMix: 4, nowMs });
  assert.deepEqual(
    mixed.map((v) => v.id),
    ['c1', 'h1', 'c2', 'h2', 'c3', 'old1'],
    '48h fresh videos must alternate by source while keeping 7-day-old rows at the bottom'
  );
});

test('synced categories hide 0-count entries, prevent KimmyKumms/indian false match, and preserve Movies in normalizer', () => {
  assert.deepEqual(resolveCatalogSelection('Trending'), { category: 'Trending', search: '', sort: 'newest' });
  assert.deepEqual(resolveCatalogSelection('Hardcore'), { category: 'Hardcore', search: '', sort: 'newest' });
  assert.deepEqual(resolveCatalogSelection('Creator Leaks'), { category: 'Creator Leaks', search: '', sort: 'newest' });
  assert.deepEqual(resolveCatalogSelection('Movies'), { category: 'Movies', search: '', sort: 'newest' });

  assert.equal(getCardTopicLabel({ category: 'Creator Leaks', tags: ['onlyfans'] }), 'Creator Leaks');
  assert.equal(getCardTopicLabel({ category: 'Movies', tags: ['cinema'] }), 'Movies');

  const videos = [
    { id: '1', title: 'KimmyKumms Takes a BBC Into Her Pussy', category: 'Hardcore', tags: ['kimmykumms', 'trending'] },
    { id: '2', title: 'VIP Model OnlyFans', category: 'Creator Leaks', tags: ['onlyfans'] },
    { id: '3', title: 'Feature Cinema', category: 'Movies', tags: ['movie'] }
  ];
  const catCounts = computeCategoryCounts(videos);
  assert.deepEqual(catCounts, { All: 2, Hardcore: 1, 'Creator Leaks': 1, Movies: 1 });
  assert.deepEqual(getAvailableCategories(catCounts).map((c) => c.id), ['All', 'Movies', 'Creator Leaks', 'Hardcore']);

  const origGetVideos = store.getVideos;
  store.getVideos = () => videos;
  try {
    const indianSearch = api.getLocalVideosPage({ page: 1, pageSize: 20, category: 'All', search: 'indian' });
    assert.equal(indianSearch.total, 0, 'Searching indian must not false-match KimmyKumms via mms substring');
  } finally {
    store.getVideos = origGetVideos;
  }

  assert.equal(classifyAdultCategory('Rough Hardcore Action', [], 'Movies'), 'Movies', 'Movies fallback must never be overwritten');
});

test('Home.jsx keeps one clean header bar + 4 Native Ads for 24 cells, and Navbar keeps compact Categories dropdown', () => {
  const adPositions = Array.from({ length: 20 }, (_, idx) => idx).filter((idx) =>
    showRecommendationAdAfter(idx, 20)
  );
  assert.deepEqual(adPositions, [1, 7, 13, 19], 'Must place 1st ad on Row 1 and yield 20+4=24 grid cards');

  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Home.jsx'), 'utf8');
  assert.ok(!homeSrc.includes('getAvailableQuickTags'), 'Home.jsx must not duplicate category dropdown with a second quick-tag strip');

  const cardSrc = fs.readFileSync(path.join(rootDir, 'src/components/VideoCard.jsx'), 'utf8');
  assert.ok(cardSrc.includes('isFreshUpload(') && /\bNEW\b/.test(cardSrc));

  const navbarSrc = fs.readFileSync(path.join(rootDir, 'src/components/Navbar.jsx'), 'utf8');
  assert.ok(navbarSrc.includes('Synced Categories') && navbarSrc.includes('getAvailableCategories('));
  assert.ok(!navbarSrc.includes('<select'));

  const adminSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Admin.jsx'), 'utf8');
  assert.ok(adminSrc.includes('ADMIN_CATEGORY_OPTIONS'), 'Admin must consume shared ADMIN_CATEGORY_OPTIONS');
});

test('Watch.jsx restores Same Category tab while keeping Movies isolated in store.getRelatedVideos', () => {
  const pool = [
    { id: 'current', category: 'Creator Leaks', tags: ['onlyfans', 'latina'], views: 500 },
    { id: 'same-cat', category: 'Creator Leaks', tags: ['vip'], views: 100 },
    { id: 'other-cat', category: 'Hardcore', tags: ['onlyfans'], views: 9000 },
    { id: 'movie-1', category: 'Movies', tags: ['onlyfans'], views: 99999 }
  ];

  const sameCategory = store.getRelatedVideos(pool[0], 'category', 10, pool);
  assert.ok(sameCategory.every((v) => v.category !== 'Movies'), 'Clip recommendations must never include Movies');
  assert.equal(sameCategory[0].id, 'same-cat', 'Same Category tab must prioritize exact category matches');

  const watchSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Watch.jsx'), 'utf8');
  assert.ok(watchSrc.includes('Same Category'));
});
