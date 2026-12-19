#!/usr/bin/env node
// xnxx-dl.mjs — Scrape xnxx.com video page and download HLS/MP4
// Usage:
//   node xnxx-dl.mjs "https://www.xnxx.com/video-xxxxx/..."
//   node xnxx-dl.mjs video-xxxxx [-o dir]

import { parseArgs } from 'node:util';
import { mkdir, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline, finished } from 'node:stream/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { CookieJar } from 'tough-cookie';
import makeFetchCookie from 'fetch-cookie';

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const jar = new CookieJar();
const fetchC = makeFetchCookie(globalThis.fetch, jar);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    output: { type: 'string', short: 'o', default: '.' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const input = positionals.join(' ').trim();
if (!input || values.help) {
  console.error('usage: node xnxx-dl.mjs <video-url-or-id> [-o dir]');
  process.exit(input ? 0 : 1);
}

const pageUrl = input.startsWith('http') ? input : `https://www.xnxx.com/video-${input}`;

console.error(`→ Fetching: ${pageUrl}`);
const res = await fetchC(pageUrl, {
  headers: {
    'user-agent': UA,
    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
  },
});

if (!res.ok) {
  console.error(`❌ HTTP ${res.status}`);
  process.exit(1);
}

const html = await res.text();
const $ = cheerio.load(html);

// ── Extract video URLs from html5player scripts ──
const scripts = $('script').map((_, el) => $(el).html()).get().join('\n');

const hlsMatch = scripts.match(/html5player\.setVideoHLS\s*\(\s*['"]([^'"]+)['"]\s*\)/);
const highMatch = scripts.match(/html5player\.setVideoUrlHigh\s*\(\s*['"]([^'"]+)['"]\s*\)/);
const lowMatch = scripts.match(/html5player\.setVideoUrlLow\s*\(\s*['"]([^'"]+)['"]\s*\)/);
const titleMatch = scripts.match(/html5player\.setVideoTitle\s*\(\s*['"]([^'"]+)['"]\s*\)/);

const hlsUrl = hlsMatch ? hlsMatch[1] : null;
const highUrl = highMatch ? highMatch[1] : null;
const lowUrl = lowMatch ? lowMatch[1] : null;
const title = titleMatch ? titleMatch[1] : 'video';

console.error(`🎬 Title: ${title}`);
if (hlsUrl) console.error(`   HLS: ${hlsUrl.slice(0, 90)}...`);
if (highUrl) console.error(`   MP4 High: ${highUrl.slice(0, 90)}...`);

// ── Download logic ──
const safeName = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
await mkdir(values.output, { recursive: true });

async function downloadMp4(url, outFile) {
  console.error(`→ Downloading MP4: ${url.slice(0, 80)}...`);
  const r = await fetchC(url, {
    headers: { 'user-agent': UA, 'referer': pageUrl },
  });
  if (!r.ok) throw new Error(`MP4 HTTP ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(outFile));
  console.error(`✅ MP4 saved: ${outFile}`);
}

async function resolveHlsPlaylist(playlistUrl, depth = 0) {
  if (depth > 3) throw new Error('Nested playlist too deep');
  const r = await fetchC(playlistUrl, {
    headers: { 'user-agent': UA, 'referer': pageUrl },
  });
  if (!r.ok) {
    const b = await r.text().catch(() => '');
    throw new Error(`Playlist HTTP ${r.status}: ${b.slice(0, 120)}`);
  }
  const text = await r.text();
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // Master playlist → pick highest bandwidth
  if (lines.some(l => l.startsWith('#EXT-X-STREAM-INF'))) {
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
        const bw = Number(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] ?? 0);
        const next = lines[i + 1];
        if (next && !next.startsWith('#')) {
          const abs = new URL(next, playlistUrl).href;
          if (!best || bw > best.bw) best = { url: abs, bw };
        }
      }
    }
    if (!best) throw new Error('Master playlist has no stream');
    console.error(`   Master → bandwidth ${best.bw}`);
    return resolveHlsPlaylist(best.url, depth + 1);
  }

  // Media playlist
  let initMap = null;
  const segments = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = line.match(/URI="([^"]+)"/);
      if (m) initMap = new URL(m[1], playlistUrl).href;
    } else if (!line.startsWith('#')) {
      segments.push(new URL(line, playlistUrl).href);
    }
  }
  if (!segments.length) throw new Error('Media playlist empty');
  return { mediaUrl: playlistUrl, initMap, segments };
}

async function downloadHls(playlist, outFile) {
  const ws = createWriteStream(outFile);
  ws.setMaxListeners(0);

  const writeChunk = chunk =>
    new Promise((resolve, reject) => {
      if (ws.destroyed) return reject(new Error('WriteStream destroyed'));
      const onErr = err => { ws.off('drain', onDrain); reject(err); };
      const onDrain = () => { ws.off('error', onErr); resolve(); };
      ws.once('error', onErr);
      if (ws.write(chunk)) {
        ws.off('error', onErr);
        resolve();
      } else {
        ws.once('drain', onDrain);
      }
    });

  const appendWebStream = async webStream => {
    const reader = webStream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        await writeChunk(value);
      }
    } finally {
      reader.releaseLock();
    }
  };

  const hdr = { 'user-agent': UA, 'referer': pageUrl };

  try {
    if (playlist.initMap) {
      console.error('   Downloading init map...');
      const r = await fetchC(playlist.initMap, { headers: hdr });
      if (!r.ok) throw new Error(`Init map HTTP ${r.status}`);
      await appendWebStream(r.body);
    }

    const total = playlist.segments.length;
    console.error(`   Total segments: ${total}`);
    for (let i = 0; i < total; i++) {
      const r = await fetchC(playlist.segments[i], { headers: hdr });
      if (!r.ok) {
        const b = await r.text().catch(() => '');
        throw new Error(`Segment ${i + 1}/${total} HTTP ${r.status}: ${b.slice(0, 120)}`);
      }
      await appendWebStream(r.body);
      if (i === 0 || (i + 1) % 20 === 0 || i + 1 === total) {
        console.error(`   seg ${i + 1}/${total}`);
      }
    }

    await new Promise((resolve, reject) => {
      ws.once('error', reject);
      ws.end(() => resolve());
    });
  } catch (err) {
    ws.destroy();
    throw err;
  }
}

// ── Main download orchestration ──
let finalOut;
let hasAudio = false;

if (highUrl) {
  finalOut = path.resolve(values.output, `${safeName}.mp4`);
  await downloadMp4(highUrl, finalOut);
  hasAudio = true; // MP4 high usually has audio
} else if (hlsUrl) {
  console.error('→ Resolving HLS playlist...');
  const playlist = await resolveHlsPlaylist(hlsUrl);
  const container = playlist.initMap ? 'mp4' : 'ts';
  finalOut = path.resolve(values.output, `${safeName}.${container}`);
  console.error(`→ Downloading HLS to ${finalOut}`);
  await downloadHls(playlist, finalOut);
  // HLS streams from xnxx typically include audio
  hasAudio = true;
} else {
  console.error('❌ No video URL found in page scripts');
  process.exit(1);
}

const st = await stat(finalOut);
console.error(`✅ Done (${(st.size / 1024 / 1024).toFixed(2)} MB)`);

// ── Output JSON ──
console.log(JSON.stringify({
  input,
  pageUrl,
  title,
  file: {
    path: finalOut,
    bytes: st.size,
    container: finalOut.endsWith('.mp4') ? 'mp4' : 'ts',
    has_audio: hasAudio,
  },
  urls: { hls: hlsUrl, high: highUrl, low: lowUrl },
}, null, 2));
