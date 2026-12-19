#!/usr/bin/env node
// fb-wa.mjs — Facebook video downloader for WhatsApp bots
// Created by: Kenn dev
//
// Usage:
//   node fb-wa.mjs <url>                    → 720p direct (fast, default)
//   node fb-wa.mjs <url> --render           → render 1080p (slow ~30-60s)
//   node fb-wa.mjs <url> --download         → unduh ke disk, return path
//   node fb-wa.mjs <url> --quality 1080     → prefer 1080p (implies --render)
//   node fb-wa.mjs <url> --output video.mp4 → custom output path (with --download)
//   node fb-wa.mjs <url> --debug            → save debug-snapsave.js & debug-unpacked.js
//
// Output: JSON to stdout. Logs to stderr. Exit 0=ok, 1=error.

import * as cheerio from 'cheerio'
import { CookieJar } from 'tough-cookie'
import fetchCookie from 'fetch-cookie'
import { writeFileSync, createWriteStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

// ─── Args ──────────────────────────────────────────────────────────────
const args = process.argv.slice(2)

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  process.stderr.write(`fb-wa.mjs — Facebook video downloader for WA bots

Usage:
  node fb-wa.mjs <url>                    Get 720p direct link (fast)
  node fb-wa.mjs <url> --render           Also render 1080p (slow)
  node fb-wa.mjs <url> --download         Download file to disk
  node fb-wa.mjs <url> --quality 1080     Prefer 1080p (implies --render)
  node fb-wa.mjs <url> --output out.mp4   Custom output path (--download)
  node fb-wa.mjs <url> --debug            Save debug files

Output: JSON to stdout, exit 0=ok, 1=error, logs to stderr.
`)
  process.exit(0)
}

const url = args.find(a => /^https?:\/\//i.test(a))
const doRender = args.includes('--render')
const doDownload = args.includes('--download')
const doDebug = args.includes('--debug')
const qIdx = args.indexOf('--quality')
const preferQuality = qIdx >= 0 ? args[qIdx + 1] : '720'
const oIdx = args.indexOf('--output')
const outputPath = oIdx >= 0 ? args[oIdx + 1] : null

// ─── Config ────────────────────────────────────────────────────────────
const BASE = 'https://snapsave.app'
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
  'Origin': BASE,
  'Referer': BASE + '/id'
}
const jar = new CookieJar()
const fetchWithCookies = fetchCookie(fetch, jar)
const sleep = ms => new Promise(r => setTimeout(r, ms))

// ─── Logger (stderr only) ──────────────────────────────────────────────
const log = (...m) => process.stderr.write(`[fb-wa] ${m.join(' ')}\n`)

// ─── JSON output + exit ────────────────────────────────────────────────
const finish = obj => {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n')
  process.exit(obj.ok ? 0 : 1)
}

// ─── Helpers ───────────────────────────────────────────────────────────
async function resolveFacebookUrl(u) {
  if (!/facebook\.com\/share\//i.test(u)) return u
  try {
    const r = await fetch(u, { method: 'GET', redirect: 'follow', headers: { 'User-Agent': HEADERS['User-Agent'] } })
    return r.url || u
  } catch { return u }
}

function unpackDeanEdwards(js) {
  const m = js.match(/\}\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*\d+\s*,\s*"([^"]*)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*\d+\s*\)/)
  if (!m) return null
  const [, packed, alphabet, offsetStr, baseStr] = m
  const offset = parseInt(offsetStr, 10)
  const base = parseInt(baseStr, 10)
  const SEP = alphabet[base]
  if (SEP === undefined) return null
  const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ+/'
  const VALID = DIGITS.slice(0, base)
  let out = '', i = 0
  while (i < packed.length) {
    let s = ''
    while (i < packed.length && packed[i] !== SEP) { s += packed[i]; i++ }
    i++
    if (!s) continue
    for (let j = 0; j < alphabet.length; j++) s = s.split(alphabet[j]).join(String(j))
    let num = 0
    for (let c = 0; c < s.length; c++) {
      const d = VALID.indexOf(s[c])
      if (d < 0) continue
      num += d * Math.pow(base, s.length - 1 - c)
    }
    out += String.fromCharCode(num - offset)
  }
  try { out = Buffer.from(out, 'latin1').toString('utf8') } catch {}
  return out
}

