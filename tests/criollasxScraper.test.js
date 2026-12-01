import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import {
  extractCriollasxTags,
  parseCriollasxCatalogCards,
  extractCriollasxEmbedUrl,
  scrapeCriollasX
} from '../adcast-sync-engine/src/scrapers/criollasxScraper.js';
import { resolveSourceType } from '../adcast-sync-engine/src/scrapers/dispatchScraper.js';
import { classifyAdultCategory, normalizeVideo } from '../adcast-sync-engine/src/utils/normalizer.js';
import { buildSitemapXml } from '../netlify/functions/sitemap.mjs';

test('parseCriollasxCatalogCards skips sticky promo links and extracts clean video metadata', () => {
  const sampleHtml = `
    <div class="videos-list">
      <article class="thumb-block video-preview-item sticky category-famosas">
        <a href="http://t.me/criollasexclusivos#new_tab" title="telegram promo">
          <img src="https://criollasx.com/wp-content/uploads/2024/10/promo.jpg" />
        </a>
        <span class="duration">37:00</span>
      </article>
      <article class="thumb-block video-preview-item post-31025 category-onlyfans category-onlyfans-latinas tag-joisramirezo tag-colombia-porno">
        <a href="https://criollasx.com/joisramirezo-onlyfans-colombia/" title="JoisRamirezo OnlyFans Colombia">
          <img data-src="https://criollasx.com/wp-content/uploads/2026/11/JoisRamirezo-1.jpg" src="placeholder.jpg" />
        </a>
        <span class="duration">14:35</span>
        <span class="views">4K</span>
      </article>
      <article class="thumb-block video-preview-item post-31011 category-webcamer tag-adrianacroft">
        <a href="/adrianacroft-webcam/" title="Adriana Webcam Session">
          <img src="/wp-content/uploads/2026/11/adriana.jpg" />
        </a>
        <span class="duration">26:00</span>
      </article>
    </div>
    <a class="next page-numbers" href="https://criollasx.com/page/2/">Next</a>
  `;

  const { candidates, nextPageUrl } = parseCriollasxCatalogCards(sampleHtml, 'https://criollasx.com/', 'Trending');
  assert.equal(candidates.length, 2, 'Sticky external Telegram promo must be excluded');
  assert.equal(candidates[0].postUrl, 'https://criollasx.com/joisramirezo-onlyfans-colombia/');
  assert.equal(candidates[0].thumbnail_url, 'https://criollasx.com/wp-content/uploads/2026/11/JoisRamirezo-1.jpg');
  assert.equal(candidates[0].duration, '14:35');
  assert.equal(candidates[0].views, 4000);
  assert.equal(candidates[0].category, 'Creator Leaks');
  assert.ok(candidates[0].tags.includes('onlyfans'));
  assert.equal(candidates[1].category, 'Amateur');
  assert.equal(candidates[1].thumbnail_url, 'https://criollasx.com/wp-content/uploads/2026/11/adriana.jpg');
  assert.equal(nextPageUrl, 'https://criollasx.com/page/2/');

  const tags = extractCriollasxTags('category-onlyfans tag-colombia-porno tag-colombia-porno');
  assert.deepEqual(tags, ['onlyfans', 'colombia porno']);
});

test('extractCriollasxEmbedUrl prefers Mega.nz embed and safely converts Streamtape /v/ links to /e/ iframe URLs', () => {
  const withMega = `
    <div class="responsive-player">
      <iframe src="https://mega.nz/embed/oJxhUK6T#G_fn4WAGhD3nIMcuVm1onRgVbU0ht2ZxbPu0Wr28VuY"></iframe>
      <a href="https://streamtape.com/v/PXr68DwDzxt0Zxd/15.mp4">Download</a>
    </div>
  `;
  assert.equal(
    extractCriollasxEmbedUrl(withMega),
    'https://mega.nz/embed/oJxhUK6T#G_fn4WAGhD3nIMcuVm1onRgVbU0ht2ZxbPu0Wr28VuY'
  );

  const streamtapeOnly = `
    <div class="download">
      <a href="https://streamtape.com/v/PXr68DwDzxt0Zxd/15.mp4">Download MP4</a>
    </div>
  `;
  assert.equal(
    extractCriollasxEmbedUrl(streamtapeOnly),
    'https://streamtape.com/e/PXr68DwDzxt0Zxd/'
  );

  assert.equal(extractCriollasxEmbedUrl('<html><body><p>No player</p></body></html>'), '');
});

