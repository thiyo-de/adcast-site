import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import {
  slugifyTitle,
  buildWatchPath,
  extractVideoIdFromParam,
  updateVideoSEO,
  resetDefaultSEO,
  setStaticRouteSEO
} from '../src/utils/seo.js';
import { buildSitemapXml } from '../netlify/functions/sitemap.mjs';
import {
  isBotUserAgent,
  renderWatchBotHtml,
  renderCatalogBotHtml
} from '../netlify/edge-functions/bot-seo.js';

test('buildWatchPath and extractVideoIdFromParam generate keyword slugs and keep legacy UUIDs working', () => {
  const movie = {
    id: '2d4b8596-768e-4996-aece-e645f3a8f0c4',
    title: "I'm Game (2026) Tamil Movie | Dulquer Salmaan & Kayadu"
  };
  const pathUrl = buildWatchPath(movie);
  assert.match(pathUrl, /^\/watch\/i-m-game-2026-tamil-movie-dulquer-salmaan-kayadu--2d4b8596-768e-4996-aece-e645f3a8f0c4$/);

  assert.equal(
    extractVideoIdFromParam('i-m-game-2026-tamil-movie-dulquer-salmaan-kayadu--2d4b8596-768e-4996-aece-e645f3a8f0c4'),
    '2d4b8596-768e-4996-aece-e645f3a8f0c4'
  );
  assert.equal(
    extractVideoIdFromParam('2d4b8596-768e-4996-aece-e645f3a8f0c4'),
    '2d4b8596-768e-4996-aece-e645f3a8f0c4'
  );
  assert.equal(slugifyTitle('A & B -- Test!!!'), 'a-b-test');
});

