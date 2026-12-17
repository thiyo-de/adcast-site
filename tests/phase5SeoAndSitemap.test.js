import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCategoryUrl,
  formatIsoDuration,
  setStaticRouteSEO,
  updateVideoSEO
} from '../src/utils/seo.js';
import {
  buildSitemapXml,
  generateSitemapResponse
} from '../netlify/functions/sitemap.mjs';
import {
  handleBotSeoRequest,
  renderWatchBotHtml,
  renderCatalogBotHtml
} from '../netlify/edge-functions/bot-seo.js';

test('formatIsoDuration parses seconds strings correctly without misreading "45s" as PT45M', () => {
  assert.equal(formatIsoDuration('45s'), 'PT45S');
  assert.equal(formatIsoDuration('1h 5m 20s'), 'PT1H5M20S');
  assert.equal(formatIsoDuration(95), 'PT1M35S');
  assert.equal(formatIsoDuration('12:34'), 'PT12M34S');
});

test('category URLs use consistent + encoding across sitemap, bot-seo, and canonical tags', () => {
  const canonical = buildCategoryUrl('https://hornyleaks.site', 'Creator Leaks', 1);
  assert.equal(canonical, 'https://hornyleaks.site/?category=Creator+Leaks');

  const xml = buildSitemapXml(
    [
      {
        id: 'c1',
        title: 'Creator Scene',
        category: 'Creator Leaks',
        embed_url: 'https://www.hornyleak.tv/embed/100/',
        thumbnail_url: 'https://cdn.example.com/1.jpg',
        is_active: true,
        health_state: 'healthy'
      }
    ],
    'https://hornyleaks.site'
  );
  assert.ok(xml.includes(`<loc>${canonical}</loc>`), 'Sitemap category URL must match canonical + encoding');

  const botHtml = renderCatalogBotHtml({ videos: [], category: 'Creator Leaks', page: 1 });
  assert.ok(botHtml.includes('?category=Creator+Leaks'));
});

test('bot-seo includes Vary: User-Agent, legal route canonicals, empty-page 404 without Next Page, and clean Movies meta', async () => {
  const resDmca = await handleBotSeoRequest(
    new Request('https://hornyleaks.site/dmca', { headers: { 'user-agent': 'Googlebot/2.1' } })
  );
  assert.equal(resDmca.status, 200);
  assert.equal(resDmca.headers.get('vary'), 'User-Agent');
  const dmcaHtml = await resDmca.text();
  assert.ok(dmcaHtml.includes('<link rel="canonical" href="https://hornyleaks.site/dmca" />'));

  const resEmptyPage = await handleBotSeoRequest(
    new Request('https://hornyleaks.site/?page=999', { headers: { 'user-agent': 'Googlebot/2.1' } }),
    undefined,
    { fetchCatalogPage: async () => [] }
  );
  assert.equal(resEmptyPage.status, 404);
  assert.equal(resEmptyPage.headers.get('vary'), 'User-Agent');
  const emptyHtml = await resEmptyPage.text();
  assert.ok(emptyHtml.includes('noindex, follow'));
  assert.ok(!emptyHtml.includes('>Next Page</a>'));

  const movieHtml = renderWatchBotHtml({
    id: 'm1',
    title: 'Sample Tamil Movie',
    category: 'Movies',
    embed_url: 'https://play.onestream.today/stream/page/1',
    thumbnail_url: 'https://cdn.example.com/m.jpg'
  });
  assert.ok(movieHtml.includes('<iframe src="https://play.onestream.today/stream/page/1"'));
  assert.ok(!movieHtml.includes('fuck leaks video'));
});

test('generateSitemapResponse returns HTTP 503 no-store on Supabase error instead of cached 200 OK', async () => {
  const errRes = await generateSitemapResponse(new Request('https://hornyleaks.site/sitemap.xml'), {
    fetchImpl: async () => new Response('db down', { status: 500 })
  });
  assert.equal(errRes.status, 503);
  assert.equal(errRes.headers.get('cache-control'), 'no-store');
});

test('setStaticRouteSEO updates canonical for legal pages and updateVideoSEO prefers duration_seconds', () => {
  const metaStore = {};
  const linkStore = {};
  globalThis.document = {
    title: '',
    head: {
      appendChild: (el) => {
        if (el.tagName === 'LINK') linkStore[el.getAttribute('rel')] = el;
        else metaStore[el.getAttribute('name') || el.getAttribute('property') || el.id] = el;
        return el;
      }
    },
    querySelector: (s) => {
      const lm = s.match(/link\[rel="([^"]+)"\]/);
      if (lm) return linkStore[lm[1]] || null;
      const m = s.match(/\[(?:name|property)="([^"]+)"\]/);
      return m ? metaStore[m[1]] || null : null;
    },
    createElement: (tag) => {
      const attrs = {};
      return { tagName: tag.toUpperCase(), setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k], parentNode: null };
    },
    getElementById: (id) => metaStore[id] || null
  };
  globalThis.window = { location: { href: 'https://hornyleaks.site/terms' } };

  setStaticRouteSEO('terms');
  assert.equal(linkStore.canonical.getAttribute('href'), 'https://hornyleaks.site/terms');

  updateVideoSEO({
    id: 'vid-dur',
    title: 'Short Clip',
    duration: '45s',
    duration_seconds: 45,
    category: 'Movies',
    embed_url: 'https://cdn.example.com/v.mp4'
  });
  const ld = JSON.parse(metaStore['adcast-jsonld-video'].textContent);
  assert.equal(ld.duration, 'PT45S');
  assert.ok(!ld.keywords.includes('fuck leaks video'));
});

