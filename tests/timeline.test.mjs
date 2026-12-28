import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cropPixels } from '../src/timeline.ts'
import { addVideoClip, deleteRange, exportDimensions, frameBoundary, moveTimelineClip, projectDuration, resizeClip, sliceClip } from '../src/project.ts'
import { applySegmentDraft, draftFromClip, updateDraft } from '../src/segmentDraft.ts'
import { applyGroupDrafts, copyGroup, deleteGroup, groupOverlap, pasteGroup } from '../src/groupEdit.ts'

test('video imports use one associated audio track and replace it only on conflict or deletion', () => {
  const video = { id: 'video', kind: 'video', audioTrackId: 'audio', clips: [] }
  const audio = { id: 'audio', kind: 'audio', clips: [], volume: 1 }
  const unrelated = { ...audio, id: 'unrelated' }
  const clip = { id: 'v1', kind: 'video', start: 0, duration: 2 }
  const sound = { id: 'a1', kind: 'audio', start: 0, duration: 2 }
  let creations = 0
  const create = () => ({ ...audio, id: `new-${++creations}`, clips: [] })
  let tracks = addVideoClip([video, audio, unrelated], 'video', clip, sound, create)
  assert.equal(creations, 0)
  assert.equal(tracks[1].clips[0].id, 'a1')
  tracks = addVideoClip(tracks, 'video', { ...clip, id: 'v2', start: 2 }, { ...sound, id: 'a2', start: 2 }, create)
  assert.equal(creations, 0)
  assert.deepEqual(tracks[1].clips.map((item) => item.id), ['a1', 'a2'])
  tracks[1] = { ...tracks[1], clips: [{ ...sound, duration: 8 }] }
  const replaced = addVideoClip(tracks, 'video', { ...clip, start: 4 }, { ...sound, start: 4 }, create)
  assert.equal(replaced[0].audioTrackId, 'new-1')
  assert.equal(replaced.find((track) => track.id === 'audio').clips[0].duration, 8)
  assert.equal(replaced.find((track) => track.id === 'unrelated').clips.length, 0)
  const deleted = replaced.filter((track) => track.id !== 'new-1')
  const restored = addVideoClip(deleted, 'video', { ...clip, start: 6 }, { ...sound, start: 6 }, create)
  assert.equal(restored[0].audioTrackId, 'unrelated')
  assert.equal(restored.find((track) => track.id === 'unrelated').clips[0].start, 6)
})

test('timeline moves preserve identity and source timing, reject overlaps and mismatched tracks atomically', () => {
  const clip = { id: 'clip', kind: 'video', start: 0, duration: 2, sourceStart: 1, sourceEnd: 3, speed: 1 }
  const tail = { ...clip, id: 'tail', start: 4 }
  const tracks = [
    { id: 'source', kind: 'video', audioTrackId: 'audio', clips: [clip, tail] },
    { id: 'destination', kind: 'video', clips: [] },
    { id: 'audio', kind: 'audio', clips: [] },
  ]
  const slid = moveTimelineClip(tracks, 'source', 'clip', 'source', 2)
  assert.deepEqual(slid[0].clips.map((item) => item.start), [2, 4])
  const moved = moveTimelineClip(slid, 'source', 'clip', 'destination', 1)
  assert.deepEqual(moved[1].clips[0], { ...clip, start: 1 })
  assert.equal(moved[0].audioTrackId, 'audio')
  assert.deepEqual(moved[0].clips, [tail])
  assert.throws(() => moveTimelineClip(tracks, 'source', 'clip', 'source', 3), /overlap/i)
  assert.throws(() => moveTimelineClip(tracks, 'source', 'clip', 'audio', 0), /matching/i)
  assert.throws(() => moveTimelineClip(tracks, 'source', 'clip', 'destination', -1), /position/i)
  assert.throws(() => moveTimelineClip(tracks, 'source', 'clip', 'missing', 0), /track/i)
  assert.deepEqual(tracks[0].clips, [clip, tail])
})

