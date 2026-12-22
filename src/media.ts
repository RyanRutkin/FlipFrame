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

export async function inspectMusic(file: File): Promise<void> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !await track.canDecode()) throw new Error(`${file.name}: audio format or codec is not supported.`)
  } finally { input.dispose() }
}
