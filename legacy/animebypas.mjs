#!/usr/bin/env node
// anime-gateway-bypass.mjs
// Menggunakan Puppeteer untuk menembus JavaScript Challenge di gateway kotakanimeid.link

import puppeteer from 'puppeteer'

const gatewayUrl = process.argv[2]

if (!gatewayUrl) {
  console.error(JSON.stringify({ error: 'Usage: node anime-gateway-bypass.mjs "URL_GATEWAY"' }))
  process.exit(1)
}

const main = async () => {
  console.log('🚀 Menjalankan browser headless...')
  
  // Luncurkan browser
  const browser = await puppeteer.launch({
    headless: true, // Jalankan di latar belakang
    args: ['--no-sandbox', '--disable-setuid-sandbox'] // Opsi agar aman di environment terbatas
  })

  const page = await browser.newPage()

  // Kita akan memantau request jaringan yang keluar dari halaman
  let finalDownloadUrl = null

  // Pasang "penyadap" untuk melihat request yang mengarah ke file media
  page.on('request', (request) => {
    const url = request.url()
    // Filter: Cari URL yang mengarah ke file video (mp4, mkv) atau server download populer
    if (/\.mp4|\.mkv|mega\.nz|acefile|pixeldrain|desustream|mp4upload/i.test(url)) {
      console.log(`\n🎯 Request mencurigakan terdeteksi: ${url.substring(0, 100)}...`)
      finalDownloadUrl = url
    }
  })

  console.log(`🌐 Membuka: ${gatewayUrl}`)
  await page.goto(gatewayUrl, { waitUntil: 'networkidle2', timeout: 60000 })

  console.log('⏳ Menunggu proses generate token selesai...')
  
  // Tunggu beberapa detik untuk memastikan semua JavaScript selesai berjalan
  await new Promise(resolve => setTimeout(resolve, 5000))

  // Jika kita tidak menangkap request file secara langsung, coba cari tombol/link di halaman
  if (!finalDownloadUrl) {
    console.log('🔍 Mencari tombol download di halaman...')
    
    // Cari link yang mungkin muncul setelah token selesai
    const downloadLink = await page.evaluate(() => {
      // Cari elemen <a> yang teksnya mengandung "Unduh" atau "Download"
      const links = Array.from(document.querySelectorAll('a'))
      const target = links.find(a => /unduh|download/i.test(a.innerText) && a.href)
      return target ? target.href : null
    })

    if (downloadLink) {
      finalDownloadUrl = downloadLink
    }
  }

  await browser.close()

  // Cetak hasil
  const result = {
    success: !!finalDownloadUrl,
    creator: 'Kenn dev',
    gateway_url: gatewayUrl,
    download_url: finalDownloadUrl,
    error: finalDownloadUrl ? null : 'Gagal menemukan link download. Mungkin gateway membutuhkan interaksi manual (klik tombol).'
  }

  console.log(JSON.stringify(result, null, 2))
}

main().catch(err => {
  console.error(JSON.stringify({ success: false, error: err.message }))
  process.exit(1)
})