test('OnlyFans classification, source_type dispatch, Admin UI, discovery, and Video Sitemap output align cleanly', () => {
  assert.equal(
    classifyAdultCategory('JoisRamirezo OnlyFans Latina Leak', ['onlyfans', 'colombia'], 'Trending'),
    'Creator Leaks'
  );
  assert.equal(resolveSourceType({ source_type: 'criollasx', url: 'https://example.com/' }), 'criollasx');
  assert.equal(resolveSourceType({ url: 'https://criollasx.com/' }), 'criollasx');

  const normalized = normalizeVideo({
    title: 'La Mamá llega en habitación Colombian OnlyFans',
    embed_url: 'https://mega.nz/embed/oJxhUK6T#G_fn4WAGhD3nIMcuVm1onRgVbU0ht2ZxbPu0Wr28VuY',
    thumbnail_url: 'https://criollasx.com/wp-content/uploads/2026/11/JoisRamirezo-1.jpg',
    duration: '14:35',
    category: 'Creator Leaks',
    tags: ['onlyfans', 'colombianas']
  });
  const xml = buildSitemapXml([normalized], 'https://hornyleaks.site');
  assert.ok(xml.includes('<video:player_loc>https://mega.nz/embed/oJxhUK6T#G_fn4WAGhD3nIMcuVm1onRgVbU0ht2ZxbPu0Wr28VuY</video:player_loc>'));
  assert.ok(!xml.includes('<video:player_loc>https://hornyleaks.site/watch/'));

  const adminSrc = fs.readFileSync(path.join(rootDir, 'src/pages/Admin.jsx'), 'utf8');
  assert.ok(adminSrc.includes("value: 'criollasx'"));

  const discoverFn = fs.readFileSync(path.join(rootDir, 'netlify/functions/discover-source.mjs'), 'utf8');
  const criollasIdx = discoverFn.indexOf("url.toLowerCase().includes('criollasx')");
  const rssIdx = discoverFn.indexOf('Check Linked Feed in HTML head');
  assert.ok(criollasIdx !== -1 && rssIdx !== -1 && criollasIdx < rssIdx, 'CriollasX check must precede WordPress RSS fallback');
});

test('scrapeCriollasX evaluates only top N catalog posts, skips known DB items before detail fetches, and surfaces HTTP 403', async () => {
  const makeCard = (n) => `
    <article class="thumb-block video-preview-item post-${1000 + n} category-onlyfans">
      <a href="https://criollasx.com/video-${n}/" title="Video Number ${n}">
        <img src="https://criollasx.com/wp-content/uploads/thumb-${n}.jpg" />
      </a>
      <span class="duration">12:00</span>
    </article>
  `;

  const page1Html = `
    <div class="videos-list">
      ${Array.from({ length: 12 }, (_, idx) => makeCard(idx + 1)).join('')}
    </div>
    <a class="next page-numbers" href="https://criollasx.com/page/2/">Next</a>
  `;
  const page2Html = `
    <div class="videos-list">
      ${Array.from({ length: 15 }, (_, idx) => makeCard(idx + 13)).join('')}
    </div>
    <a class="next page-numbers" href="https://criollasx.com/page/3/">Next</a>
  `;

  const fetchedUrls = [];
  const existingTitles = new Set(Array.from({ length: 10 }, (_, idx) => `video number ${idx + 1}`));
  const existingThumbs = new Set();

  const mockFetch = async (url) => {
    fetchedUrls.push(url);
    if (url === 'https://criollasx.com/') return { ok: true, status: 200, data: page1Html };
    if (url === 'https://criollasx.com/page/2/') return { ok: true, status: 200, data: page2Html };
    const m = url.match(/video-(\d+)\//);
    const idNum = m ? m[1] : '0';
    return {
      ok: true,
      status: 200,
      data: `<iframe src="https://mega.nz/embed/file${idNum}#key${idNum}"></iframe>`
    };
  };

  const results = await scrapeCriollasX(
    { id: 'src-cx', url: 'https://criollasx.com/', category: 'Creator Leaks' },
    20,
    {
      fetchFn: mockFetch,
      sleepFn: async () => {},
      knownLookups: { existingThumbs, existingTitles }
    }
  );

  // Top 20 evaluated: 1-10 were known (skipped cleanly without detail fetches), 11-20 fetched -> 10 new videos
  assert.equal(results.length, 10, 'Must fetch only remaining 10 unseen posts within top 20 window');
  assert.equal(results[0].title, 'Video Number 11');
  assert.equal(results[9].title, 'Video Number 20');
  assert.ok(!fetchedUrls.includes('https://criollasx.com/page/3/'), 'Must stop once top 20 cards are evaluated');
  assert.ok(!fetchedUrls.includes('https://criollasx.com/video-1/'), 'Known video detail pages must be skipped');
  assert.ok(!fetchedUrls.includes('https://criollasx.com/video-21/'), 'Posts beyond top 20 window must not be fetched');

  const blocked = await scrapeCriollasX(
    { id: 'src-cx', url: 'https://criollasx.com/', category: 'Creator Leaks' },
    20,
    {
      fetchFn: async () => ({ ok: false, status: 403, data: null }),
      sleepFn: async () => {},
      knownLookups: { existingThumbs: new Set(), existingTitles: new Set() }
    }
  );
  assert.equal(blocked.length, 0);
  assert.equal(blocked.httpError, 'HTTP 403 fetching catalog');
});
