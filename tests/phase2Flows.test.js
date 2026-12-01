import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const mockStorage = new Map();
globalThis.localStorage = {
  getItem: (key) => mockStorage.get(key) || null,
  setItem: (key, val) => mockStorage.set(key, String(val)),
  removeItem: (key) => mockStorage.delete(key),
  clear: () => mockStorage.clear()
};

import { store } from '../src/services/store.js';
import { getPlatformFallbackUrl } from '../src/utils/seo.js';

test('getPlatformFallbackUrl preserves YouTube ?v= video ID and parses Facebook/Instagram URLs safely', () => {
  assert.equal(
    getPlatformFallbackUrl('https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&autoplay=1'),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  assert.equal(
    getPlatformFallbackUrl('https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F%3Fv%3D123'),
    'https://www.facebook.com/watch/?v=123'
  );
  assert.equal(
    getPlatformFallbackUrl('https://www.instagram.com/p/ABC123/embed/'),
    'https://www.instagram.com/p/ABC123/'
  );
});

test('store.toggleLike preserves fallbackLikes count for live cloud videos not present in SEED_VIDEOS', () => {
  mockStorage.clear();
  const res1 = store.toggleLike('cloud-video-999', 41);
  assert.equal(res1.isLiked, true);
  assert.equal(res1.totalLikes, 42);

  const res2 = store.toggleLike('cloud-video-999', 42);
  assert.equal(res2.isLiked, false);
  assert.equal(res2.totalLikes, 41);
});

test('Phase 2 cloud flow contracts are cleanly wired in BookmarksDrawer, App, supabase, Watch, and Admin', () => {
  const drawerSrc = fs.readFileSync(path.join(rootDir, 'src/components/BookmarksDrawer.jsx'), 'utf8');
  assert.match(drawerSrc, /api[\s\S]{0,16}\.getVideosByIds/, 'BookmarksDrawer must hydrate cloud videos via api.getVideosByIds');

  const appSrc = fs.readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8');
  assert.ok(appSrc.includes("path = videoId ? `/dmca?video=${encodeURIComponent(videoId)}` : '/dmca'"));
  assert.ok(appSrc.includes('allVideos={videos}'));

  const supaSrc = fs.readFileSync(path.join(rootDir, 'src/services/supabase.js'), 'utf8');
  assert.ok(!supaSrc.includes('source_name, embed_url'), 'getRecentSyncedVideos must select source_id instead of nonexistent source_name');
  assert.ok(supaSrc.includes('source_id, embed_url'));
  assert.ok(supaSrc.includes('ad_title: fullSlot.adTitle || null'));
  assert.ok(supaSrc.includes('extractVideoIdFromParam(parsed.pathname'));
  assert.ok(supaSrc.includes('if (deactivateErr) throw deactivateErr'));

  const watchSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Watch.jsx'), 'utf8');
  assert.ok(watchSrc.includes('api.toggleVideoLike'));
  assert.ok(watchSrc.includes('user_report_misleading_metadata'));
  assert.ok(watchSrc.includes('getPlatformFallbackUrl(video.embed_url)'));

  const adminSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Admin.jsx'), 'utf8');
  assert.ok(adminSrc.includes('crawlerSources.find((s) => s.id === vid.source_id)?.name'));
  assert.ok(adminSrc.includes('[slotId]: updated?.[slotId] || mergedFields'));
  assert.ok(!adminSrc.includes('JuicyAds, TrafficFactory, or Adsterra'));
});
