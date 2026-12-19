#!/usr/bin/env node
// dm.mjs — Dailymotion GraphQL scraper & downloader (video + audio muxed)
// Usage:
//   node dm.mjs "duka last child" [-o dir] [-i N]
//   node dm.mjs "https://www.dailymotion.com/video/k4LiirKJPTZDK3Liyz0"
//   node dm.mjs k4LiirKJPTZDK3Liyz0

import { parseArgs } from 'node:util';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { CookieJar } from 'tough-cookie';
import makeFetchCookie from 'fetch-cookie';
import path from 'node:path';

const UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

const jar = new CookieJar();
const fetchC = makeFetchCookie(globalThis.fetch, jar);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    output: { type: 'string',  short: 'o', default: '.' },
    index:  { type: 'string',  short: 'i', default: '1' },
    help:   { type: 'boolean', short: 'h', default: false },
  },
});

const input = positionals.join(' ').trim();
if (!input || values.help) {
  console.error('usage: node dm.mjs <url|xid|query> [-o dir] [-i N]');
  process.exit(input ? 0 : 1);
}

// ── 1. deteksi input ──────────────────────────────────────
function detectInput(s) {
  const m = s.match(
    /(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)([a-zA-Z0-9]+)/i
  );
  if (m) return { type: 'xid', xid: m[1] };
  if (/^[a-zA-Z0-9]{6,24}$/.test(s)) return { type: 'xid', xid: s };
  return { type: 'query', query: s };
}

const detected = detectInput(input);
let xid;

if (detected.type === 'xid') {
  xid = detected.xid;
  console.error(`→ xid: ${xid}`);
} else {
  const query = detected.query;
  console.error(`→ search "${query}"`);
  const searchUrl =
    `https://api.dailymotion.com/videos?search=${encodeURIComponent(query)}` +
    `&fields=id,title,url,thumbnail_360_url,duration,views_total,owner.screenname,owner.username,created_time` +
    `&limit=20&sort=relevance`;

  const sres = await fetchC(searchUrl, { headers: { 'user-agent': UA } });
  if (!sres.ok) { console.error(`search HTTP ${sres.status}`); process.exit(1); }
  const sdata = await sres.json();
  const list = sdata?.list ?? [];
  if (!list.length) { console.error('gak ada hasil'); process.exit(1); }
  console.error(`   ${list.length} hasil`);

  const idx = Math.max(0, (Number.parseInt(values.index, 10) || 1) - 1);
  const picked = list[idx];
  if (!picked) { console.error(`hasil ke-${values.index} gak ada`); process.exit(1); }

  xid = picked.id;
  console.error(`🎬 ${picked.title}`);
}

