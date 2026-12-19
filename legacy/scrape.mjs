#!/usr/bin/env node
// scrape.js
// CLI untuk scrape URL video asli dan mengunduhnya murni menggunakan Node.js.
// Tanpa FFmpeg. Menghasilkan file .ts (Transport Stream).

import * as cheerio from 'cheerio'
import { open } from 'node:fs/promises'
import crypto from 'node:crypto'

const BASE_URL = 'https://kingbokep.tv'
const MAX_SIZE = 100 * 1024 * 1024
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'

// ─── utils ───────────────────────────────────────────────────────────────

const absoluteUrl = (value, base = BASE_URL) => {
  if (!value) return null
  try {
    return new URL(value, base).href
  } catch {
    return null
  }
}

const cleanUrl = value => {
  if (!value) return null
  return String(value)
    .replaceAll('\\/', '/')
    .replaceAll('&amp;', '&')
    .replace(/^['"\s]+|['"\s]+$/g, '')
    .replace(/[<>]+$/g, '')
    .trim()
}

const isImageUrl = url => {
  if (!url) return false
  return /\.(webp|jpg|jpeg|png|gif|avif|svg|bmp|ico)(?:[?#].*)?$/i.test(url)
}

const isBlockedUrl = url => {
  if (!url) return true
  return /\.(css|js|json|xml|txt)(?:[?#].*)?$/i.test(url) || isImageUrl(url)
}

const isPlaylistText = value => {
  if (!value) return false
  const text = value.trim()
  return text.startsWith('#EXTM3U') || /#EXT-X-(TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE|ENDLIST)/i.test(text)
}

const isVideoBuffer = buffer => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false
  const firstFour = buffer.subarray(0, 4).toString()
  const firstThreeHex = buffer.subarray(0, 3).toString('hex')
  const firstFourHex = buffer.subarray(0, 4).toString('hex')
  const bytesFourToEight = buffer.subarray(4, 8).toString()
  const bytesEightToTwelve = buffer.subarray(8, 12).toString()
  const mp4 = bytesFourToEight === 'ftyp'
  const webm = firstFourHex === '1a45dfa3'
  const avi = firstFour === 'RIFF' && bytesEightToTwelve === 'AVI '
  const webp = firstFour === 'RIFF' && bytesEightToTwelve === 'WEBP'
  const mpeg = firstThreeHex === '494433' || firstFourHex === '000001ba' || firstFourHex === '000001b3'
  const transportStream = buffer[0] === 0x47
  return !webp && (mp4 || webm || avi || mpeg || transportStream)
}

const isMp4Buffer = buffer => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false
  return buffer.subarray(4, 8).toString() === 'ftyp'
}

const formatBytes = n => (n ? `${(n / 1024 / 1024).toFixed(2)} MB` : 'unknown')

// ─── fetching & parsing ──────────────────────────────────────────────────

const fetchText = async (url, referer = BASE_URL) => {
  const response = await fetch(url, {
    headers: {
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      referer,
      'user-agent': USER_AGENT
    }
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} saat membuka halaman`)
  return response.text()
}

const getTitle = ($, pageUrl) => {
  const heading = $('h1.catalog-title, h1').first().text().replace(/\s+/g, ' ').trim()
  if (heading) return heading
  const metaTitle = $('meta[property="og:title"], meta[name="twitter:title"]').first().attr('content')?.trim()
  if (metaTitle) return metaTitle.replace(/\s*\|.*$/i, '').trim()
  try {
    const slug = new URL(pageUrl).pathname.split('/').filter(Boolean).pop() || 'video'
    return decodeURIComponent(slug).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').replace(/\b\w/g, v => v.toUpperCase()).trim()
  } catch {
    return 'Video'
  }
}

const getPageData = async pageUrl => {
  const html = await fetchText(pageUrl, BASE_URL)
  const $ = cheerio.load(html)
  const player = $('video#bokep-player, video').first()
  const downloadNode = $('[data-dwurl], [data-download-url]').first()

  const rawStreamUrl = player.attr('data-src') || player.attr('data-video') || player.attr('src') || player.find('source').first().attr('src') || $('meta[property="og:video"]').attr('content') || $('meta[property="og:video:url"]').attr('content')
  const rawDownloadUrl = downloadNode.attr('data-dwurl') || downloadNode.attr('data-download-url') || downloadNode.attr('href')

  return {
    pageUrl,
    title: getTitle($, pageUrl),
    streamUrl: absoluteUrl(cleanUrl(rawStreamUrl), pageUrl),
    downloadUrl: absoluteUrl(cleanUrl(rawDownloadUrl), pageUrl),
    html
  }
}

const extractCandidates = (html, baseUrl) => {
  const $ = cheerio.load(html)
  const result = []
  const add = value => {
    const cleaned = cleanUrl(value)
    const url = absoluteUrl(cleaned, baseUrl)
    if (!url || isBlockedUrl(url) || result.includes(url)) return
    result.push(url)
  }

  $('a[href], video[src], source[src], iframe[src], [data-src], [data-url], [data-file], [data-video], [data-download-url], [data-dwurl]').each((i, el) => {
    add($(el).attr('href') || $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-url') || $(el).attr('data-file') || $(el).attr('data-video') || $(el).attr('data-download-url') || $(el).attr('data-dwurl'))
  })

  $('script').each((i, el) => {
    const script = $(el).html() || ''
    const matches = script.match(/(?:https?:)?\/\/[^"'\s<>]+|(?:https?:)?\/[^"'\s<>]+/g) || []
    for (const match of matches) {
      const value = cleanUrl(match)
      if (/m3u8|mp4|webm|mov|video|stream|download/i.test(value)) add(value)
    }
  })
  return result
}

const getDownloadCandidates = async (downloadUrl, pageUrl) => {
  if (!downloadUrl || isBlockedUrl(downloadUrl)) return []
  const result = []
  const html = await fetchText(downloadUrl, pageUrl)
  result.push(...extractCandidates(html, downloadUrl))
  const $ = cheerio.load(html)
  const iframeUrls = $('iframe[src]').map((i, el) => absoluteUrl(cleanUrl($(el).attr('src')), downloadUrl)).get().filter(url => url && !isBlockedUrl(url))

  for (const iframeUrl of iframeUrls.slice(0, 2)) {
    try {
      const iframeHtml = await fetchText(iframeUrl, downloadUrl)
      result.push(...extractCandidates(iframeHtml, iframeUrl))
    } catch {}
  }
  return [...new Set(result)].filter(url => !isBlockedUrl(url))
}

const inspectCandidate = async (url, referer) => {
  if (!url || isBlockedUrl(url)) return null
  let response
  try {
    response = await fetch(url, { headers: { accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/mp4,video/webm,video/*,application/octet-stream,*/*', referer, 'user-agent': USER_AGENT } })
  } catch {
    return null
  }

  if (!response.ok) return null
  const contentType = response.headers.get('content-type') || ''
  const contentLength = Number(response.headers.get('content-length') || 0)

  if (contentLength > MAX_SIZE) throw new Error(`Ukuran melebihi batas 100 MB (${formatBytes(contentLength)})`)
  if (/image\//i.test(contentType)) return null

  if (/mpegurl|x-mpegurl|vnd\.apple\.mpegurl/i.test(contentType) || /\.m3u8(?:[?#].*)?$/i.test(url)) {
    const playlist = await response.text()
    if (!isPlaylistText(playlist)) return null
    return { type: 'm3u8', url, contentType: contentType || 'application/vnd.apple.mpegurl', size: contentLength || null }
  }

  if (/text\/html|application\/json|application\/xml/i.test(contentType)) return null

  let head = Buffer.alloc(0)
  try {
    if (response.body) {
      const reader = response.body.getReader()
      const chunks = []
      let total = 0
      while (total < 8192) {
        const { value, done } = await reader.read()
        if (done) break
        if (value && value.length) { chunks.push(value); total += value.length }
      }
      reader.cancel().catch(() => {})
      head = Buffer.concat(chunks.map(c => Buffer.from(c)))
    }
  } catch {}

  const extMatch = url.match(/\.(mp4|webm|mov|avi|mkv)(?:[?#]|$)/i)
  const ext = extMatch ? extMatch[1].toLowerCase() : null

  if (!head.length) {
    if (!/video\//i.test(contentType) && !ext) return null
  } else {
    if (!(/video\//i.test(contentType) || isVideoBuffer(head) || !!ext)) return null
  }

  return { type: 'video', url, contentType: contentType || 'video/mp4', size: contentLength || null, direct: isMp4Buffer(head) || /video\/mp4/i.test(contentType), extension: ext || (isMp4Buffer(head) ? 'mp4' : null) }
}

const scrape = async pageUrl => {
  const pageData = await getPageData(pageUrl)
  const candidates = []

  if (pageData.downloadUrl && !isBlockedUrl(pageData.downloadUrl)) {
    candidates.push(pageData.downloadUrl)
    try { candidates.push(...await getDownloadCandidates(pageData.downloadUrl, pageUrl)) } catch {}
  }
  if (pageData.streamUrl && !isBlockedUrl(pageData.streamUrl)) candidates.push(pageData.streamUrl)
  candidates.push(...extractCandidates(pageData.html, pageUrl))

  const unique = [...new Set(candidates)].filter(u => u && !isBlockedUrl(u)).slice(0, 12)
  const results = []

  for (const candidate of unique) {
    try {
      const info = await inspectCandidate(candidate, pageUrl)
      results.push({ candidate, info: info || null })
    } catch (e) {
      results.push({ candidate, error: e.message })
    }
  }
  return { pageData, candidates: unique, results }
}

// ─── Downloader HLS (M3U8) Murni Node.js ─────────────────────────────────

const parseM3U8 = async (url, referer) => {
  const text = await fetchText(url, referer)
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean)

  // Cek jika ini Master Playlist (punya banyak kualitas)
  if (text.includes('#EXT-X-STREAM-INF')) {
    let bestUrl = null
    let maxBandwidth = -1
    
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF:')) {
        const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/)
        const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0
        let nextUrl = null
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].startsWith('#')) { nextUrl = lines[j]; break }
        }
        if (nextUrl && bandwidth >= maxBandwidth) {
          maxBandwidth = bandwidth
          bestUrl = absoluteUrl(nextUrl, url)
        }
      }
    }
    if (bestUrl) return parseM3U8(bestUrl, referer)
  }

  // Media Playlist (Daftar Segmen)
  const segments = []
  let currentKey = null
  let mediaSequence = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = parseInt(line.split(':')[1], 10)
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const methodMatch = line.match(/METHOD=([^,]+)/)
      if (methodMatch && methodMatch[1] !== 'NONE') {
        const uriMatch = line.match(/URI="([^"]+)"/)
        const ivMatch = line.match(/IV=0x([0-9a-fA-F]+)/)
        currentKey = { method: methodMatch[1], uri: uriMatch ? absoluteUrl(uriMatch[1], url) : null, iv: ivMatch ? Buffer.from(ivMatch[1], 'hex') : null }
      } else {
        currentKey = null
      }
    } else if (!line.startsWith('#')) {
      const segUrl = absoluteUrl(line, url)
      if (segUrl) {
        let iv = currentKey?.iv
        if (!iv) {
          const ivBuf = Buffer.alloc(16)
          ivBuf.writeUInt32BE((mediaSequence + segments.length) & 0xFFFFFFFF, 12)
          iv = ivBuf
        }
        segments.push({ url: segUrl, key: currentKey, iv })
      }
    }
  }
  return segments
}

const downloadM3U8 = async (m3u8Url, referer, outputName) => {
  console.log(`\n[DOWNLOAD] Mengambil playlist dari: ${m3u8Url}`)
  const segments = await parseM3U8(m3u8Url, referer)
  
  if (!segments || segments.length === 0) throw new Error('Tidak ada segmen video yang ditemukan di playlist.')
  
  console.log(`[DOWNLOAD] Ditemukan ${segments.length} segmen video.`)
  const outputPath = `${outputName}.ts`
  console.log(`[DOWNLOAD] Menyimpan ke: ${outputPath}`)
  
  const fileHandle = await open(outputPath, 'w')
  const keyCache = {}
  
  try {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]
      process.stdout.write(`\r[DOWNLOAD] Progres: ${i + 1}/${segments.length} segmen...`)
      
      const res = await fetch(seg.url, { headers: { referer, 'user-agent': USER_AGENT } })
      if (!res.ok) throw new Error(`Gagal mengunduh segmen ${i + 1} (HTTP ${res.status})`)
      
      let buffer = Buffer.from(await res.arrayBuffer())
      
      // Jika terenkripsi AES-128
      if (seg.key && seg.key.method === 'AES-128') {
        if (!seg.key.uri) throw new Error('URI kunci dekripsi tidak ditemukan.')
        if (!keyCache[seg.key.uri]) {
          const keyRes = await fetch(seg.key.uri, { headers: { referer, 'user-agent': USER_AGENT } })
          if (!keyRes.ok) throw new Error('Gagal mengunduh kunci dekripsi AES-128.')
          keyCache[seg.key.uri] = Buffer.from(await keyRes.arrayBuffer())
        }
        const decipher = crypto.createDecipheriv('aes-128-cbc', keyCache[seg.key.uri], seg.iv)
        buffer = Buffer.concat([decipher.update(buffer), decipher.final()])
      }
      await fileHandle.write(buffer)
    }
    console.log(`\n[DOWNLOAD] ✅ Berhasil! File disimpan sebagai: ${outputPath}`)
  } finally {
    await fileHandle.close()
  }
}

// ─── output ──────────────────────────────────────────────────────────────

const printHuman = ({ pageData, candidates, results }) => {
  console.log('\n╔══════════════════════════════════════════╗')
  console.log('║           SCRAPE RESULT                  ║')
  console.log('╚══════════════════════════════════════════╝\n')
  console.log(`Title    : ${pageData.title}`)
  console.log(`Page     : ${pageData.pageUrl}`)
  if (pageData.streamUrl) console.log(`Stream   : ${pageData.streamUrl}`)
  if (pageData.downloadUrl) console.log(`Download : ${pageData.downloadUrl}`)
  console.log(`\n─── CANDIDATES (${candidates.length}) ───`)
  
  results.forEach((r, i) => {
    console.log(`\n[${i + 1}] ${r.candidate}`)
    if (r.error) return console.log(`    ✗ error  : ${r.error}`)
    if (!r.info) return console.log(`    ✗ skipped: bukan video / HTML / image / terlalu besar`)
    console.log(`    ✓ type   : ${r.info.type}`)
    console.log(`    ✓ mime   : ${r.info.contentType}`)
    if (r.info.size) console.log(`    ✓ size   : ${formatBytes(r.info.size)}`)
  })

  const valid = results.filter(r => r.info)
  console.log(`\n═══ VALID MEDIA (${valid.length}) ═══`)
  if (!valid.length) return console.log('Tidak ada media valid yang ditemukan.')
  valid.forEach((r, i) => {
    console.log(`\n[${i + 1}] ${r.info.type.toUpperCase()}`)
    console.log(`    URL    : ${r.info.url}`)
  })
  console.log('')
}

// ─── CLI entry ───────────────────────────────────────────────────────────

const main = async () => {
  const args = process.argv.slice(2)
  const flags = args.filter(a => a.startsWith('--') || a.startsWith('-'))
  const urlArg = args.find(a => !a.startsWith('--') && !a.startsWith('-'))

  if (!urlArg) {
    console.error('Usage: node scrape.js <url> [--download] [--json]')
    console.error('Example: node scrape.js https://kingbokep.tv/view/nama-video/ --download')
    process.exit(1)
  }

  let pageUrl
  try { pageUrl = new URL(urlArg).href } catch {
    console.error(`Invalid URL: ${urlArg}`); process.exit(1)
  }

  try {
    const result = await scrape(pageUrl)
    
    if (flags.includes('--json') || flags.includes('-j')) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      printHuman(result)
    }

    // Fitur Download jika flag --download dipanggil
    if (flags.includes('--download') || flags.includes('-d')) {
      const validMedia = result.results.find(r => r.info)
      if (!validMedia) {
        console.error('\n❌ Tidak ada media valid untuk diunduh.')
        process.exit(2)
      }

      if (validMedia.info.type === 'm3u8') {
        const safeTitle = result.pageData.title.replace(/[^a-zA-Z0-9\s-_]/g, '').trim().replace(/\s+/g, '_')
        await downloadM3U8(validMedia.info.url, pageUrl, safeTitle)
      } else {
        console.log(`\n[INFO] Media adalah file video langsung: ${validMedia.info.url}`)
        console.log(`[INFO] Silakan unduh manual menggunakan IDM / wget / curl.`)
      }
    }
  } catch (e) {
    console.error(`\nError: ${e.message}`)
    process.exit(1)
  }
}

main().catch(e => { console.error(e); process.exit(1) })
