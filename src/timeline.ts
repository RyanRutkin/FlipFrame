export const FPS = 30

export type Crop = { x: number; y: number; width: number; height: number }
type Timing = { kind: 'video'; trimStart: number; trimEnd: number; sourceDuration?: number } | { kind: 'image'; duration: number }
export type MediaItem = Timing & {
  id: string
  file: File
  width: number
  height: number
  crop: Crop
}

export function buildTimeline<T extends Timing>(items: T[]): (T & { frames: number; offset: number })[] {
  let totalFrames = 0
  let totalDuration = 0
  return items.map((item) => {
    const duration = item.kind === 'video' ? item.trimEnd - item.trimStart : item.duration
    if (!Number.isFinite(duration) || duration < 1 / FPS ||
      (item.kind === 'video' && (!Number.isFinite(item.trimStart) || item.trimStart < 0 ||
        (item.sourceDuration !== undefined && item.trimEnd > item.sourceDuration)))) {
      throw new Error(item.kind === 'video' ? 'Check the clip trim times.' : 'Image duration must be at least one frame.')
    }
    totalDuration += duration
    const frames = Math.round(totalDuration * FPS) - totalFrames
    const result = { ...item, frames, offset: totalFrames / FPS }
    totalFrames += frames
    return result
  })
}

export function cropPixels(crop: Crop, width: number, height: number) {
  const { x, y, width: w, height: h } = crop
  if (![x, y, w, h, width, height].every(Number.isFinite) || x < 0 || y < 0 ||
      w <= 0 || h <= 0 || x + w > 100 || y + h > 100 || width <= 0 || height <= 0) {
    throw new Error('Crop must be inside the image and have a positive width and height.')
  }
  const left = Math.floor(width * x / 100)
  const top = Math.floor(height * y / 100)
  const right = Math.floor(width * (x + w) / 100)
  const bottom = Math.floor(height * (y + h) / 100)
  if (right <= left || bottom <= top) throw new Error('Crop is too small for this media.')
  return { left, top, width: right - left, height: bottom - top }
}
