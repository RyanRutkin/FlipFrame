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
