import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

import { isPrivateIp, validateUrlDns } from '../netlify/functions/_ssrf.mjs';
import { buildStreamCorsHeaders, resolveStreamTarget } from '../netlify/functions/_streamResolver.mjs';
import { safeFetch } from '../adcast-sync-engine/src/utils/safeFetch.js';

test('SSRF defense blocks private IPs, metadata IPs, IPv6 locals, and non-public DNS results', async () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('[::1]'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('1.1.1.1'), false);

  await assert.rejects(
    validateUrlDns('https://internal.example/', {
      dnsLookup: async () => [{ address: '10.10.0.4', family: 4 }]
    }),
    /SSRF Blocked/i
  );
});

test('resolveStreamTarget rejects unallowlisted hosts, SSRF targets, and wildcard CORS', async () => {
  const blockedCors = buildStreamCorsHeaders(new Headers({ Origin: 'https://evil.example' }));
  assert.equal(blockedCors['Access-Control-Allow-Origin'], undefined);

  const allowedCors = buildStreamCorsHeaders(new Headers({ Origin: 'https://hornyleaks.site' }));
  assert.equal(allowedCors['Access-Control-Allow-Origin'], 'https://hornyleaks.site');

  const loopRes = await resolveStreamTarget('https://127.0.0.1/admin');
  assert.equal(loopRes.status, 403);

  const metaRes = await resolveStreamTarget('http://169.254.169.254/latest/meta-data/');
  assert.equal(metaRes.status, 403);

  const untrustedRes = await resolveStreamTarget('https://example.com/page', {
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }]
  });
  assert.equal(untrustedRes.status, 403);
});

test('safeFetch awaits SSRF checks on 302 redirects and rejects private redirect targets', async () => {
  const calls = [];
  await assert.rejects(
    safeFetch('https://1.1.1.1/start', {
      axiosImpl: async (cfg) => {
        calls.push(cfg.url);
        return {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
          data: ''
        };
      }
    }),
    /Blocked destination/i
  );
  assert.deepEqual(calls, ['https://1.1.1.1/start']);
});

test('discover-source handles non-Cloudflare 403 HTML with single body read', () => {
  const discoverSrc = fs.readFileSync(path.join(rootDir, 'netlify/functions/discover-source.mjs'), 'utf8');
  const textCalls = discoverSrc.match(/res\.text\(/g) || [];
  assert.equal(textCalls.length, 1, 'discover-source.mjs must consume res.text() only once per response');
});

test('isSuppressed fails closed on Supabase error and supabase-schema.sql orders crawler_sources before videos', () => {
  const dbSrc = fs.readFileSync(path.join(rootDir, 'adcast-sync-engine/src/db.js'), 'utf8');
  assert.match(dbSrc, /\[DB SUPPRESSION CHECK NOTICE\][\s\S]{0,80}return true;/);

  const schemaSql = fs.readFileSync(path.join(rootDir, 'supabase-schema.sql'), 'utf8');
  const crawlerCreateIdx = schemaSql.indexOf('CREATE TABLE IF NOT EXISTS public.crawler_sources');
  const videosCreateIdx = schemaSql.indexOf('CREATE TABLE IF NOT EXISTS public.videos');
  assert.ok(crawlerCreateIdx !== -1 && videosCreateIdx !== -1 && crawlerCreateIdx < videosCreateIdx);
  assert.match(schemaSql, /'dead'/);
  assert.match(schemaSql, /ad_title TEXT/);
});