function unescapeJs(s) {
  return s.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (_, c) => {
    if (c[0] === 'u') return String.fromCharCode(parseInt(c.slice(1), 16))
    if (c[0] === 'x') return String.fromCharCode(parseInt(c.slice(1), 16))
    const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0', '"': '"', "'": "'", '\\': '\\', '/': '/' }
    return map[c] ?? c
  })
}

function decodeJwt(token) {
  try {
    const p = token.split('.')[1]
    return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
  } catch { return null }
}

function parseDownloadHtml(html) {
  const $ = cheerio.load(html)
  const out = { thumbnail: null, links_720p: [], render_1080p: [] }
  out.thumbnail = $('img[src*="rapidcdn.app/thumb"]').attr('src') || null

  $('a[href*="rapidcdn.app"]').each((i, el) => {
    const href = $(el).attr('href')
    if (!href) return
    const quality = $(el).closest('tr').find('.video-quality').text().trim() || null
    const tk = href.match(/token=([^&]+)/)
    const jwt = tk ? decodeJwt(decodeURIComponent(tk[1])) : null
    out.links_720p.push({
      quality,
      url: href,
      filename: jwt?.filename || null,
      fbcdn_url: jwt?.url || null,
      fbcdn_ua: jwt?.headers?.['user-agent'] || null
    })
  })

  $('button[onclick*="get_progressApi"]').each((i, el) => {
    const oc = $(el).attr('onclick') || ''
    const rm = oc.match(/get_progressApi\('([^']+)'\)/)
    if (!rm) return
    const quality = $(el).closest('tr').find('.video-quality').text().trim() || null
    out.render_1080p.push({ quality, url: BASE + rm[1] })
  })
  return out
}

async function renderHighQuality(renderUrl) {
  log('Triggering 1080p render...')
  const r1 = await fetchWithCookies(renderUrl, { headers: HEADERS })
  if (!r1.ok) throw new Error(`render.php HTTP ${r1.status}`)
  const task = await r1.json()
  if (!task.task_id) throw new Error(`No task_id: ${JSON.stringify(task)}`)
  log(`task_id=${task.task_id}`)

  for (let i = 0; i < 60; i++) {
    await sleep(3000)
    const r2 = await fetchWithCookies(`${BASE}/task.php?token=${encodeURIComponent(task.task_id)}`, { headers: HEADERS })
    if (!r2.ok) throw new Error(`task.php HTTP ${r2.status}`)
    const st = await r2.json()
    log(`  [${i + 1}] ${st.progress}% (status=${st.status})`)
    if (st.status === -1) throw new Error('Render gagal (status -1)')
    if (st.progress === 100 && st.download_url) return st.download_url
  }
  throw new Error('Render timeout (3 menit)')
}

async function downloadVideo(videoUrl, path) {
  const r = await fetch(videoUrl, { headers: { 'User-Agent': HEADERS['User-Agent'] } })
  if (!r.ok) throw new Error(`download HTTP ${r.status}`)
  await pipeline(Readable.fromWeb(r.body), createWriteStream(path))
}

