import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

test('VideoPlayer fixes spinner border-[3px], isolate stacking, retry resolution, and hls.js .m3u8 support', () => {
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/components/VideoPlayer.jsx'), 'utf8');
  assert.ok(!playerSrc.includes('border-3 '), 'VideoPlayer must use border-[3px] instead of invalid Tailwind border-3');
  assert.ok(playerSrc.includes('border-[3px]'));
  assert.ok(playerSrc.includes('relative isolate w-full aspect-video'));
  assert.ok(playerSrc.includes('await triggerStreamResolve();'));
  assert.ok(playerSrc.includes('hls.js'));
  assert.ok(!playerSrc.includes('sandbox="allow-scripts'), 'Embed iframe must omit sandbox so hosts like Streamtape do not self-block');
});

test('Home Sort menu avoids Navbar z-30 trap and Cinema Mode scopes z-50 to player only', () => {
  const homeSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Home.jsx'), 'utf8');
  assert.ok(!homeSrc.includes('id="catalog-feed" className="relative z-30'));
  assert.ok(homeSrc.includes("isSortOpen ? 'z-50' : 'z-10'"));
  assert.ok(homeSrc.includes('opacity-100 sm:opacity-0 sm:group-hover:opacity-100'));

  const watchSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Watch.jsx'), 'utf8');
  assert.ok(!watchSrc.includes('className={`space-y-6 ${isCinemaMode'));
  assert.ok(watchSrc.includes("<div className={isCinemaMode ? 'relative z-50' : ''}>\n            <VideoPlayer"));
  assert.ok(watchSrc.includes('flex flex-wrap items-center gap-2'));
  assert.ok(watchSrc.includes('text-slate-900 dark:text-slate-100'));
  assert.ok(watchSrc.includes('role="dialog"'));
});

test('Legal.jsx syncs activeTab on route changes and Pagination + Legal adapt to Light mode', () => {
  const legalSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Legal.jsx'), 'utf8');
  assert.ok(legalSrc.includes('setActiveTab(defaultTab)'));
  assert.ok(!legalSrc.includes('#12141F'));
  assert.ok(legalSrc.includes('text-slate-900 dark:text-white'));

  const pagSrc = fs.readFileSync(path.join(rootDir, 'src/components/Pagination.jsx'), 'utf8');
  assert.ok(!pagSrc.includes('font-bold text-slate-200'));
  assert.ok(pagSrc.includes('text-slate-900 dark:text-slate-200'));
});

test('Admin.jsx renders mobile cards for Review Queue, min-w-0 Crawler URL bar, and wrapped DMCA rows', () => {
  const adminSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Admin.jsx'), 'utf8');
  assert.ok(adminSrc.includes('m-rev-${vid.id}') || adminSrc.includes('key={`m-rev-'));
  assert.ok(adminSrc.includes('min-w-0 flex-1 px-3.5 py-2.5'));
  assert.ok(adminSrc.includes('break-all'));
  assert.ok(adminSrc.includes('aria-label="Admin Tools Navigation"'));
});
