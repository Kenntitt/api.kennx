#!/usr/bin/env node
import { Ytdl } from '@distube/ytdl-core'
import { createWriteStream, unlink } from 'node:fs'
import { spawn } from 'node:child_process'

const urlArg = process.argv[2]
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// Memanggil FFmpeg yang sudah kamu pastikan terinstal di Termux
const FFMPEG_PATH = '/data/data/com.termux/files/usr/bin/ffmpeg'

if (!urlArg) {
  console.error('Usage: node ytmp4-merge.mjs <youtube_url>')
  process.exit(1)
}

const yt = new Ytdl()

const downloadToFile = (stream, filename) => {
  return new Promise((resolve, reject) => {
    const writeStream = createWriteStream(filename)
    stream.pipe(writeStream)
    stream.on('end', resolve)
    stream.on('error', reject)
    writeStream.on('error', reject)
  })
}

const mergeVideoAudio = (videoFile, audioFile, outputFile) => {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-i', videoFile, '-i', audioFile,
      '-c', 'copy', '-movflags', '+faststart', '-y', outputFile
    ]

    console.log('⚙️  Menggabungkan video dan audio...')
    const process = spawn(FFMPEG_PATH, args)

    let errorOutput = ''
    process.stderr.on('data', (data) => errorOutput += data.toString())

    process.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`FFmpeg gagal: ${errorOutput}`))
    })
  })
}

const main = async () => {
  console.log('🔍 Menganalisis video...')
  
  const info = await yt.getInfo(urlArg, {
    requestOptions: { headers: { 'User-Agent': USER_AGENT } }
  })
  
  const rawTitle = info.videoDetails.title
  const safeTitle = rawTitle.replace(/[\\/:*?"<>|]/g, '_').substring(0, 80)
  const finalFilename = `${safeTitle}.mp4`
  
  const timestamp = Date.now()
  const tempVideo = `temp_v_${timestamp}.mp4`
  const tempAudio = `temp_a_${timestamp}.m4a`

  const videoFormat = info.formats.find(f => f.hasVideo && f.container === 'mp4' && f.qualityLabel === '1080p') || info.formats.find(f => f.hasVideo && f.container === 'mp4')
  const audioFormat = info.formats.find(f => f.hasAudio && f.container === 'm4a') || info.formats.find(f => f.hasAudio)

  if (!videoFormat || !audioFormat) return console.error('❌ Format tidak ditemukan.')

  console.log(`🎯 Judul: ${rawTitle}`)

  try {
    console.log('\n⏳ Mengunduh Video...')
    const vStream = yt.download(info, { format: videoFormat, requestOptions: { headers: { 'User-Agent': USER_AGENT } } })
    await downloadToFile(vStream, tempVideo)
    
    console.log('⏳ Mengunduh Audio...')
    const aStream = yt.download(info, { format: audioFormat, requestOptions: { headers: { 'User-Agent': USER_AGENT } } })
    await downloadToFile(aStream, tempAudio)

    await mergeVideoAudio(tempVideo, tempAudio, finalFilename)
    console.log(`\n🎉 Sukses! File disimpan sebagai: ${finalFilename}`)

  } catch (err) {
    console.error(`\n❌ Gagal: ${err.message}`)
  } finally {
    unlink(tempVideo, () => {})
    unlink(tempAudio, () => {})
  }
}

main()
