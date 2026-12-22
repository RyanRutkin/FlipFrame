import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTimeline, cropPixels } from '../src/timeline.ts'

test('timeline uses trims, image duration, and frame-aligned offsets', () => {
  const items = [
    { kind: 'video', trimStart: 0.25, trimEnd: 1.25 },
    { kind: 'image', duration: 0.5 },
    { kind: 'video', trimStart: 0, trimEnd: 2 },
  ]
  const timeline = buildTimeline(items)
  assert.deepEqual(timeline.map(({ frames, offset }) => [frames, offset]), [[30, 0], [15, 1], [60, 1.5]])
  assert.throws(() => buildTimeline([{ kind: 'video', trimStart: 1, trimEnd: 1 }]), /trim/i)
  assert.throws(() => buildTimeline([{ kind: 'video', trimStart: 0, trimEnd: 2, sourceDuration: 1 }]), /trim/i)
})

test('crop uses source dimensions and rejects invalid rectangles', () => {
  assert.deepEqual(cropPixels({ x: 10, y: 20, width: 80, height: 60 }, 320, 180),
    { left: 32, top: 36, width: 256, height: 108 })
  assert.throws(() => cropPixels({ x: 80, y: 0, width: 30, height: 100 }, 320, 180), /crop/i)
})

test('stop-motion timing retains the requested average frame rate', () => {
  const items = Array.from({ length: 12 }, () => ({ kind: 'image', duration: 1 / 12 }))
  const timeline = buildTimeline(items)
  assert.equal(timeline.reduce((sum, item) => sum + item.frames, 0), 30)
  assert.equal(timeline.at(-1).offset + timeline.at(-1).frames / 30, 1)
})
