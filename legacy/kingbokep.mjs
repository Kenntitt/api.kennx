import * as cheerio from 'cheerio'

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

// ─── fetching ────────────────────────────────────────────────────────────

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
    return decodeURIComponent(slug)
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\b\w/g, v => v.toUpperCase())
      .trim()
  } catch {
    return 'Video'
  }
}

// ─── page parsing ────────────────────────────────────────────────────────

const getPageData = async pageUrl => {
  const html = await fetchText(pageUrl, BASE_URL)
  const $ = cheerio.load(html)
  const player = $('video#bokep-player, video').first()
  const downloadNode = $('[data-dwurl], [data-download-url]').first()

  const rawStreamUrl =
    player.attr('data-src') ||
    player.attr('data-video') ||
    player.attr('src') ||
    player.find('source').first().attr('src') ||
    $('meta[property="og:video"]').attr('content') ||
    $('meta[property="og:video:url"]').attr('content')

  const rawDownloadUrl =
    downloadNode.attr('data-dwurl') ||
    downloadNode.attr('data-download-url') ||
    downloadNode.attr('href')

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
    if (!url || isBlockedUrl(url)) return
    if (result.includes(url)) return
    result.push(url)
  }

  $('a[href], video[src], source[src], iframe[src], [data-src], [data-url], [data-file], [data-video], [data-download-url], [data-dwurl]').each((i, el) => {
    add(
      $(el).attr('href') ||
      $(el).attr('src') ||
      $(el).attr('data-src') ||
      $(el).attr('data-url') ||
      $(el).attr('data-file') ||
      $(el).attr('data-video') ||
      $(el).attr('data-download-url') ||
      $(el).attr('data-dwurl')
    )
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
  const iframeUrls = $('iframe[src]')
    .map((i, el) => absoluteUrl(cleanUrl($(el).attr('src')), downloadUrl))
    .get()
    .filter(url => url && !isBlockedUrl(url))

  for (const iframeUrl of iframeUrls.slice(0, 2)) {
    try {
      const iframeHtml = await fetchText(iframeUrl, downloadUrl)
      result.push(...extractCandidates(iframeHtml, iframeUrl))
    } catch {}
  }

  return [...new Set(result)].filter(url => !isBlockedUrl(url))
}

// ─── inspection: hanya baca header + potongan awal ───────────────────────

const inspectCandidate = async (url, referer) => {
  if (!url || isBlockedUrl(url)) return null

  let response
  try {
    response = await fetch(url, {
      headers: {
        accept: 'application/vnd.apple.mpegurl,application/x-mpegURL,video/mp4,video/webm,video/*,application/octet-stream,*/*',
        referer,
        'user-agent': USER_AGENT
      }
    })
  } catch {
    return null
  }

  if (!response.ok) return null

  const contentType = response.headers.get('content-type') || ''
  const contentLength = Number(response.headers.get('content-length') || 0)

  if (contentLength > MAX_SIZE) {
    throw new Error(`Ukuran melebihi batas 100 MB (${formatBytes(contentLength)})`)
  }

  if (/image\//i.test(contentType)) return null

  // HLS / M3U8
  if (/mpegurl|x-mpegurl|vnd\.apple\.mpegurl/i.test(contentType) || /\.m3u8(?:[?#].*)?$/i.test(url)) {
    const playlist = await response.text()
    if (!isPlaylistText(playlist)) return null
    return {
      type: 'm3u8',
      url,
      contentType: contentType || 'application/vnd.apple.mpegurl',
      contentLength: contentLength || null,
      size: contentLength || null,
      extension: 'm3u8'
    }
  }

  // HTML / JSON / XML → bukan media
  if (/text\/html|application\/json|application\/xml/i.test(contentType)) return null

  // baca potongan awal (max 8 KB) untuk cek signature
  let head = Buffer.alloc(0)
  try {
    if (response.body) {
      const reader = response.body.getReader()
      const chunks = []
      let total = 0
      while (total < 8192) {
        const { value, done } = await reader.read()
        if (done) break
        if (value && value.length) {
          chunks.push(value)
          total += value.length
        }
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
    const valid = /video\//i.test(contentType) || isVideoBuffer(head) || !!ext
    if (!valid) return null
  }

  return {
    type: 'video',
    url,
    contentType: contentType || 'video/mp4',
    contentLength: contentLength || null,
    size: contentLength || null,
    direct: isMp4Buffer(head) || /video\/mp4/i.test(contentType),
    extension: ext || (isMp4Buffer(head) ? 'mp4' : null)
  }
}

// ─── scraping flow ───────────────────────────────────────────────────────

const scrape = async pageUrl => {
  const pageData = await getPageData(pageUrl)
  const candidates = []

  if (pageData.downloadUrl && !isBlockedUrl(pageData.downloadUrl)) {
    candidates.push(pageData.downloadUrl)
    try {
      candidates.push(...await getDownloadCandidates(pageData.downloadUrl, pageUrl))
    } catch {}
  }

  if (pageData.streamUrl && !isBlockedUrl(pageData.streamUrl)) {
    candidates.push(pageData.streamUrl)
  }

  candidates.push(...extractCandidates(pageData.html, pageUrl))

  const unique = [...new Set(candidates)]
    .filter(u => u && !isBlockedUrl(u))
    .slice(0, 12)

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

// ─── output ──────────────────────────────────────────────────────────────

const printHuman = ({ pageData, candidates, results }) => {
  console.log('')
  console.log('╔══════════════════════════════════════════╗')
  console.log('║           SCRAPE RESULT                  ║')
  console.log('╚══════════════════════════════════════════╝')
  console.log('')
  console.log(`Title    : ${pageData.title}`)
  console.log(`Page     : ${pageData.pageUrl}`)
  if (pageData.streamUrl)   console.log(`Stream   : ${pageData.streamUrl}`)
  if (pageData.downloadUrl) console.log(`Download : ${pageData.downloadUrl}`)
  console.log('')

  console.log(`─── CANDIDATES (${candidates.length}) ───`)
  results.forEach((r, i) => {
    console.log(`\n[${i + 1}] ${r.candidate}`)
    if (r.error) {
      console.log(`    ✗ error  : ${r.error}`)
      return
    }
    if (!r.info) {
      console.log(`    ✗ skipped: bukan video / HTML / image / terlalu besar`)
      return
    }
    const info = r.info
    console.log(`    ✓ type   : ${info.type}`)
    console.log(`    ✓ mime   : ${info.contentType}`)
    if (info.size) console.log(`    ✓ size   : ${formatBytes(info.size)}`)
    if (info.type === 'video') {
      console.log(`    ✓ direct : ${info.direct ? 'yes (mp4 playable)' : 'no (perlu remux/transcode)'}`)
      if (info.extension) console.log(`    ✓ ext    : .${info.extension}`)
    }
  })

  const valid = results.filter(r => r.info)
  console.log('')
  console.log(`═══ VALID MEDIA (${valid.length}) ═══`)
  if (!valid.length) {
    console.log('Tidak ada media valid yang ditemukan.')
    return
  }
  valid.forEach((r, i) => {
    const info = r.info
    console.log(`\n[${i + 1}] ${info.type.toUpperCase()}`)
    console.log(`    URL    : ${info.url}`)
    if (info.size) console.log(`    Size   : ${formatBytes(info.size)}`)
    console.log(`    MIME   : ${info.contentType}`)
    if (info.type === 'video') {
      console.log(`    Direct : ${info.direct ? 'yes' : 'no'}`)
      if (info.extension) console.log(`    Ext    : .${info.extension}`)
    }
  })
  console.log('')
}

const printJson = ({ pageData, candidates, results }) => {
  const out = {
    title: pageData.title,
    pageUrl: pageData.pageUrl,
    streamUrl: pageData.streamUrl,
    downloadUrl: pageData.downloadUrl,
    candidates,
    results: results.map(r => ({
      candidate: r.candidate,
      error: r.error || null,
      info: r.info
        ? {
            type: r.info.type,
            url: r.info.url,
            contentType: r.info.contentType,
            size: r.info.size,
            direct: r.info.direct ?? null,
            extension: r.info.extension ?? null
          }
        : null
    }))
  }
  console.log(JSON.stringify(out, null, 2))
}

// ─── CLI entry ───────────────────────────────────────────────────────────

const main = async () => {
  const args = process.argv.slice(2)
  const flags = args.filter(a => a.startsWith('--'))
  const urlArg = args.find(a => !a.startsWith('--'))

  if (!urlArg) {
    console.error('Usage: node scrape.js <url> [--json]')
    console.error('Example: node scrape.js https://kingbokep.tv/view/nama-video/')
    process.exit(1)
  }

  let pageUrl
  try {
    pageUrl = new URL(urlArg).href
  } catch {
    console.error(`Invalid URL: ${urlArg}`)
    process.exit(1)
  }

  try {
    const result = await scrape(pageUrl)
    if (flags.includes('--json')) {
      printJson(result)
    } else {
      printHuman(result)
    }
    const validCount = result.results.filter(r => r.info).length
    process.exit(validCount ? 0 : 2)
  } catch (e) {
    console.error(`Error: ${e.message}`)
    process.exit(1)
  }
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