test('group edits preserve start offsets and validate all tracks atomically', () => {
  const image = (id, start) => ({ id, kind: 'image', file: {}, start, duration: 2, width: 100, height: 100, crop: { x: 0, y: 0, width: 100, height: 100 } })
  const video = { ...image('v', 1), kind: 'video', sourceStart: 0, sourceEnd: 2, sourceDuration: 2, speed: 1 }
  const audio = { id: 'a', kind: 'audio', file: {}, start: 1.25, duration: 2, sourceStart: 0, sourceEnd: 2, sourceDuration: 2, pitch: 0 }
  const tracks = [
    { id: 'v-track', kind: 'video', name: 'Video', clips: [video], opacity: 1, scale: 1, x: 0, y: 0 },
    { id: 'a-track', kind: 'audio', name: 'Audio', clips: [audio], volume: 1 },
  ]
  const drafts = [video, audio].map((clip) => {
    let draft = updateDraft(draftFromClip(clip), clip, 'speed', '0.5')
    draft = { ...draft, start: String(clip.start + 1) }
    return { id: clip.id, draft }
  })
  const changed = applyGroupDrafts(tracks, drafts)
  assert.deepEqual(changed.map((track) => [track.clips[0].start, track.clips[0].duration]), [[2, 4], [2.25, 4]])
  assert.deepEqual(tracks.map((track) => track.clips[0].start), [1, 1.25])
  drafts[1].draft.pitch = '99'
  assert.throws(() => applyGroupDrafts(tracks, drafts), /pitch/i)
  assert.deepEqual(tracks.map((track) => track.clips[0].duration), [2, 2])
})

test('group ranges use common project time and preserve tracks when copied and pasted', () => {
  const video = { id: 'v', kind: 'video', file: {}, start: 1, duration: 3, sourceStart: 0, sourceEnd: 3, sourceDuration: 3, speed: 1, width: 100, height: 100, crop: { x: 0, y: 0, width: 100, height: 100 } }
  const audio = { id: 'a', kind: 'audio', file: {}, start: 2, duration: 3, sourceStart: 0, sourceEnd: 3, sourceDuration: 3, pitch: 0 }
  const tracks = [
    { id: 'v-track', kind: 'video', name: 'Video', clips: [video], opacity: 1, scale: 1, x: 0, y: 0 },
    { id: 'a-track', kind: 'audio', name: 'Audio', clips: [audio], volume: 1 },
  ]
  const ids = ['v', 'a']
  assert.deepEqual(groupOverlap([video, audio]), { start: 2, end: 4 })
  assert.equal(groupOverlap([video, { ...audio, start: 5 }]), null)
  const copied = copyGroup(tracks, ids, { start: 2.5, end: 3.5 })
  assert.deepEqual(copied.items.map(({ clip }) => clip.sourceStart), [1.5, 0.5])
  assert.throws(() => copyGroup(tracks, ids, { start: 1.5, end: 3 }), /overlap/i)
  const deleted = deleteGroup(tracks, ids, { start: 2.5, end: 3.5 })
  assert.deepEqual(deleted.map((track) => track.clips.map((clip) => clip.duration)), [[1.5, 0.5], [0.5, 1.5]])
  const pasted = pasteGroup(tracks, copied, 5)
  assert.deepEqual(pasted.map((track) => track.clips.at(-1).start), [5, 5])
  assert.throws(() => pasteGroup(tracks.slice(0, 1), copied, 5), /track no longer exists/i)
  assert.throws(() => pasteGroup(tracks, copied, 2.5), /boundary/i)
})

test('group duration changes ripple later unselected clips but reject overlaps', () => {
  const clip = (id, start) => ({ id, kind: 'image', file: {}, start, duration: 1, width: 100, height: 100, crop: { x: 0, y: 0, width: 100, height: 100 } })
  const a = clip('a', 0); const b = clip('b', 3); const tail = clip('tail', 4)
  const track = { id: 'v', kind: 'video', name: 'Video', clips: [a, b, tail], opacity: 1, scale: 1, x: 0, y: 0 }
  const drafts = [a, b].map((item) => ({ id: item.id, draft: updateDraft(draftFromClip(item), item, 'duration', '2') }))
  const changed = applyGroupDrafts([track], drafts)
  assert.deepEqual(changed[0].clips.map(({ start, duration }) => [start, duration]), [[0, 2], [3, 2], [5, 1]])
  drafts[0].draft.duration = '4'
  assert.throws(() => applyGroupDrafts([track], drafts), /overlap/i)
})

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
