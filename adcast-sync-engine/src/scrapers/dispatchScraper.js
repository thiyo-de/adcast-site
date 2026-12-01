import { scrapeHornyLeak } from './hornyleakScraper.js';
import { scrapeMyDesi } from './mydesiScraper.js';
import { scrapeCriollasX } from './criollasxScraper.js';
import { scrapeJsonApi } from './jsonApiScraper.js';
import { scrapeFeed } from './feedParser.js';
import { scrapeHtml } from './htmlCrawler.js';

/**
 * Resolves the normalized scraper adapter key for a crawler_sources record.
 */
export function resolveSourceType(source = {}) {
  const explicit = String(source.type || source.source_type || '').toLowerCase().trim();
  const url = String(source.url || '').toLowerCase();

  if (explicit === 'criollasx' || url.includes('criollasx')) return 'criollasx';
  if (explicit === 'mydesi' || url.includes('mydesi')) return 'mydesi';
  if (explicit === 'hornyleak' || url.includes('hornyleak')) return 'hornyleak';
  if (explicit === 'json_api') return 'json_api';
  if (explicit === 'mrss_feed' || explicit === 'rss_feed') return 'mrss_feed';
  if (explicit === 'html_scrape') return 'html_scrape';
  return 'hornyleak';
}

const SCRAPER_HANDLERS = {
  criollasx: scrapeCriollasX,
  mydesi: scrapeMyDesi,
  hornyleak: scrapeHornyLeak,
  json_api: scrapeJsonApi,
  mrss_feed: scrapeFeed,
  html_scrape: scrapeHtml
};

/**
 * Dispatches ingestion to the matched scraper adapter for both scheduler and CLI runners.
 */
export async function dispatchScraper(source, limit = 15) {
  const adapterKey = resolveSourceType(source);
  const handler = SCRAPER_HANDLERS[adapterKey] || scrapeHornyLeak;
  return handler(source, limit);
}
