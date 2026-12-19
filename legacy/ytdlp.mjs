#!/usr/bin/env node
// ytdl.mjs
// Mengunduh Video dan Audio YouTube secara terpisah (Tanpa FFmpeg)
// Menggunakan @distube/ytdl-core v5+ (ESM)

import { Ytdl, Quality } from '@distube/ytdl-core'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

const urlArg = process.argv[2]

if (!urlArg) {
  console.error('Usage: node ytdl.mjs <youtube_url>')
  process.exit(1)
}

// Inisialisasi instance Ytdl
const yt = new Ytdl()

const downloadMedia = async (url, type) => {
  console.log(`\n⏳ Memulai unduhan ${type.toUpperCase()}...`)
  
  // 1. Dapatkan info video
  const info = await yt.getInfo(url)
  const rawTitle = info.videoDetails.title
  const safeTitle = rawTitle.replace(/[\\/:*?"<>|]/g, '_').substring(0, 80)
  const filename = `${safeTitle}_${type}.mp4` // Video disimpan sebagai .mp4

  // 2. Tentukan opsi kualitas & filter
  const options = type === 'video' 
    ? { quality: Quality.HighestVideo, filter: { hasVideo: true, hasAudio: false } }
    : { quality: Quality.HighestAudio, filter: { hasAudio: true, hasVideo: false } }

  // 3. Mulai unduh
  const stream = yt.download(info, {
    ...options,
    onProgress: ({ downloaded, total }) => {
      if (total) {
        const percent = (downloaded / total) * 100
        const downloadedMB = (downloaded / 1024 / 1024).toFixed(2)
        const totalMB = (total / 1024 / 1024).toFixed(2)
        process.stdout.write(`\r⬇️  ${type.toUpperCase()}: ${percent.toFixed(1)}% | ${downloadedMB}/${totalMB} MB`)
      }
    }
  })

  const writeStream = createWriteStream(filename)

  try {
    await pipeline(stream, writeStream)
    console.log(`\n✅ Selesai! File disimpan: ${filename}`)
  } catch (err) {
    console.error(`\n❌ Gagal mengunduh ${type}:`, err.message)
  }
}

const main = async () => {
  console.log('🔍 Menganalisis video YouTube...')
  
  // Unduh Video (hanya gambar)
  await downloadMedia(urlArg, 'video')
  // Unduh Audio (hanya suara)
  await downloadMedia(urlArg, 'audio')

  console.log('\n🎉 Semua unduhan selesai!')
  console.log('💡 Tips: Untuk menonton video ini, putar file video menggunakan VLC, lalu load file audio-nya secara manual.')
}

main().catch(err => {
  console.error('\nTerjadi kesalahan:', err.message)
  process.exit(1)
})
