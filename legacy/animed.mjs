#!/usr/bin/env node
// anime-download.mjs (Smart Scraper v3)
// Created by: Kenn dev

import * as cheerio from 'cheerio'
import { CookieJar } from 'tough-cookie'
import fetchCookie from 'fetch-cookie'
import { writeFileSync } from 'node:fs'

const USER_AGENT = 'Mozilla/5.0 (Linux; Android 13; SM-S908E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
const jar = new CookieJar()
const fetchWithCookies = fetchCookie(fetch, jar)
const HEADERS = {
  'User-Agent': USER_AGENT,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
}

const getDownloads = async (animeUrl) => {
  console.log(`📺 Mengambil halaman: ${animeUrl}`)
  const res = await fetchWithCookies(animeUrl, { headers: HEADERS })
  const html = await res.text()
  const $ = cheerio.load(html)

  // 1. Ambil & Bersihkan Judul
  let animeTitle = $('h1.entry-title, .entry-title').first().text().trim()
  animeTitle = animeTitle.replace(/^Nonton\s+/i, '').replace(/\s+Sub Indo$/i, '')

  // 2. Cari Daftar Episode (Mendukung berbagai class layout)
  let targetUrl = animeUrl
  let targetTitle = 'Movie / Single Episode'
  const episodes = []

  const epSelectors = '.episode-list-items a, .episode-item, .eplister ul li a, .meta-episode-item a'
  
  $(epSelectors).each((i, el) => {
    const epUrl = $(el).attr('href')
    const epTitle = $(el).find('.ep-title, .epl-num, .ep-label').text().trim() || $(el).text().trim()
    
    // Cek duplikat
    if (epUrl && !episodes.some(e => e.url === epUrl)) {
      episodes.push({ title: epTitle, url: epUrl })
    }
  })

  // Jika ada episode, ambil yang pertama (terbaru)
  if (episodes.length > 0) {
    targetUrl = episodes[0].url
    targetTitle = episodes[0].title
    console.log(`🎯 Ditemukan Episode: ${targetTitle}`)
  } else {
    console.log(`🎬 Tidak ada daftar episode terpisah. Mengambil link dari halaman saat ini.`)
  }

  // 3. Masuk ke halaman Episode/Player
  console.log(`⏳ Membuka halaman player: ${targetUrl}`)
  const epRes = await fetchWithCookies(targetUrl, { headers: HEADERS })
  const epHtml = await epRes.text()
  writeFileSync('debug-episode.html', epHtml) // Simpan untuk berjaga-jaga

  const $ep = cheerio.load(epHtml)
  const downloadLinks = []
  const seen = new Set()

  // 4. Ekstrak Link Download (Mencari di seluruh tag <a>)
  $ep('a').each((i, el) => {
    const url = $ep(el).attr('href')
    const text = $ep(el).text().replace(/\s+/g, ' ').trim() // Rapikan teks

    if (!url || url.startsWith('#') || url.startsWith('javascript')) return
    if (seen.has(url)) return

    // Filter: Deteksi host download populer ATAU teks resolusi
    const isDownloadHost = /mega\.nz|drive\.google|acefile|zippy|pixeldrain|desustream|kotakanimeid\.link|ouo\.io|kfiles|racaty|mediafire|solidfiles|upfile/i.test(url)
    const isResolutionText = /360p|480p|720p|1080p|MKV|MP4|HEVC|Batch/i.test(text)
    
    // Jika URL internal, hanya ambil jika teksnya ada kata "Download"
    const isInternalLink = url.includes('nontonanimeid.boats')
    const isDownloadText = /download|unduh/i.test(text)

    if (isDownloadHost || isResolutionText || (isInternalLink && isDownloadText)) {
      seen.add(url)
      downloadLinks.push({ label: text || 'Download', url })
    }
  })

  return {
    anime: animeTitle,
    episode: targetTitle,
    episode_url: targetUrl,
    downloads: downloadLinks
  }
}

const main = async () => {
  const animeUrl = process.argv[2]
  if (!animeUrl) {
    console.error(JSON.stringify({ error: 'Usage: node anime-download.mjs "URL anime"' }))
    process.exit(1)
  }

  const result = { success: false, creator: 'Kenn dev', anime_url: animeUrl, data: null, error: null }

  try {
    result.data = await getDownloads(animeUrl)
    result.success = true
  } catch (error) {
    result.error = error.message
  }

  console.log(JSON.stringify(result, null, 2))
}

main()