// ─── Main ──────────────────────────────────────────────────────────────
async function main() {
  if (!url) return finish({ ok: false, error: 'URL tidak valid (harus mulai http:// atau https://)' })
  if (!/facebook\.com|fb\.watch|fb\.com/i.test(url)) {
    return finish({ ok: false, error: 'Hanya mendukung link Facebook' })
  }

  try {
    log('Resolving short link...')
    let resolved = await resolveFacebookUrl(url)
    resolved = resolved.split('?')[0]
    log(`→ ${resolved}`)

    log('Warming up cookie...')
    await fetchWithCookies(BASE + '/id', { headers: HEADERS })

    log('POST /action.php...')
    const form = new URLSearchParams()
    form.append('url', resolved)
    const res = await fetchWithCookies(BASE + '/action.php?lang=id', {
      method: 'POST',
      headers: {
        ...HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: form.toString()
    })
    if (!res.ok) throw new Error(`action.php HTTP ${res.status} (link mungkin private/dihapus)`)
    const js = await res.text()
    log(`Response ${js.length} bytes`)
    if (doDebug) writeFileSync('debug-snapsave.js', js)

    log('Unpacking JS...')
    let unpacked = js
    if (/eval\s*\(function\s*\(/.test(js)) {
      const dec = unpackDeanEdwards(js)
      if (dec && dec.length > 0) unpacked = dec
    }
    log(`Unpacked ${unpacked.length} bytes`)
    if (doDebug) writeFileSync('debug-unpacked.js', unpacked)

    log('Extracting links...')
    const mInner = unpacked.match(/getElementById\(["']download-section["']\)\.innerHTML\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/)

    if (!mInner) {
      // Fallback: cari URL mentah
      const urls = [...new Set((unpacked.match(/https?:\/\/[^\s"'<>\\]+/g) || [])
        .filter(u => u.includes('.mp4') || u.includes('rapidcdn.app') || u.includes('fbcdn.net')))]
      if (!urls.length) throw new Error('Struktur response tidak dikenali. Coba pakai --debug lalu cek debug-unpacked.js')
      return finish({
        ok: true,
        title: 'Facebook Video',
        thumbnail: null,
        video_url: urls[0],
        quality: 'unknown',
        filename: 'video_fb.mp4',
        alternatives: urls.slice(1).map(u => ({ url: u, quality: 'unknown' }))
      })
    }

    const html = unescapeJs(mInner[1].slice(1, -1))
    const extracted = parseDownloadHtml(html)

    if (!extracted.links_720p.length && !extracted.render_1080p.length) {
      throw new Error('Video tidak tersedia (mungkin private/region-locked/dihapus)')
    }

    // ─── Pick quality ──────────────────────────────────────────────────
    let videoUrl = null
    let quality = null
    const want1080 = doRender || preferQuality === 'best' || String(preferQuality).includes('1080')

    if (want1080 && extracted.render_1080p.length) {
      try {
        videoUrl = await renderHighQuality(extracted.render_1080p[0].url)
        quality = extracted.render_1080p[0].quality
      } catch (e) {
        log(`Render gagal: ${e.message} — fallback ke 720p`)
      }
    }

    if (!videoUrl && extracted.links_720p.length) {
      videoUrl = extracted.links_720p[0].url
      quality = extracted.links_720p[0].quality
    }

    if (!videoUrl) throw new Error('Tidak ada URL video yang bisa dipakai')

    // ─── Alternatif ────────────────────────────────────────────────────
    const alternatives = []
    for (const l of extracted.links_720p) {
      if (l.url !== videoUrl) alternatives.push({ quality: l.quality, url: l.url, requires_render: false })
    }
    for (const r of extracted.render_1080p) {
      if (r.url !== videoUrl) alternatives.push({ quality: r.quality, url: r.url, requires_render: true })
    }

    const output = {
      ok: true,
      title: 'Facebook Video',
      thumbnail: extracted.thumbnail,
      video_url: videoUrl,
      quality: quality || 'unknown',
      filename: extracted.links_720p[0]?.filename || 'video_fb.mp4',
      alternatives
    }

    // ─── Download opsional ─────────────────────────────────────────────
    if (doDownload) {
      const path = outputPath || `fb_${(quality || 'video').replace(/\W+/g, '_')}.mp4`
      log(`Downloading → ${path}`)
      await downloadVideo(videoUrl, path)
      const st = await stat(path)
      output.downloaded_path = path
      output.file_size = st.size
      log(`✓ ${(st.size / 1024 / 1024).toFixed(2)} MB`)
    }

    finish(output)

  } catch (err) {
    finish({ ok: false, error: err.message })
  }
}

main()
