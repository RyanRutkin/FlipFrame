import { FPS, cropPixels } from './timeline.ts'
import type { Crop } from './timeline.ts'
import type { Clip, Track } from './project.ts'
import { resizeClip } from './project.ts'

export type SegmentDraft = {
  start: string
  duration: string
  sourceStart: string
  sourceEnd: string
  speed: string
  pitch: string
  crop: Crop
  scale: number
  x: number
  y: number
  lastValidSpeed: number
  lastValidSpan: number
  timingEdit: 'duration' | 'speed' | 'source' | null
}

type NumericKey = 'start' | 'duration' | 'sourceStart' | 'sourceEnd' | 'speed' | 'pitch'
const text = (value: number) => String(Number(value.toFixed(8)))
const number = (value: string) => value.trim() === '' ? NaN : Number(value)

export function draftFromClip(clip: Clip): SegmentDraft {
  return {
    start: text(clip.start), duration: text(clip.duration),
    sourceStart: clip.kind === 'image' ? '' : text(clip.sourceStart),
    sourceEnd: clip.kind === 'image' ? '' : text(clip.sourceEnd),
    speed: clip.kind === 'image' ? '' : text(clip.kind === 'audio'
      ? (clip.sourceEnd - clip.sourceStart) / clip.duration : clip.speed),
    pitch: clip.kind === 'audio' ? text(clip.pitch) : '',
    crop: clip.kind === 'audio' ? { x: 0, y: 0, width: 100, height: 100 } : { ...clip.crop },
    scale: clip.kind === 'audio' ? 1 : clip.scale ?? 1,
    x: clip.kind === 'audio' ? 0 : clip.x ?? 0,
    y: clip.kind === 'audio' ? 0 : clip.y ?? 0,
    lastValidSpeed: clip.kind === 'image' ? 1 : clip.kind === 'audio'
      ? (clip.sourceEnd - clip.sourceStart) / clip.duration : clip.speed,
    lastValidSpan: clip.kind === 'image' ? 1 : clip.sourceEnd - clip.sourceStart,
    timingEdit: null,
  }
}

export function updateDraft(draft: SegmentDraft, clip: Clip, key: NumericKey, value: string): SegmentDraft {
  const next = { ...draft, [key]: value }
  if (key === 'duration') next.timingEdit = 'duration'
  if (key === 'speed') next.timingEdit = 'speed'
  if (key === 'sourceStart' || key === 'sourceEnd') next.timingEdit = 'source'
  if (clip.kind === 'image') return next
  const duration = number(draft.duration)
  const newSpan = number(next.sourceEnd) - number(next.sourceStart)
  const newSpeed = number(next.speed)
  if ((key === 'sourceStart' || key === 'sourceEnd') && duration > 0 && newSpan > 0) {
    next.duration = text(duration * newSpan / draft.lastValidSpan)
    next.lastValidSpan = newSpan
  } else if (key === 'speed' && duration > 0 && newSpeed > 0) {
    next.duration = text(duration * draft.lastValidSpeed / newSpeed)
    next.lastValidSpeed = newSpeed
  } else if (key === 'duration' && number(value) > 0) {
    if (clip.kind === 'audio' && newSpan > 0) {
      next.speed = text(newSpan / number(value))
      next.lastValidSpeed = newSpan / number(value)
    }
    if (clip.kind === 'video' && newSpeed > 0 && Number.isFinite(number(next.sourceStart))) {
      next.sourceEnd = text(Math.min(clip.sourceDuration, number(next.sourceStart) + number(value) * newSpeed))
      next.lastValidSpan = number(next.sourceEnd) - number(next.sourceStart)
    }
  }
  return next
}

export function applySegmentDraft(track: Track, clip: Clip, draft: SegmentDraft): Track {
  const start = number(draft.start)
  let duration = number(draft.duration)
  if (!Number.isFinite(start) || start < 0) throw new Error('Clip start must be zero or greater.')
  if (!Number.isFinite(duration) || duration < 1 / FPS - 1e-8) throw new Error('Clip duration must be at least one frame.')
  duration = Math.max(duration, 1 / FPS)
  let edited: Clip = { ...clip, start, duration }
  if (edited.kind !== 'image') {
    const sourceStart = number(draft.sourceStart)
    const sourceEnd = number(draft.sourceEnd)
    const speed = number(draft.speed)
    if (!Number.isFinite(speed) || speed < 0.1 || speed > 8) throw new Error('Speed must be between 0.1× and 8×.')
    if (!Number.isFinite(sourceStart) || !Number.isFinite(sourceEnd) || sourceStart < 0 || sourceEnd <= sourceStart ||
        (edited.sourceDuration !== undefined && sourceEnd > edited.sourceDuration + 1e-8)) throw new Error('Choose a valid source range.')
    if (edited.kind === 'video') edited = { ...edited, sourceStart, sourceEnd: Math.min(sourceEnd, edited.sourceDuration), speed }
    else {
      const pitch = number(draft.pitch)
      if (!Number.isFinite(pitch) || pitch < -24 || pitch > 24) throw new Error('Pitch must be between −24 and 24 semitones.')
      if (draft.timingEdit === 'speed' || draft.timingEdit === 'source') duration = (sourceEnd - sourceStart) / speed
      const actualSpeed = (sourceEnd - sourceStart) / duration
      if (duration < 1 / FPS || actualSpeed < 0.1 - 1e-8 || actualSpeed > 8 + 1e-8) {
        throw new Error('Audio duration must be at least one frame and speed must be between 0.1× and 8×.')
      }
      edited = { ...edited, duration, sourceStart, sourceEnd, pitch }
    }
  }
  if (edited.kind !== 'audio') {
    cropPixels(draft.crop, edited.width, edited.height)
    if (![draft.scale, draft.x, draft.y].every(Number.isFinite) || draft.scale < 0.1 || draft.scale > 8) {
      throw new Error('Segment scale must be between 10% and 800%.')
    }
    edited = { ...edited, crop: draft.crop, scale: draft.scale, x: draft.x, y: draft.y }
  }
  const resized = resizeClip(track, clip.id, duration, false)
  const clips = resized.clips.map((item) => item.id === clip.id ? edited : item).sort((a, b) => a.start - b.start)
  if (clips.some((item, index) => index > 0 && clips[index - 1].start + clips[index - 1].duration > item.start + 1e-8)) {
    throw new Error('Clips cannot overlap on the same track.')
  }
  if (resized.kind === 'video' && edited.kind !== 'audio') {
    return { ...resized, clips: resized.clips.map((item) => item.id === clip.id ? edited : item) }
  }
  if (resized.kind === 'audio' && edited.kind === 'audio') {
    return { ...resized, clips: resized.clips.map((item) => item.id === clip.id ? edited : item) }
  }
  throw new Error('The selected clip no longer matches its track.')
}
