#!/usr/bin/env node
// yt-downloader.mjs
// Mengunduh Video dan Audio YouTube secara terpisah (Tanpa FFmpeg)
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Quality, Ytdl } from '@distube/ytdl-core'

const urlArg = process.argv[2]

if (!urlArg) {
  console.error('Usage: node yt-downloader.mjs <youtube_url>')
  console.error('Example: node yt-downloader.mjs "https://youtu.be/xxxxxx"')
  process.exit(1)
}

const youtube = new Ytdl()
if (!Ytdl.validateURL(urlArg)) {
  console.error('Error: URL YouTube tidak valid.')
  process.exit(1)
}

const downloadMedia = async (url, type, formatOptions, ext) => {
  console.log(`\n⏳ Memulai unduhan ${type.toUpperCase()} (format .${ext})...`)
  
  // Ambil info video untuk mendapatkan judul
  const info = await youtube.getInfo(url)
  const rawTitle = info.videoDetails.title
  // Bersihkan judul dari karakter yang tidak diizinkan di nama file
  const safeTitle = rawTitle.replace(/[\\/:*?"<>|]/g, '_').substring(0, 80)
  const filename = `${safeTitle}_${type}.${ext}`

  const stream = youtube.download(info, {
    quality: type === 'video' ? Quality.HighestVideo : Quality.HighestAudio,
    filter: { hasVideo: type === 'video', hasAudio: type === 'audio' }
  })

  const writeStream = createWriteStream(filename)

  // Tampilkan progres
  let starttime = Date.now()
  stream.on('progress', (chunkLength, downloaded, total) => {
    const percent = downloaded / total
    const downloadedMB = (downloaded / 1024 / 1024).toFixed(2)
    const totalMB = (total / 1024 / 1024).toFixed(2)
    const now = Date.now()
    const timeElapsed = (now - starttime) / 1000
    const speed = (downloaded / 1024 / timeElapsed).toFixed(2)

    process.stdout.write(`\r⬇️  ${type.toUpperCase()}: ${(percent * 100).toFixed(1)}% | ${downloadedMB}/${totalMB} MB | ${speed} KB/s`)
  })

  try {
    await pipeline(stream, writeStream)
    console.log(`\n✅ Selesai! File disimpan: ${filename}`)
  } catch (err) {
    console.error(`\n❌ Gagal mengunduh ${type}:`, err.message)
  }
}

const main = async () => {
  console.log('🔍 Menganalisis video YouTube...')
  
  // 1. Unduh Video (Kualitas tertinggi, biasanya 1080p/720p MP4)
  // itag 137 = 1080p, 22 = 720p (biasanya sudah include audio, tapi kita paksa videoonly)
  await downloadMedia(urlArg, 'video', null, 'mp4')

  // 2. Unduh Audio (Kualitas tertinggi, biasanya M4A)
  await downloadMedia(urlArg, 'audio', null, 'm4a')

  console.log('\n🎉 Semua unduhan selesai!')
  console.log('💡 Tips: Untuk menontonnya bersamaan, buka file video menggunakan VLC, lalu drag/load file audio-nya secara manual ke VLC. Atau konversi ke MP4 menggunakan FFmpeg jika mau digabung permanen.')
}

main().catch(err => {
  console.error('\nTerjadi kesalahan:', err.message)
  process.exit(1)
})