test('bot-seo renders Featured Movies spotlight on Homepage Page 1 only without leaking into page 2', async () => {
  const featured = [
    {
      id: 'feat-1',
      title: 'Avengers: Doomsday (2026) Full Movie',
      category: 'Movies',
      thumbnail_url: 'https://cdn.example.com/doomsday.jpg',
      duration: '2:30:00'
    }
  ];
  const adultFeed = [
    { id: 't1', title: 'Trending Clip', category: 'Trending', thumbnail_url: 'https://cdn.example.com/t.jpg', duration: '05:00' }
  ];

  const homeRes = await handleBotSeoRequest(
    new Request('https://hornyleaks.site/', { headers: { 'user-agent': 'Googlebot/2.1' } }),
    undefined,
    {
      fetchCatalogPage: async () => adultFeed,
      fetchFeaturedMovies: async () => featured
    }
  );
  assert.equal(homeRes.status, 200);
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.includes('<section aria-label="Featured Movies">'));
  assert.ok(homeHtml.includes('https://hornyleaks.site/watch/avengers-doomsday-2026-full-movie--feat-1'));
  assert.ok(homeHtml.indexOf('Featured Movies') < homeHtml.indexOf('Trending Clip'));

  const page2Html = renderCatalogBotHtml({ videos: adultFeed, featuredMovies: featured, category: 'All', page: 2 });
  assert.ok(!page2Html.includes('<section aria-label="Featured Movies">'));

  const moviesCatHtml = renderCatalogBotHtml({ videos: featured, featuredMovies: featured, category: 'Movies', page: 1 });
  assert.ok(!moviesCatHtml.includes('<section aria-label="Featured Movies">'));
});

test('External redirect movies use 1-card featured limit and external player CTA after pre-roll', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { isExternalRedirectVideo } = await import('../src/services/store.js');
  assert.equal(isExternalRedirectVideo({ embed_url: 'https://bingebang.sx/movie/play/avengers-doomsday-2026-s6gqte' }), true);
  assert.equal(isExternalRedirectVideo({ tags: ['external-redirect', 'movies'], embed_url: 'https://example.com/v' }), true);
  assert.equal(isExternalRedirectVideo({ tags: ['tamil'], embed_url: 'https://hlx.example.com/video.mp4' }), false);

  const playerSrc = fs.readFileSync(path.resolve('src/components/VideoPlayer.jsx'), 'utf8');
  assert.ok(playerSrc.includes('isExternalRedirectVideo(video)'));
  assert.ok(playerSrc.includes('Watch Full Movie Now'));
  assert.ok(playerSrc.includes('target="_blank"'));

  const appSrc = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8');
  assert.ok(appSrc.includes('api.getFeaturedMovies(1)'));

  const homeSrc = fs.readFileSync(path.resolve('src/pages/Home.jsx'), 'utf8');
  assert.ok(homeSrc.includes('featuredMovies.length === 1'));

  const botWatchHtml = renderWatchBotHtml({
    id: '35cb67d7-73a5-427c-8b5c-8a63ea006095',
    title: 'Avengers: Doomsday (2026) Full Movie HD | Marvel Studios | Robert Downey Jr.',
    category: 'Movies',
    thumbnail_url: 'https://upload.wikimedia.org/wikipedia/en/e/ee/Avengers_Doomsday_poster.jpg',
    embed_url: 'https://bingebang.sx/movie/play/avengers-doomsday-2026-s6gqte',
    tags: ['external-redirect', 'avengers doomsday'],
    duration_seconds: 9900,
    views: 100
  });
  assert.ok(botWatchHtml.includes('Watch Full Movie</a>'));
  assert.ok(!botWatchHtml.includes('<iframe src="https://bingebang.sx'));

  const { store } = await import('../src/services/store.js');
  const mixedPool = [
    { id: 'doom-1', title: 'Avengers: Doomsday', category: 'Movies', tags: ['external-redirect'], embed_url: 'https://bingebang.sx/movie/play/avengers-doomsday-2026-s6gqte', views: 500 },
    { id: 'mov-2', title: 'Regular Tamil Movie', category: 'Movies', tags: ['tamil'], views: 900 },
    { id: 'tr-1', title: 'Hot Trending Clip 1', category: 'Trending', tags: ['trending'], views: 800 },
    { id: 'tr-2', title: 'Hot Trending Clip 2', category: 'Trending', tags: ['trending'], views: 600 },
    { id: 'hc-1', title: 'Other Adult Clip', category: 'Hardcore', tags: ['hardcore'], views: 400 },
  ];
  const doomRelated = store.getRelatedVideos(mixedPool[0], 'smart', 10, mixedPool);
  assert.ok(doomRelated.length >= 2);
  assert.equal(doomRelated[0].category, 'Trending', 'Avengers: Doomsday must prioritize Trending first');
  assert.ok(doomRelated.every((v) => v.category !== 'Movies'), 'Avengers: Doomsday must not show Movies in Recommended Streams');

  const regularMovieRelated = store.getRelatedVideos(mixedPool[1], 'category', 10, mixedPool);
  assert.deepEqual(regularMovieRelated.map((v) => v.id), ['doom-1'], 'Regular Movies must remain isolated in Movies category');

  const watchSrc = fs.readFileSync(path.resolve('src/pages/Watch.jsx'), 'utf8');
  assert.ok(watchSrc.includes("isExternalPromo ? 'Trending' : 'Same Category'"));
});
