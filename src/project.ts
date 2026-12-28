import { FPS } from './timeline.ts'
import type { Crop } from './timeline.ts'

type ClipBase = { id: string; file: File; start: number; duration: number }
type VisualBase = ClipBase & { width: number; height: number; crop: Crop; scale?: number; x?: number; y?: number }
export type ImageClip = VisualBase & { kind: 'image' }
export type VideoClip = VisualBase & {
  kind: 'video'
  sourceStart: number
  sourceEnd: number
  sourceDuration: number
  speed: number
}
export type VisualClip = ImageClip | VideoClip
export type AudioClip = ClipBase & {
  kind: 'audio'
  sourceStart: number
  sourceEnd: number
  sourceDuration?: number
  pitch: number
}
export type Clip = VisualClip | AudioClip
export type VideoTrack = {
  id: string
  kind: 'video'
  audioTrackId?: string
  name: string
  clips: VisualClip[]
  opacity: number
  scale: number
  x: number
  y: number
}
export type AudioTrack = {
  id: string
  kind: 'audio'
  name: string
  clips: AudioClip[]
  volume: number
}
export type Track = VideoTrack | AudioTrack

const minimumDuration = 1 / FPS
const epsilon = 1e-8

function overlaps(a: Clip, b: Clip) {
  return a.start < b.start + b.duration - epsilon && a.start + a.duration > b.start + epsilon
}

export function addVideoClip(
  tracks: Track[], trackId: string, clip: VisualClip, sound: AudioClip | null, createAudioTrack: () => AudioTrack,
) {
  const target = tracks.find((track): track is VideoTrack => track.id === trackId && track.kind === 'video')
  if (!target) throw new Error('Add a video track first.')
  if (target.clips.some((other) => overlaps(other, clip))) throw new Error('Video clips cannot overlap on a track.')
  let next = tracks
  let audioTrackId = target.audioTrackId
  if (sound) {
    let audioTrack = tracks.find((track): track is AudioTrack => track.id === audioTrackId && track.kind === 'audio')
    if (!audioTrack) {
      audioTrack = tracks.find((track): track is AudioTrack => track.kind === 'audio' && !track.clips.length &&
        !tracks.some((video) => video.kind === 'video' && video.audioTrackId === track.id))
    }
    if (!audioTrack || audioTrack.clips.some((other) => overlaps(other, sound))) {
      audioTrack = createAudioTrack()
      next = [...tracks, audioTrack]
    }
    audioTrackId = audioTrack.id
  }
  return next.map((track): Track => {
    if (track.id === trackId && track.kind === 'video') return { ...track, audioTrackId, clips: [...track.clips, clip] }
    if (sound && track.id === audioTrackId && track.kind === 'audio') {
      return { ...track, clips: [...track.clips, sound].sort((a, b) => a.start - b.start) }
    }
    return track
  })
}

export function moveTimelineClip(tracks: Track[], sourceId: string, clipId: string, targetId: string, start: number) {
  const source = tracks.find((track) => track.id === sourceId)
  const clip = source?.clips.find((item) => item.id === clipId)
  if (!clip) throw new Error('The selected clip no longer exists.')
  const target = tracks.find((track) => track.id === targetId)
  if (!target) throw new Error('The destination track no longer exists.')
  if ((target.kind === 'audio') !== (clip.kind === 'audio')) throw new Error('Choose a matching video or audio track.')
  if (!Number.isFinite(start) || start < 0) throw new Error('Clip position must be zero or greater.')
  const moved = { ...clip, start }
  if (target.clips.some((other) => other.id !== clipId && overlaps(other, moved))) {
    throw new Error('Clips cannot overlap on the destination track.')
  }
  return tracks.map((track): Track => {
    if (track.id !== sourceId && track.id !== targetId) return track
    if (track.kind === 'video') {
      const clips = track.clips.filter((item) => item.id !== clipId)
      if (track.id === targetId && moved.kind !== 'audio') clips.push(moved)
      return { ...track, clips: clips.sort((a, b) => a.start - b.start) }
    }
    const clips = track.clips.filter((item) => item.id !== clipId)
    if (track.id === targetId && moved.kind === 'audio') clips.push(moved)
    return { ...track, clips: clips.sort((a, b) => a.start - b.start) }
  })
}

export function frameBoundary(seconds: number) {
  const boundary = Math.ceil(seconds * FPS - epsilon)
  return boundary === 0 ? 0 : boundary
}

