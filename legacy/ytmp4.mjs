#!/usr/bin/env node
// ytmp4.mjs
// Mengunduh video YouTube yang SUDAH ada suaranya (Max 720p) tanpa FFmpeg
// Dilengkapi dengan custom User-Agent

import { Ytdl } from '@distube/ytdl-core'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

const urlArg = process.argv[2]

// Custom User-Agent (Menyamar sebagai Chrome di Windows)
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

if (!urlArg) {
  console.error('Usage: node ytmp4.mjs <youtube_url>')
  process.exit(1)
}

const yt = new Ytdl()

const main = async () => {
  console.log('🔍 Menganalisis video YouTube...')
  
  // 1. Ambil info video dengan menyertakan User-Agent
  const info = await yt.getInfo(urlArg, {
    requestOptions: {
      headers: {
        'User-Agent': USER_AGENT
      }
    }
  })
  
  const rawTitle = info.videoDetails.title
  const safeTitle = rawTitle.replace(/[\\/:*?"<>|]/g, '_').substring(0, 80)
  const filename = `${safeTitle}.mp4`

  console.log(`🎯 Ditemukan: ${rawTitle}`)

  // 2. Filter HANYA format yang punya audio DAN video sekaligus (Progressive)
  const format = info.formats.find(f => f.hasAudio && f.hasVideo)

  if (!format) {
    console.error('❌ Tidak ada format video+audio sekaligus yang tersedia.')
    process.exit(1)
  }

  console.log(`\n⏳ Memulai unduhan video+audio (Kualitas: ${format.qualityLabel || '360p/720p'})...`)

  // 3. Mulai unduh dengan menyertakan User-Agent
  const stream = yt.download(info, {
    format: format,
    requestOptions: {
      headers: {
        'User-Agent': USER_AGENT
      }
    },
    onProgress: ({ downloaded, total }) => {
      if (total) {
        const percent = (downloaded / total) * 100
        const downloadedMB = (downloaded / 1024 / 1024).toFixed(2)
        const totalMB = (total / 1024 / 1024).toFixed(2)
        process.stdout.write(`\r⬇️  VIDEO: ${percent.toFixed(1)}% | ${downloadedMB}/${totalMB} MB`)
      }
    }
  })

  const writeStream = createWriteStream(filename)

  try {
    await pipeline(stream, writeStream)
    console.log(`\n✅ Selesai! File disimpan: ${filename}`)
  } catch (err) {
    console.error(`\n❌ Gagal mengunduh video:`, err.message)
  }
}

main().catch(err => {
  console.error('\nTerjadi kesalahan:', err.message)
  process.exit(1)
})
