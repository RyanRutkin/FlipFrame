import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cropPixels } from '../src/timeline.ts'
import { deleteRange, exportDimensions, frameBoundary, projectDuration, resizeClip, sliceClip } from '../src/project.ts'
import { applySegmentDraft, draftFromClip, updateDraft } from '../src/segmentDraft.ts'

test('export dimensions follow the largest source and the selected orientation', () => {
  const clip = (width, height) => ({ width, height })
  const tracks = [{ kind: 'video', clips: [clip(320, 180), clip(481, 721)] }]
  assert.deepEqual(exportDimensions(tracks, 'portrait'), { width: 482, height: 722 })
  assert.deepEqual(exportDimensions(tracks, 'landscape'), { width: 722, height: 482 })
})

test('segment drafts validate partial values and preserve exact audio speed at the limits', () => {
  const clip = { id: 'a', kind: 'audio', file: {}, start: 0, duration: 1, sourceStart: 0, sourceEnd: 1, sourceDuration: 1, pitch: 0 }
  const track = { id: 't', kind: 'audio', name: 'Audio', volume: 1, clips: [clip] }
  let draft = draftFromClip(clip)
  draft = updateDraft(draft, clip, 'speed', '')
  assert.throws(() => applySegmentDraft(track, clip, draft), /speed/i)
  draft = updateDraft(draft, clip, 'speed', '8')
  const saved = applySegmentDraft(track, clip, draft).clips[0]
  assert.equal((saved.sourceEnd - saved.sourceStart) / saved.duration, 8)
  draft = updateDraft(draftFromClip(clip), clip, 'sourceEnd', '2')
  assert.throws(() => applySegmentDraft(track, clip, draft), /source range/i)
  const image = { id: 'i', kind: 'image', file: {}, start: 0, duration: 1 / 30, width: 32, height: 32, crop: { x: 0, y: 0, width: 100, height: 100 } }
  const videoTrack = { id: 'v', kind: 'video', clips: [image], opacity: 1, scale: 1, x: 0, y: 0 }
  assert.equal(applySegmentDraft(videoTrack, image, draftFromClip(image)).clips[0].duration, 1 / 30)
})

test('crop uses source dimensions and rejects invalid rectangles', () => {
  assert.deepEqual(cropPixels({ x: 10, y: 20, width: 80, height: 60 }, 320, 180),
    { left: 32, top: 36, width: 256, height: 108 })
  assert.throws(() => cropPixels({ x: 80, y: 0, width: 30, height: 100 }, 320, 180), /crop/i)
})

test('stop-motion timing retains the requested average frame rate', () => {
  const boundaries = Array.from({ length: 13 }, (_, index) => frameBoundary(index / 12))
  assert.equal(boundaries.at(-1), 30)
  assert.deepEqual(boundaries.slice(0, 5), [0, 3, 5, 8, 10])
})

test('resizing ripples later clips without moving other tracks', () => {
  const clip = (id, start, duration) => ({ id, kind: 'image', file: {}, start, duration, crop: { x: 0, y: 0, width: 100, height: 100 }, width: 100, height: 100 })
  const track = { id: 'v', kind: 'video', clips: [clip('a', 0, 2), clip('b', 2, 1)], opacity: 1, scale: 1, x: 0, y: 0 }
  const changed = resizeClip(track, 'a', 3)
  assert.deepEqual(changed.clips.map(({ start, duration }) => [start, duration]), [[0, 3], [3, 1]])
  assert.deepEqual(track.clips.map(({ start }) => start), [0, 2])
  assert.throws(() => resizeClip(track, 'a', 0), /duration/i)
  const audio = { id: 'a', kind: 'audio', volume: 1, clips: [{ id: 'sound', kind: 'audio', file: {}, start: 0, duration: 7, sourceStart: 0, sourceEnd: 7, pitch: 0 }] }
  assert.equal(projectDuration([changed, audio]), 7)
  const video = { ...clip('v', 0, 1), kind: 'video', sourceStart: 0, sourceEnd: 1, sourceDuration: 2, speed: 1 }
  const videoTrack = { ...track, clips: [video] }
  assert.equal(resizeClip(videoTrack, 'v', 0.5).clips[0].sourceEnd, 0.5)
  assert.equal(resizeClip(videoTrack, 'v', 1.5).clips[0].sourceEnd, 1.5)
  assert.equal(resizeClip(videoTrack, 'v', 3).clips[0].sourceEnd, 2)
})

test('range edits preserve video source timing and audio stretch ratio', () => {
  const video = { id: 'v', kind: 'video', file: {}, start: 2, duration: 4, sourceStart: 1, sourceEnd: 3, sourceDuration: 3, speed: 1, crop: { x: 0, y: 0, width: 100, height: 100 }, width: 100, height: 100 }
  const frozen = sliceClip(video, 3, 4)
  assert.ok(frozen.sourceStart < frozen.sourceEnd)
  assert.ok(frozen.sourceStart >= frozen.sourceEnd - 1 / 30)
  const audio = { id: 'a', kind: 'audio', file: {}, start: 0, duration: 4, sourceStart: 0, sourceEnd: 2, pitch: 0 }
  const sliced = sliceClip(audio, 1, 3)
  assert.deepEqual([sliced.sourceStart, sliced.sourceEnd, sliced.duration], [0.5, 1.5, 2])
  const track = { id: 'a-track', kind: 'audio', volume: 1, clips: [audio, { ...audio, id: 'next', start: 4 }] }
  const changed = deleteRange(track, 'a', 1, 3)
  assert.deepEqual(changed.clips.map(({ start, duration }) => [start, duration]), [[0, 1], [1, 1], [2, 4]])
  assert.deepEqual(changed.clips.slice(0, 2).map(({ sourceStart, sourceEnd }) => [sourceStart, sourceEnd]), [[0, 0.5], [1.5, 2]])
})
