#!/usr/bin/env node
// ttdl-cookie.mjs - Pure Scrape menggunakan Cookie Jar

import { createWriteStream, writeFileSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { CookieJar } from 'tough-cookie'
import fetchCookie from 'fetch-cookie'

const urlArg = process.argv[2]
if (!urlArg) {
  console.error('Usage: node ttdl-cookie.mjs <tiktok_url>')
  process.exit(1)
}

// 1. Buat "Toples" Cookie
const jar = new CookieJar()
// Bungkus fetch bawaan Node.js agar otomatis pakai toples ini
const fetchWithCookies = fetchCookie(fetch, jar)

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 13; SM-S908E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Upgrade-Insecure-Requests': '1',
}

const main = async () => {
  try {
    console.log(`🔍 Mengambil HTML dari: ${urlArg}`)
    
    // Request 1: Ambil HTML
    const res = await fetchWithCookies(urlArg, { headers: HEADERS })
    const finalUrl = res.url
    console.log(`🔗 URL Asli: ${finalUrl}`)

    const html = await res.text()
    if (html.length < 5000) {
      writeFileSync('debug.html', html)
      throw new Error(`HTML terlalu pendek. TikTok memblokir (cek debug.html).`)
    }

    console.log('✅ HTML didapat. Mencari URL video...')

    // Ekstrak URL (Cari playAddr atau downloadAddr)
    const regex = /"(playAddr|downloadAddr)":"([^"]+)"/g
    let match
    let videoUrl = null

    while ((match = regex.exec(html)) !== null) {
      const type = match[1]
      const url = JSON.parse(`"${match[2]}"`)
      // Prioritaskan downloadAddr atau playAddr yang panjang (punya token)
      if (type === 'downloadAddr' || url.length > 100) {
        videoUrl = url
        break
      }
    }

    if (!videoUrl) throw new Error("Gagal menemukan URL video di HTML.")
    videoUrl = videoUrl.replace('playwm', 'play') // Hilangkan watermark

    console.log(`🎯 URL Video Ditemukan!`)
    console.log(`\n⏳ Memulai unduhan MP4...`)

    // Request 2: Unduh Video (Cookie akan otomatis ditempel oleh fetchWithCookies)
    const videoRes = await fetchWithCookies(videoUrl, {
      headers: {
        'User-Agent': HEADERS['User-Agent'],
        'Referer': finalUrl,
        'Accept': '*/*',
        'Range': 'bytes=0-', // Trik agar dianggap video player
      }
    })

    if (!videoRes.ok) {
      throw new Error(`HTTP Error: ${videoRes.status}. Server CDN menolak.`)
    }

    const idMatch = finalUrl.match(/\/video\/(\d+)/)
    const filename = `tiktok_${idMatch ? idMatch[1] : Date.now()}.mp4`

    // Unduh
    const stream = Readable.fromWeb(videoRes.body)
    const writeStream = createWriteStream(filename)
    await pipeline(stream, writeStream)

    console.log(`\n✅ Sukses! Disimpan sebagai: ${filename}`)
    console.log(`💡 Pindahkan ke galeri: cp *.mp4 ~/storage/downloads/`)

  } catch (error) {
    console.error(`\n❌ Gagal: ${error.message}`)
  }
}

main()
