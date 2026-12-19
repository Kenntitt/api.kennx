#!/usr/bin/env node
// tiktokcli.mjs
// CLI Scraper TikTok: Output JSON, Download Video+Audio, & Ekstrak Audio Terpisah.
// Created by: Kenn dev

import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { CookieJar } from 'tough-cookie'
import fetchCookie from 'fetch-cookie'
import { spawn } from 'node:child_process'
import path from 'node:path'

const urlArg = process.argv[2]
const outputDir = process.argv[3] || '.' // Default ke folder saat ini

if (!urlArg) {
  console.error(JSON.stringify({ error: 'Usage: node tiktok-cli.mjs <url> [output_dir]' }))
  process.exit(1)
}

// Pastikan folder output ada
if (!existsSync(outputDir)) {
  mkdirSync(outputDir, { recursive: true })
}

const jar = new CookieJar()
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

const extractAudio = (videoPath, audioPath) => {
  return new Promise((resolve, reject) => {
    const ffmpegPath = '/data/data/com.termux/files/usr/bin/ffmpeg'
    const args = ['-y', '-i', videoPath, '-vn', '-acodec', 'copy', audioPath]
    
    const process = spawn(ffmpegPath, args)
    let errorOutput = ''
    process.stderr.on('data', (data) => errorOutput += data.toString())
    
    process.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`FFmpeg gagal: ${errorOutput}`))
    })
  })
}

const main = async () => {
  const result = {
    success: false,
    creator: 'Kenn dev',
    url: urlArg,
    data: null,
    error: null
  }

  try {
    const res = await fetchWithCookies(urlArg, { headers: HEADERS })
    const finalUrl = res.url
    const html = await res.text()

    if (html.length < 5000) {
      throw new Error('Diblokir oleh TikTok (HTML terlalu pendek).')
    }

    const titleMatch = html.match(/"desc":"([^"]+)"/)
    const authorMatch = html.match(/"uniqueId":"([^"]+)"/) // <-- Ambil author asli lagi
    const idMatch = finalUrl.match(/\/video\/(\d+)/)

    const id = idMatch ? idMatch[1] : Date.now().toString()
    const author = authorMatch ? authorMatch[1] : 'unknown'
    const title = titleMatch ? JSON.parse(`"${titleMatch[1]}"`) : 'TikTok Video'

    const regex = /"(playAddr|downloadAddr)":"([^"]+)"/g
    let match
    let videoUrl = null

    while ((match = regex.exec(html)) !== null) {
      const type = match[1]
      const url = JSON.parse(`"${match[2]}"`)
      if (type === 'downloadAddr' || url.length > 100) {
        videoUrl = url
        break
      }
    }

    if (!videoUrl) throw new Error('URL Video tidak ditemukan di HTML.')
    videoUrl = videoUrl.replace('playwm', 'play')

    const safeAuthor = author.replace(/\s+/g, '_')
    const baseFilename = `tiktok_${safeAuthor}_${id}`
    
    const videoPath = path.join(outputDir, `${baseFilename}.mp4`)
    const audioPath = path.join(outputDir, `${baseFilename}.m4a`)

    const videoRes = await fetchWithCookies(videoUrl, {
      headers: {
        'User-Agent': HEADERS['User-Agent'],
        'Referer': finalUrl,
        'Accept': '*/*',
        'Range': 'bytes=0-',
      }
    })

    if (!videoRes.ok) throw new Error(`HTTP Error saat unduh: ${videoRes.status}`)

    const stream = Readable.fromWeb(videoRes.body)
    const writeStream = createWriteStream(videoPath)
    await pipeline(stream, writeStream)

    let audioStatus = 'success'
    try {
      await extractAudio(videoPath, audioPath)
    } catch (err) {
      audioStatus = `failed: ${err.message}`
    }
    
    result.success = true
    result.data = {
      id,
      author,
      title,
      video_url: videoUrl,
      download: {
        video_file: videoPath,
        audio_file: audioStatus === 'success' ? audioPath : null,
        audio_extraction: audioStatus
      }
    }

  } catch (error) {
    result.error = error.message
  }

  console.log(JSON.stringify(result, null, 2))
}

main()
