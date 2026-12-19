#!/usr/bin/env node
// anime-search.mjs (Final Fix)
// Mencari anime di NontonAnimeID - Created by: Kenn dev

import * as cheerio from 'cheerio'
import { CookieJar } from 'tough-cookie'
import fetchCookie from 'fetch-cookie'

const BASE_URL = 'https://s13.nontonanimeid.boats'
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 13; SM-S908E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

const jar = new CookieJar()
const fetchWithCookies = fetchCookie(fetch, jar)

const HEADERS = {
  'User-Agent': USER_AGENT,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,id;q=0.8',
}

const searchAnime = async (query) => {
  const searchUrl = `${BASE_URL}/?s=${encodeURIComponent(query)}`
  const res = await fetchWithCookies(searchUrl, { headers: HEADERS })
  const html = await res.text()
  const $ = cheerio.load(html)
  const results = []

  // Kita cari langsung tag <a> yang punya class as-anime-card
  $('a.as-anime-card').each((i, el) => {
    const url = $(el).attr('href')
    const image = $(el).find('img').attr('src')
    
    // Ambil judul dari h3.as-anime-title (prioritaskan atribut data-title-default)
    const titleNode = $(el).find('.as-anime-title')
    const title = titleNode.attr('data-title-default') || titleNode.text().trim()

    if (title && url) {
      results.push({ title, url, image })
    }
  })

  return results
}

const main = async () => {
  const query = process.argv[2]
  if (!query) {
    console.error(JSON.stringify({ error: 'Usage: node anime-search.mjs "judul anime"' }))
    process.exit(1)
  }

  const result = {
    success: false,
    creator: 'Kenn dev',
    query,
    data: null,
    error: null
  }

  try {
    console.log(`🔍 Mencari anime: "${query}"...`)
    const results = await searchAnime(query)
    result.success = true
    result.data = { total: results.length, results }
  } catch (error) {
    result.error = error.message
  }

  console.log(JSON.stringify(result, null, 2))
}

main()