export function projectDuration(tracks: Track[]) {
  return Math.max(0, ...tracks.flatMap((track) => track.clips.map((clip) => clip.start + clip.duration)))
}

export function exportDimensions(tracks: Track[], orientation: 'landscape' | 'portrait') {
  const visuals = tracks.flatMap((track) => track.kind === 'video' ? track.clips : [])
  if (!visuals.length) throw new Error('Add at least one video or image.')
  const largest = visuals.reduce((a, b) => b.width * b.height > a.width * a.height ? b : a)
  const long = Math.max(largest.width, largest.height)
  const short = Math.min(largest.width, largest.height)
  const even = (value: number) => Math.ceil(value / 2) * 2
  return orientation === 'landscape'
    ? { width: even(long), height: even(short) }
    : { width: even(short), height: even(long) }
}

function validateRange(clip: Clip, from: number, to: number) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 ||
      to > clip.duration + epsilon || to - from < minimumDuration - epsilon) {
    throw new Error('Select a range of at least one frame inside the clip.')
  }
}

export function sliceClip<T extends Clip>(clip: T, from: number, to: number): T {
  validateRange(clip, from, to)
  const common = { ...clip, start: clip.start + from, duration: to - from }
  if (clip.kind === 'audio') {
    const ratio = (clip.sourceEnd - clip.sourceStart) / clip.duration
    return { ...common, sourceStart: clip.sourceStart + from * ratio, sourceEnd: clip.sourceStart + to * ratio }
  }
  if (clip.kind === 'video') {
    return {
      ...common,
      sourceStart: Math.min(clip.sourceStart + from * clip.speed, Math.max(clip.sourceStart, clip.sourceEnd - 1e-6)),
    }
  }
  return common
}

export function resizeClip<T extends Track>(track: T, id: string, duration: number, revealVideo = true): T {
  const clip = track.clips.find((item) => item.id === id)
  if (!clip) throw new Error('The selected clip no longer exists.')
  if (!Number.isFinite(duration) || duration < minimumDuration) throw new Error('Clip duration must be at least one frame.')
  const oldEnd = clip.start + clip.duration
  const delta = duration - clip.duration
  return {
    ...track,
    clips: track.clips.map((item) => item.id === id
      ? item.kind === 'video' && revealVideo
        ? { ...item, duration, sourceEnd: Math.min(item.sourceDuration, item.sourceStart + duration * item.speed) }
        : { ...item, duration }
      : item.start >= oldEnd - epsilon ? { ...item, start: item.start + delta } : item),
  }
}

export function deleteRange<T extends Track>(track: T, id: string, from: number, to: number): T {
  const clip = track.clips.find((item) => item.id === id)
  if (!clip) throw new Error('The selected clip no longer exists.')
  validateRange(clip, from, to)
  if ((from > epsilon && from < minimumDuration - epsilon) ||
      (clip.duration - to > epsilon && clip.duration - to < minimumDuration - epsilon)) {
    throw new Error('Each remaining clip must be at least one frame long.')
  }
  const oldEnd = clip.start + clip.duration
  const removed = to - from
  const clips = track.clips.flatMap((item) => {
    if (item.id !== id) return [{ ...item, start: item.start >= oldEnd - epsilon ? item.start - removed : item.start }]
    const parts: Clip[] = []
    if (from > epsilon) parts.push(sliceClip(item, 0, from))
    if (to < item.duration - epsilon) {
      const right = sliceClip(item, to, item.duration)
      parts.push({ ...right, id: parts.length ? crypto.randomUUID() : right.id, start: item.start + from })
    }
    return parts
  })
  return { ...track, clips } as T
}

export function insertClip<T extends Track>(track: T, clip: Clip, at: number): T {
  if ((track.kind === 'audio') !== (clip.kind === 'audio')) throw new Error('Paste into a matching video or audio track.')
  if (!Number.isFinite(at) || at < 0) throw new Error('Paste position must be zero or greater.')
  if (track.clips.some((item) => item.start < at - epsilon && item.start + item.duration > at + epsilon)) {
    throw new Error('Paste at a clip boundary or into an empty part of the track.')
  }
  const clips = track.clips.map((item) => item.start >= at - epsilon ? { ...item, start: item.start + clip.duration } : item)
  clips.push({ ...clip, id: crypto.randomUUID(), start: at } as typeof clips[number])
  clips.sort((a, b) => a.start - b.start)
  return { ...track, clips } as T
}
