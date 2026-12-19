#!/usr/bin/env node
// ytaudio-search.mjs
// Cari lagu di YouTube berdasarkan query, lalu unduh audionya saja.

import { Ytdl, Quality } from '@distube/ytdl-core'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

const query = process.argv.slice(2).join(' ')

if (!query) {
  console.error('Usage: node ytaudio-search.mjs <judul_lagu_atau_query>')
  console.error('Contoh: node ytaudio-search.mjs "Tri Puspa Sakit"')
  process.exit(1)
}

// Inisialisasi instance Ytdl
const yt = new Ytdl()

const main = async () => {
  console.log(`🔍 Mencari di YouTube: "${query}"...`)
  
  // 1. Lakukan Pencarian menggunakan fitur bawaan @distube/ytdl-core
  const videos = await yt.search(query, { limit: 1 }) // Ambil 1 hasil teratas
  
  if (!videos || videos.length === 0) {
    console.error('❌ Tidak ada hasil yang ditemukan.')
    process.exit(1)
  }

  // Ambil hasil paling atas
  const topResult = videos[0]
  console.log(`🎯 Ditemukan: ${topResult.title}`)
  console.log(`🔗 URL: ${topResult.url}`)
  console.log(`👤 Channel: ${topResult.author?.name || 'Unknown'}`)
  
  // 2. Siapkan Nama File
  const safeTitle = topResult.title.replace(/[\\/:*?"<>|]/g, '_').substring(0, 80)
  const filename = `${safeTitle}.m4a` // Simpan sebagai m4a (audio)
  
  console.log(`\n⏳ Memulai unduhan AUDIO (format .m4a)...`)

  // 3. Ambil Info Video & Unduh Audio Saja
  const info = await yt.getInfo(topResult.url)
  
  const stream = yt.download(info, {
    quality: Quality.HighestAudio,
    filter: { hasAudio: true, hasVideo: false },
    onProgress: ({ downloaded, total }) => {
      if (total) {
        const percent = (downloaded / total) * 100
        const downloadedMB = (downloaded / 1024 / 1024).toFixed(2)
        const totalMB = (total / 1024 / 1024).toFixed(2)
        process.stdout.write(`\r⬇️  AUDIO: ${percent.toFixed(1)}% | ${downloadedMB}/${totalMB} MB`)
      }
    }
  })

  const writeStream = createWriteStream(filename)

  try {
    await pipeline(stream, writeStream)
    console.log(`\n✅ Selesai! File disimpan: ${filename}`)
  } catch (err) {
    console.error(`\n❌ Gagal mengunduh audio:`, err.message)
  }
}

main().catch(err => {
  console.error('\nTerjadi kesalahan:', err.message)
  process.exit(1)
})
