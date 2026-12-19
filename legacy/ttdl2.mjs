#!/usr/bin/env node
// ttdl.mjs - Pure Scrape (Fixed 403)

import { createWriteStream, writeFileSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

const urlArg = process.argv[2]
if (!urlArg) {
  console.error('Usage: node ttdl.mjs <tiktok_url>')
  process.exit(1)
}

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 13; SM-S908E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1',
}

const main = async () => {
  try {
    console.log(`🔍 Mengambil HTML dari: ${urlArg}`)
    
    const res = await fetch(urlArg, { headers: HEADERS })
    const finalUrl = res.url
    console.log(`🔗 URL Asli: ${finalUrl}`)

    // Ambil cookie dari response
    const cookies = res.headers.get('set-cookie') || ''
    const html = await res.text()

    if (html.length < 5000) {
      writeFileSync('debug.html', html)
      throw new Error(`HTML terlalu pendek (${html.length} bytes). Cek file 'debug.html'.`)
    }

    console.log('✅ HTML didapat. Mencari URL video...')

    // Coba cari downloadAddr dulu (biasanya lebih lengkap dan ada token)
    let videoUrl = null
    const downloadAddrRegex = /"downloadAddr":"([^"]+)"/g
    const playAddrRegex = /"playAddr":"([^"]+)"/g
    
    let match = downloadAddrRegex.exec(html) || playAddrRegex.exec(html)

    if (!match) {
      writeFileSync('debug.html', html)
      throw new Error("Gagal menemukan URL video di HTML. Cek 'debug.html'.")
    }

    videoUrl = JSON.parse(`"${match[1]}"`)
    videoUrl = videoUrl.replace('playwm', 'play') // Hapus watermark jika ada

    console.log(`🎯 URL Video: ${videoUrl.substring(0, 80)}...`)
    console.log(`\n⏳ Memulai unduhan MP4...`)

    // Request kedua: Unduh Video
    const videoRes = await fetch(videoUrl, {
      headers: {
        'User-Agent': HEADERS['User-Agent'],
        'Referer': finalUrl,
        'Cookie': cookies,
        'Accept': '*/*',
        'Range': 'bytes=0-',
      }
    })

    if (!videoRes.ok) {
      throw new Error(`HTTP Error saat unduh: ${videoRes.status}. URL mungkin butuh token tambahan.`)
    }

    const idMatch = finalUrl.match(/\/video\/(\d+)/)
    const filename = `tiktok_${idMatch ? idMatch[1] : Date.now()}.mp4`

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