// ── 2. token OAuth ────────────────────────────────────────
async function getToken() {
  console.error('→ minta token OAuth (mobile endpoint)...');
  const res = await fetchC('https://graphql.api.dailymotion.com/oauth/token', {
    method: 'POST',
    headers: {
      'User-Agent': 'dailymotion/240213162706 CFNetwork/1492.0.1 Darwin/23.3.0',
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
      'Authorization': 'Basic MGQyZDgyNjQwOWFmOWU3MmRiNWQ6ODcxNmJmYTVjYmEwMmUwMGJkYTVmYTg1NTliNDIwMzQ3NzIyYWMzYQ==',
    },
    body: 'traffic_segment=&grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`oauth HTTP ${res.status}`);
  const data = await res.json();
  return data.access_token;
}

const token = await getToken();
console.error(`   token: ${token.slice(0, 20)}...`);

// ── 3. GraphQL query ──────────────────────────────────────
const query = `
  query Media($xid: String!) {
    media(xid: $xid) {
      __typename
      ... on Video {
        xid
        hlsURL
        duration
        title
        channel {
          displayName
        }
      }
    }
  }
`;

console.error('→ GraphQL query (media)...');
const gqlRes = await fetchC('https://graphql.api.dailymotion.com/', {
  method: 'POST',
  headers: {
    'User-Agent': 'dailymotion/240213162706 CFNetwork/1492.0.1 Darwin/23.3.0',
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-DM-AppInfo-Version': '7.16.0_240213162706',
    'X-DM-AppInfo-Type': 'iosapp',
    'X-DM-AppInfo-Id': 'com.dailymotion.dailymotion',
  },
  body: JSON.stringify({ operationName: 'Media', query, variables: { xid } }),
});

if (!gqlRes.ok) {
  const body = await gqlRes.text().catch(() => '');
  console.error(`❌ GraphQL HTTP ${gqlRes.status}: ${body.slice(0, 300)}`);
  process.exit(1);
}

const gqlData = await gqlRes.json();
if (gqlData.errors?.length) {
  console.error('❌ GraphQL errors:');
  for (const e of gqlData.errors) console.error(`   - ${e.message}`);
  process.exit(1);
}

const media = gqlData.data?.media;
if (!media || media.__typename !== 'Video' || !media.hlsURL) {
  console.error('❌ media bukan Video atau hlsURL kosong (private/geo-block)');
  process.exit(1);
}

console.error(`🎬 ${media.title} — ${media.channel?.displayName ?? '?'}`);

// ── 4. parse HLS: video + audio ───────────────────────────
console.error('→ resolve HLS master playlist...');
const tracks = await resolveMaster(media.hlsURL);

const safeName = (media.title || xid).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
await mkdir(values.output, { recursive: true });

const videoTmp = path.resolve(values.output, `.${safeName}.video.tmp`);
const audioTmp = path.resolve(values.output, `.${safeName}.audio.tmp`);
const finalOut = path.resolve(values.output, `${safeName}.mp4`);

console.error(`→ unduh video stream (${tracks.video.segments.length} segmen)...`);
await downloadHls(tracks.video, videoTmp);

let hasAudio = false;
if (tracks.audio) {
  console.error(`→ unduh audio stream (${tracks.audio.segments.length} segmen)...`);
  await downloadHls(tracks.audio, audioTmp);
  hasAudio = true;
} else {
  console.error('⚠️ audio stream tidak ditemukan di master playlist');
}

// ── 5. mux pakai ffmpeg -c copy ───────────────────────────
if (hasAudio) {
  console.error('→ mux video + audio dengan ffmpeg (copy)...');
  const r = spawnSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', videoTmp,
    '-i', audioTmp,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c', 'copy',
    '-shortest',
    finalOut,
  ], { stdio: 'inherit' });

  if (r.error || r.status !== 0) {
    console.error('❌ ffmpeg gagal. Pastikan ffmpeg terpasang: pkg install ffmpeg -y');
    console.error(`   file sementara masih ada: ${videoTmp} & ${audioTmp}`);
    process.exit(1);
  }

  await unlink(videoTmp).catch(() => {});
  await unlink(audioTmp).catch(() => {});
} else {
  // tanpa audio, langsung rename video stream
  await unlink(finalOut).catch(() => {});
  const { rename } = await import('node:fs/promises');
  await rename(videoTmp, finalOut);
}

const st = await stat(finalOut);
console.error(`✅ selesai (${(st.size / 1024 / 1024).toFixed(2)} MB)`);

// ── 6. output JSON ────────────────────────────────────────
const fmtDur = s => {
  if (s == null) return null;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
    : `${m}:${String(ss).padStart(2, '0')}`;
};

const out = {
  input,
  video: {
    id: xid,
    title: media.title ?? null,
    uploader: media.channel?.displayName ?? null,
    duration: fmtDur(media.duration),
    duration_s: media.duration ?? null,
  },
  file: {
    path: finalOut,
    bytes: st.size,
    container: 'mp4',
    has_audio: hasAudio,
  },
};

process.stdout.write(JSON.stringify(out, null, 2) + '\n');

// ── helpers HLS ───────────────────────────────────────────
async function fetchText(url) {
  const res = await fetchC(url, {
    headers: {
      'user-agent': UA,
      'referer': 'https://www.dailymotion.com/',
      'origin': 'https://www.dailymotion.com',
      'accept': '*/*',
    },
  });
  if (!res.ok) {
    const b = await res.text().catch(() => '');
    throw new Error(`playlist HTTP ${res.status}: ${b.slice(0, 150)}`);
  }
  return await res.text();
}

