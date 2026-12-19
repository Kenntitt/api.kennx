#!/usr/bin/env node
// xn-search.mjs — Search xnxx.com → JSON
// Usage:
//   node xn-search.mjs "query" [-p 1] [-l 20] [-o out.json] [--pretty]

import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
import * as cheerio from 'cheerio';
import { CookieJar } from 'tough-cookie';
import makeFetchCookie from 'fetch-cookie';

const UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const HEADERS = {
  'user-agent': UA,
  'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  'referer': 'https://www.xnxx.com/',
  'origin': 'https://www.xnxx.com',
  'cache-control': 'no-cache',
  'pragma': 'no-cache',
};

const jar = new CookieJar();
const fetchC = makeFetchCookie(globalThis.fetch, jar);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    page:   { type: 'string',  short: 'p', default: '1' },
    limit:  { type: 'string',  short: 'l', default: '20' },
    output: { type: 'string',  short: 'o' },
    pretty: { type: 'boolean', short: 'P', default: false },
    help:   { type: 'boolean', short: 'h', default: false },
  },
});

const query = positionals.join(' ').trim();
if (!query || values.help) {
  console.error('Cara pakai: node xn-search.mjs "kata kunci" [-p 1] [-l 20] [-o file.json]');
  process.exit(query ? 0 : 1);
}

const pageNum = Math.max(1, Number.parseInt(values.page, 10) || 1);
const limit = Math.max(1, Number.parseInt(values.limit, 10) || 20);

// URL halaman search (page 1 = /search/q, page >1 = /search/q/2)
const encQuery = encodeURIComponent(query).replace(/%20/g, '+');
const searchUrl =
  pageNum === 1
    ? `https://www.xnxx.com/search/${encQuery}`
    : `https://www.xnxx.com/search/${encQuery}/${pageNum}`;

console.error(`→ Buka: ${searchUrl}`);

// Warmup cookie dulu (opsional, biar dapat cit/last_views)
try {
  await fetchC('https://www.xnxx.com/', { headers: HEADERS });
} catch {}

const res = await fetchC(searchUrl, { headers: HEADERS, redirect: 'follow' });
console.error(`← HTTP ${res.status} ${res.statusText}`);

if (!res.ok) {
  const body = await res.text().catch(() => '');
  console.error(`❌ Gagal fetch: ${body.slice(0, 150)}`);
  process.exit(1);
}

const html = await res.text();
const $ = cheerio.load(html);

const results = [];
const seen = new Set();

// ── Helper ekstrak ID dari URL ──
function extractId(href) {
  if (!href) return null;
  const m = href.match(/\/video-([a-zA-Z0-9]+)\//) || href.match(/\/video([0-9]+)\//);
  return m ? m[1] : null;
}

function extractSlug(href) {
  if (!href) return null;
  const m = href.match(/\/video-[^/]+\/([^/?#]+)/);
  return m ? m[1] : null;
}

// ── Selector utama (desktop & mobile) ──
const candidates = $(
  'div.mozaique .thumb-under, div.mozaique .thumb, ' +
  'div[id^="video_"], div.thumb-block, div.thumb'
);

candidates.each((_, el) => {
  if (results.length >= limit) return false;

  const $el = $(el);
  const $a = $el.find('a[href*="/video"]').first();
  const href = $a.attr('href') || $el.find('a').first().attr('href');
  if (!href) return;

  const fullUrl = href.startsWith('http') ? href : `https://www.xnxx.com${href}`;
  const id = extractId(fullUrl);
  if (!id || seen.has(id)) return;
  seen.add(id);

  const title =
    $a.attr('title')?.trim() ||
    $el.find('p.title a').text().trim() ||
    $el.find('.title').text().trim() ||
    $a.text().trim() ||
    null;

  const $img = $el.find('img').first();
  const thumb =
    $img.attr('data-src') ||
    $img.attr('data-original') ||
    $img.attr('src') ||
    null;

  const duration =
    $el.find('span.duration').text().trim() ||
    $el.find('.duration').text().trim() ||
    null;

  const quality =
    $el.find('span.video-hd-mark').text().trim() ||
    $el.find('.video-hd-mark').text().trim() ||
    null;

  results.push({
    id,
    title,
    url: fullUrl,
    slug: extractSlug(fullUrl),
    thumbnail: thumb ? (thumb.startsWith('//') ? `https:${thumb}` : thumb) : null,
    duration,
    quality,
  });
});

// ── Fallback: kalau selector utama kosong, scan semua link /video- ──
if (results.length === 0) {
  console.error('⚠️  Selector utama kosong, pakai fallback scan link /video-...');
  $('a[href*="/video"]').each((_, el) => {
    if (results.length >= limit) return false;
    const href = $(el).attr('href') || '';
    const fullUrl = href.startsWith('http') ? href : `https://www.xnxx.com${href}`;
    const id = extractId(fullUrl);
    if (!id || seen.has(id)) return;
    seen.add(id);

    const title = $(el).attr('title')?.trim() || $(el).text().trim() || null;
    const $img = $(el).find('img').first();
    const thumb = $img.attr('data-src') || $img.attr('src') || null;

    results.push({
      id,
      title,
      url: fullUrl,
      slug: extractSlug(fullUrl),
      thumbnail: thumb ? (thumb.startsWith('//') ? `https:${thumb}` : thumb) : null,
      duration: null,
      quality: null,
    });
  });
}

console.error(`✔ ${results.length} hasil ditemukan (dari total halaman ${pageNum})`);

const output = {
  query,
  page: pageNum,
  url: searchUrl,
  fetched_at: new Date().toISOString(),
  count: results.length,
  items: results,
};

const json = values.pretty ? JSON.stringify(output, null, 2) : JSON.stringify(output);

if (values.output) {
  await writeFile(values.output, json + '\n');
  console.error(`💾 Disimpan ke ${values.output}`);
} else {
  process.stdout.write(json + '\n');
}
