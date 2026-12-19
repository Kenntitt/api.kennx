import { Ytdl } from '@distube/ytdl-core'
const yt = new Ytdl()
const info = await yt.getInfo(process.argv[2])
info.formats.forEach(f => {
  console.log(`itag: ${f.itag}, quality: ${f.qualityLabel || '-'}, container: ${f.container}, hasAudio: ${f.hasAudio}, hasVideo: ${f.hasVideo}`)
})