test('buildSitemapXml builds escaped Video XML sitemap excluding quarantined/inactive videos', () => {
  const videos = [
    {
      id: 'vid-1',
      title: 'Action & Drama <HD>',
      thumbnail_url: 'https://cdn.example.com/thumb.jpg?a=1&b=2',
      embed_url: 'https://www.hornyleak.tv/embed/33794/?a=1&b=2',
      duration_seconds: 900,
      category: 'Movies',
      tags: ['action', 'tamil'],
      views: 1500,
      rating: 96,
      is_active: true,
      health_state: 'healthy',
      created_at: '2026-11-30T10:00:00Z'
    },
    {
      id: 'vid-direct',
      title: 'Direct MP4 Clip',
      thumbnail_url: 'https://cdn.example.com/mp4.jpg',
      embed_url: 'https://cdn.example.com/video.mp4',
      duration_seconds: 320,
      category: 'Trending',
      is_active: true,
      health_state: 'healthy'
    },
    {
      id: 'vid-no-media',
      title: 'Fallback Same Loc Guard',
      thumbnail_url: 'https://cdn.example.com/fallback.jpg',
      embed_url: 'https://hornyleaks.site/watch/fallback-same-loc-guard--vid-no-media',
      category: 'Amateur',
      is_active: true,
      health_state: 'healthy'
    },
    {
      id: 'vid-dead',
      title: 'Broken Video',
      thumbnail_url: 'https://cdn.example.com/dead.jpg',
      embed_url: 'https://www.hornyleak.tv/embed/999/',
      category: 'Hardcore',
      is_active: false,
      health_state: 'quarantined'
    }
  ];

  const xml = buildSitemapXml(videos, 'https://hornyleaks.site');
  assert.ok(xml.includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'));
  assert.ok(xml.includes('<loc>https://hornyleaks.site/watch/action-drama-hd--vid-1</loc>'));
  assert.ok(xml.includes('<loc>https://hornyleaks.site/?category=Movies</loc>'));
  assert.ok(!xml.includes('?category=Hardcore'), 'Sitemap must exclude categories whose only videos are quarantined/inactive');
  assert.ok(xml.includes('<video:title>Action &amp; Drama &lt;HD&gt;</video:title>'));
  assert.ok(xml.includes('<video:player_loc>https://www.hornyleak.tv/embed/33794/?a=1&amp;b=2</video:player_loc>'));
  assert.ok(!xml.includes('<video:player_loc>https://hornyleaks.site/watch/'), 'player_loc must never equal HTML watch landing page');
  assert.ok(xml.includes('<video:content_loc>https://cdn.example.com/video.mp4</video:content_loc>'));
  assert.ok(xml.includes('<loc>https://hornyleaks.site/watch/fallback-same-loc-guard--vid-no-media</loc>'));
  assert.ok(!xml.includes('<video:title>Fallback Same Loc Guard</video:title>'), 'Video block must be omitted if media URL matches landing loc');
  assert.ok(xml.includes('<video:rating>4.8</video:rating>'));
  assert.ok(xml.includes('<video:duration>900</video:duration>'));
  assert.ok(xml.includes('<video:family_friendly>no</video:family_friendly>'));
  assert.ok(!xml.includes('vid-dead'), 'Quarantined/inactive videos must be excluded from sitemap');
});

test('bot-seo Edge pre-renderer detects social/search bots and renders full OpenGraph + VideoObject HTML', () => {
  assert.equal(isBotUserAgent('TelegramBot (like TwitterBot)'), true);
  assert.equal(isBotUserAgent('WhatsApp/2.23.20.0 A'), true);
  assert.equal(isBotUserAgent('Twitterbot/1.0'), true);
  assert.equal(isBotUserAgent('Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)'), true);
  assert.equal(isBotUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'), false);

  const html = renderWatchBotHtml({
    id: 'vid-123',
    title: 'Sample Scene HD',
    thumbnail_url: 'https://cdn.example.com/poster.jpg',
    embed_url: 'https://www.hornyleak.tv/embed/123/',
    category: 'Trending',
    quality: '1080p',
    duration: '12:30',
    views: 4200,
    rating: 98,
    tags: ['trending', 'hd']
  });

  assert.ok(html.includes('<meta property="og:image" content="https://cdn.example.com/poster.jpg" />'));
  assert.ok(html.includes('<meta property="og:title" content="Sample Scene HD | HornyLeaks" />'));
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image" />'));
  assert.ok(html.includes('<link rel="canonical" href="https://hornyleaks.site/watch/sample-scene-hd--vid-123" />'));
  assert.ok(html.includes('"@type":"VideoObject"'));
  assert.ok(html.includes('"embedUrl":"https://www.hornyleak.tv/embed/123/"'));
  assert.ok(!html.includes('"contentUrl":"https://www.hornyleak.tv/embed/123/"'), 'Non-direct player URLs should use embedUrl, not contentUrl');

  const notFoundHtml = renderWatchBotHtml(null);
  assert.ok(notFoundHtml.includes('noindex, nofollow'));

  const catalogHtml = renderCatalogBotHtml({
    videos: [{ id: 'vid-123', title: 'Sample Scene HD', category: 'Trending', duration: '12:30' }],
    category: 'Movies',
    page: 2
  });
  assert.ok(catalogHtml.includes('https://hornyleaks.site/?category=Movies&amp;page=2'));
  assert.ok(catalogHtml.includes('/watch/sample-scene-hd--vid-123'));
  assert.ok(catalogHtml.includes('"@type":"WebSite"'));
  assert.ok(catalogHtml.includes('>All Videos</a>'));
  assert.ok(catalogHtml.includes('category=Movies'));

  const homeBotHtml = renderCatalogBotHtml({ videos: [], category: 'All', page: 1 });
  assert.ok(homeBotHtml.includes('Free Indian, OnlyFans, Fuck Leaks &amp; Movies | HornyLeaks'));
  assert.ok(homeBotHtml.includes('OnlyFans sex videos, fuck leaks'));
});

test('seo.js sets per-route canonicals and brand default image, and static HTML/Netlify config are wired', () => {
  const metaStore = {};
  const linkStore = {};
  globalThis.document = {
    title: '',
    head: {
      appendChild: (el) => {
        if (el.tagName === 'LINK') {
          linkStore[el.getAttribute('rel')] = el;
        } else {
          const key = el.getAttribute('name') || el.getAttribute('property') || el.id;
          metaStore[key] = el;
        }
        return el;
      }
    },
    querySelector: (selector) => {
      const linkMatch = selector.match(/link\[rel="([^"]+)"\]/);
      if (linkMatch) return linkStore[linkMatch[1]] || null;
      const match = selector.match(/\[(?:name|property)="([^"]+)"\]/);
      if (match) return metaStore[match[1]] || null;
      return null;
    },
    createElement: (tag) => {
      const attrs = {};
      return {
        tagName: tag.toUpperCase(),
        setAttribute: (k, v) => { attrs[k] = v; },
        getAttribute: (k) => attrs[k],
        parentNode: null
      };
    },
    getElementById: (id) => metaStore[id] || null
  };
  globalThis.window = {
    location: { href: 'https://hornyleaks.site/?category=Movies&page=2' }
  };

  resetDefaultSEO();
  assert.equal(linkStore.canonical.getAttribute('href'), 'https://hornyleaks.site/?category=Movies&page=2');
  assert.equal(metaStore['og:image'].getAttribute('content'), 'https://hornyleaks.site/icon.png');
  assert.equal(metaStore.robots.getAttribute('content'), 'index, follow');
  assert.match(globalThis.document.title, /Trending Full Movies/i);

  setStaticRouteSEO('admin');
  assert.equal(globalThis.document.title, 'Admin Console | HornyLeaks');
  assert.equal(metaStore.robots.getAttribute('content'), 'noindex, nofollow');
  assert.equal(linkStore.canonical.getAttribute('href'), 'https://hornyleaks.site/admin');
  resetDefaultSEO();
  assert.equal(metaStore.robots.getAttribute('content'), 'index, follow');
  const websiteLd = JSON.parse(metaStore['adcast-jsonld-website'].textContent);
  assert.equal(websiteLd['@type'], 'WebSite');
  assert.equal(websiteLd.name, 'HornyLeaks');

  const manifestJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'public', 'manifest.json'), 'utf8'));
  assert.equal(manifestJson.name, 'HornyLeaks');
  assert.doesNotMatch(manifestJson.description, /cinematic animations|dark obsidian luxury/i);

  updateVideoSEO({
    id: 'abc-123',
    title: 'Test Movie',
    thumbnail_url: 'https://cdn.example.com/p.jpg',
    embed_url: 'https://cdn.example.com/video.mp4',
    duration: '10:00'
  });
  assert.equal(linkStore.canonical.getAttribute('href'), 'https://hornyleaks.site/watch/test-movie--abc-123');
  const ld = JSON.parse(metaStore['adcast-jsonld-video'].textContent);
  assert.equal(ld.contentUrl, 'https://cdn.example.com/video.mp4');

  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('property="og:image" content="https://hornyleaks.site/icon.png"'));
  assert.ok(indexHtml.includes('name="description"'));

  const netlifyToml = fs.readFileSync(path.join(rootDir, 'netlify.toml'), 'utf8');
  assert.ok(netlifyToml.includes('from = "/sitemap.xml"'));
  assert.ok(netlifyToml.includes('force = true'));
  assert.ok(netlifyToml.includes('function = "bot-seo"'));

  const pagination = fs.readFileSync(path.join(rootDir, 'src/components/Pagination.jsx'), 'utf8');
  assert.ok(pagination.includes('href={getPageHref('), 'Pagination must use crawlable anchor links');

  const ageModal = fs.readFileSync(path.join(rootDir, 'src/components/AgeModal.jsx'), 'utf8');
  assert.ok(ageModal.includes('!isSearchCrawler()'), 'AgeModal must not block search crawlers');

  const videoCard = fs.readFileSync(path.join(rootDir, 'src/components/VideoCard.jsx'), 'utf8');
  assert.ok(videoCard.includes('onSelect(video.id, video)'), 'VideoCard must pass video object for slugged URL navigation');

  const watchPage = fs.readFileSync(path.join(rootDir, 'src/pages/Watch.jsx'), 'utf8');
  assert.ok(watchPage.includes('const slugPath = buildWatchPath(found)'), 'Watch page must auto-upgrade plain watch URLs to keyword slug');

  const navbar = fs.readFileSync(path.join(rootDir, 'src/components/Navbar.jsx'), 'utf8');
  assert.ok(navbar.includes('href="/"') && navbar.includes('aria-label="HornyLeaks Home"'), 'Navbar brand logo and text must share one <a href="/"> home container');

  const appFile = fs.readFileSync(path.join(rootDir, 'src/App.jsx'), 'utf8');
  assert.ok(appFile.includes('handleNavigateHome'), 'App must reset filters/page back to / on home brand click');
});
