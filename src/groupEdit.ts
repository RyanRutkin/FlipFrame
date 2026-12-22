import { deleteRange, sliceClip } from './project.ts'
import type { Clip, Track } from './project.ts'
import { applySegmentDraft } from './segmentDraft.ts'
import type { SegmentDraft } from './segmentDraft.ts'
import { FPS } from './timeline.ts'

const epsilon = 1e-8
type Range = { start: number; end: number }
type Entry = { trackId: string; clip: Clip }
export type GroupClipboard = { items: Entry[]; origin: number; duration: number }

function entriesFor(tracks: Track[], ids: string[]): Entry[] {
  const wanted = new Set(ids)
  const entries = tracks.flatMap((track) => track.clips
    .filter((clip) => wanted.has(clip.id)).map((clip) => ({ trackId: track.id, clip })))
  if (!wanted.size || wanted.size !== ids.length || entries.length !== wanted.size) {
    throw new Error('Some selected clips are no longer available.')
  }
  return entries
}

export function groupOverlap(clips: Clip[]): Range | null {
  if (!clips.length) return null
  const start = Math.max(...clips.map((clip) => clip.start))
  const end = Math.min(...clips.map((clip) => clip.start + clip.duration))
  return end - start >= 1 / FPS - epsilon ? { start, end } : null
}

function validateRange(entries: Entry[], range: Range) {
  const overlap = groupOverlap(entries.map((entry) => entry.clip))
  if (!overlap || !Number.isFinite(range.start) || !Number.isFinite(range.end) ||
      range.start < overlap.start - epsilon || range.end > overlap.end + epsilon ||
      range.end - range.start < 1 / FPS - epsilon) {
    throw new Error('Select at least one frame within the clips’ common overlap.')
  }
}

function validateTrack(track: Track) {
  const clips = [...track.clips].sort((a, b) => a.start - b.start)
  if (clips.some((clip, index) => index > 0 && clips[index - 1].start + clips[index - 1].duration > clip.start + epsilon)) {
    throw new Error(`Clips cannot overlap on ${track.name}.`)
  }
}

export function applyGroupDrafts(tracks: Track[], drafts: { id: string; draft: SegmentDraft }[]): Track[] {
  const entries = entriesFor(tracks, drafts.map(({ id }) => id))
  const changed = new Map<string, Clip>()
  for (const { trackId, clip } of entries) {
    const track = tracks.find((item) => item.id === trackId)
    const draft = drafts.find((item) => item.id === clip.id)?.draft
    if (!track || !draft) throw new Error('Some selected clips are no longer available.')
    const single: Track = track.kind === 'video'
      ? { ...track, clips: track.clips.filter((item) => item.id === clip.id) }
      : { ...track, clips: track.clips.filter((item) => item.id === clip.id) }
    const edited = applySegmentDraft(single, clip, draft).clips[0]
    changed.set(clip.id, edited)
  }
  return tracks.map((track): Track => {
    const selected = track.clips.filter((clip) => changed.has(clip.id))
    if (!selected.length) return track
    const shift = (clip: Clip) => {
      const previous = selected.filter((item) => item.start + item.duration <= clip.start + epsilon)
        .sort((a, b) => b.start - a.start)[0]
      if (!previous) return 0
      const replacement = changed.get(previous.id)
      if (!replacement) throw new Error('Some selected clips are no longer available.')
      return replacement.duration - previous.duration
    }
    if (track.kind === 'video') {
      const clips = track.clips.map((clip) => {
        const replacement = changed.get(clip.id)
        if (replacement && replacement.kind === 'audio') throw new Error('Cannot put audio on a video track.')
        return replacement ?? { ...clip, start: clip.start + shift(clip) }
      })
      const next = { ...track, clips }
      validateTrack(next)
      return next
    }
    const clips = track.clips.map((clip) => {
      const replacement = changed.get(clip.id)
      if (replacement && replacement.kind !== 'audio') throw new Error('Cannot put video on an audio track.')
      return replacement ?? { ...clip, start: clip.start + shift(clip) }
    })
    const next = { ...track, clips }
    validateTrack(next)
    return next
  })
}

export function copyGroup(tracks: Track[], ids: string[], range?: Range): GroupClipboard {
  const entries = entriesFor(tracks, ids)
  if (range) validateRange(entries, range)
  const items = entries.map(({ trackId, clip }) => ({
    trackId, clip: range ? sliceClip(clip, range.start - clip.start, range.end - clip.start) : { ...clip },
  }))
  const origin = Math.min(...items.map(({ clip }) => clip.start))
  const end = Math.max(...items.map(({ clip }) => clip.start + clip.duration))
  return { items, origin, duration: end - origin }
}

export function deleteGroup(tracks: Track[], ids: string[], range?: Range): Track[] {
  const entries = entriesFor(tracks, ids)
  if (range) validateRange(entries, range)
  return tracks.map((track) => {
    let updated = track
    const selected = entries.filter((entry) => entry.trackId === track.id)
      .sort((a, b) => b.clip.start - a.clip.start)
    for (const { clip } of selected) {
      const current = updated.clips.find((item) => item.id === clip.id)
      if (!current) throw new Error('Some selected clips are no longer available.')
      updated = deleteRange(updated, clip.id,
        range ? range.start - current.start : 0, range ? range.end - current.start : current.duration)
    }
    return updated
  })
}

export function pasteGroup(tracks: Track[], clipboard: GroupClipboard, at: number): Track[] {
  if (!Number.isFinite(at) || at < 0) throw new Error('Paste position must be zero or greater.')
  if (clipboard.items.some(({ trackId }) => !tracks.some((track) => track.id === trackId))) {
    throw new Error('A copied clip’s original track no longer exists.')
  }
  return tracks.map((track): Track => {
    const entries = clipboard.items.filter((item) => item.trackId === track.id)
    if (!entries.length) return track
    if (track.clips.some((clip) => clip.start < at - epsilon && clip.start + clip.duration > at + epsilon)) {
      throw new Error(`Paste at a clip boundary or empty position on ${track.name}.`)
    }
    if (track.kind === 'video') {
      const clips = track.clips.map((clip) => clip.start >= at - epsilon ? { ...clip, start: clip.start + clipboard.duration } : clip)
      for (const { clip } of entries) {
        if (clip.kind === 'audio') throw new Error('Cannot put audio on a video track.')
        clips.push({ ...clip, id: crypto.randomUUID(), start: at + clip.start - clipboard.origin })
      }
      const next = { ...track, clips: clips.sort((a, b) => a.start - b.start) }
      validateTrack(next)
      return next
    }
    const clips = track.clips.map((clip) => clip.start >= at - epsilon ? { ...clip, start: clip.start + clipboard.duration } : clip)
    for (const { clip } of entries) {
      if (clip.kind !== 'audio') throw new Error('Cannot put video on an audio track.')
      clips.push({ ...clip, id: crypto.randomUUID(), start: at + clip.start - clipboard.origin })
    }
    const next = { ...track, clips: clips.sort((a, b) => a.start - b.start) }
    validateTrack(next)
    return next
  })
}
