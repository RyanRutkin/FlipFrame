import { ALL_FORMATS, BlobSource, Input } from 'mediabunny'
import type { MediaItem } from './timeline'

export async function inspectMedia(file: File, imageDuration: number): Promise<MediaItem> {
  const common = { id: crypto.randomUUID(), file, crop: { x: 0, y: 0, width: 100, height: 100 } }
  if (file.type.startsWith('image/')) {
    const image = await createImageBitmap(file)
    try {
      return { ...common, kind: 'image', width: image.width, height: image.height, duration: imageDuration }
    } finally { image.close() }
  }
  if (!file.type.startsWith('video/')) throw new Error(`${file.name}: select an image or video file.`)
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !await track.canDecode()) throw new Error(`${file.name}: video format or codec is not supported.`)
    const audio = await input.getPrimaryAudioTrack()
    if (audio && !await audio.canDecode()) throw new Error(`${file.name}: audio codec is not supported.`)
    const start = await track.getFirstTimestamp()
    const duration = (await track.computeDuration()) - start
    if (!Number.isFinite(duration) || duration < 1 / 30) throw new Error(`${file.name}: video is too short.`)
    return {
      ...common, kind: 'video', width: await track.getDisplayWidth(), height: await track.getDisplayHeight(),
      trimStart: 0, trimEnd: duration, sourceDuration: duration,
    }
  } finally { input.dispose() }
}

export async function inspectMusic(file: File): Promise<{ duration: number; offset: number }> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !await track.canDecode()) throw new Error(`${file.name}: audio format or codec is not supported.`)
    const first = await track.getFirstTimestamp()
    const duration = await track.computeDuration() - first
    if (!Number.isFinite(duration) || duration < 1 / 30) throw new Error(`${file.name}: audio is too short.`)
    const video = await input.getPrimaryVideoTrack()
    const videoStart = video ? await video.getFirstTimestamp() : first
    return { duration, offset: first - videoStart }
  } finally { input.dispose() }
}

export async function inspectVideoAudio(file: File): Promise<{ duration: number; offset: number } | null> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const audio = await input.getPrimaryAudioTrack()
    if (!audio) return null
    if (!await audio.canDecode()) throw new Error(`${file.name}: audio codec is not supported.`)
    const first = await audio.getFirstTimestamp()
    const video = await input.getPrimaryVideoTrack()
    if (!video) throw new Error(`${file.name}: video is unavailable.`)
    const duration = await audio.computeDuration() - first
    if (!Number.isFinite(duration) || duration < 1 / 30) throw new Error(`${file.name}: audio is too short.`)
    return { duration, offset: first - await video.getFirstTimestamp() }
  } finally { input.dispose() }
}