function parseAttrs(line) {
  const attrs = {};
  for (const m of line.matchAll(/([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g)) {
    attrs[m[1]] = m[3] ?? m[2];
  }
  return attrs;
}

async function resolveMaster(masterUrl) {
  const text = await fetchText(masterUrl);
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  let bestVideo = null;
  const audioByGroup = new Map();
  let fallbackAudio = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-MEDIA:'.length));
      if ((attrs.TYPE || '').toUpperCase() === 'AUDIO' && attrs.URI) {
        const entry = {
          groupId: attrs['GROUP-ID'] || '',
          default: (attrs.DEFAULT || '').toUpperCase() === 'YES',
          url: new URL(attrs.URI, masterUrl).href,
        };
        if (entry.groupId) {
          if (!audioByGroup.has(entry.groupId)) audioByGroup.set(entry.groupId, []);
          audioByGroup.get(entry.groupId).push(entry);
        }
        if (!fallbackAudio) fallbackAudio = entry;
      }
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = parseAttrs(line.slice('#EXT-X-STREAM-INF:'.length));
      const bw = Number(attrs.BANDWIDTH || 0);
      const next = lines[i + 1];
      if (next && !next.startsWith('#')) {
        const url = new URL(next, masterUrl).href;
        const cand = {
          bw,
          audioGroup: attrs.AUDIO || null,
          url,
        };
        if (!bestVideo || bw > bestVideo.bw) bestVideo = cand;
      }
    }
  }

  if (!bestVideo) {
    // bukan master playlist → langsung media playlist
    const media = await parseMedia(masterUrl);
    return { video: media, audio: null };
  }

  console.error(`   pilih video bandwidth ${bestVideo.bw}`);
  const videoPlaylist = await parseMedia(bestVideo.url);

  let audioEntry = null;
  if (bestVideo.audioGroup && audioByGroup.has(bestVideo.audioGroup)) {
    const list = audioByGroup.get(bestVideo.audioGroup);
    audioEntry = list.find(a => a.default) || list[0];
  } else if (fallbackAudio) {
    audioEntry = fallbackAudio;
  }

  let audioPlaylist = null;
  if (audioEntry) {
    console.error(`   audio group: ${audioEntry.groupId || 'default'}`);
    audioPlaylist = await parseMedia(audioEntry.url);
  }

  return { video: videoPlaylist, audio: audioPlaylist };
}

async function parseMedia(url, depth = 0) {
  if (depth > 3) throw new Error('nested playlist terlalu dalam');
  const text = await fetchText(url);
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // kalau ternyata masih master (nested), resolve lagi
  if (lines.some(l => l.startsWith('#EXT-X-STREAM-INF'))) {
    const nested = await resolveMaster(url);
    return nested.video;
  }

  let initMap = null;
  const segments = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = line.match(/URI="([^"]+)"/);
      if (m) initMap = new URL(m[1], url).href;
    } else if (!line.startsWith('#')) {
      segments.push(new URL(line, url).href);
    }
  }
  if (!segments.length) throw new Error('media playlist kosong');
  return { mediaUrl: url, initMap, segments };
}

async function downloadHls(playlist, outFile) {
  const ws = createWriteStream(outFile);
  ws.setMaxListeners(0);

  let fatalError = null;
  ws.on('error', err => { fatalError = err; });

  const writeChunk = chunk =>
    new Promise((resolve, reject) => {
      if (fatalError) return reject(fatalError);
      if (ws.destroyed) return reject(new Error('WriteStream sudah ditutup'));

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

  const hdr = {
    'user-agent': UA,
    'referer': 'https://www.dailymotion.com/',
    'origin': 'https://www.dailymotion.com',
    'accept': '*/*',
  };

  try {
    if (playlist.initMap) {
      const r = await fetchC(playlist.initMap, { headers: hdr });
      if (!r.ok) throw new Error(`init map HTTP ${r.status}`);
      await appendWebStream(r.body);
    }

    const total = playlist.segments.length;
    for (let i = 0; i < total; i++) {
      const r = await fetchC(playlist.segments[i], { headers: hdr });
      if (!r.ok) {
        const b = await r.text().catch(() => '');
        throw new Error(`seg ${i + 1}/${total} HTTP ${r.status}: ${b.slice(0, 150)}`);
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
