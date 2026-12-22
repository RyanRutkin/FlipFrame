import { expect, test } from '@playwright/test'

test('requires media before rendering', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Render preview' })).toBeDisabled()
})

test('composites layered tracks and stretches audio without changing pitch', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { renderLayeredProject } = await import('/src/layeredRender.ts')
    const m = await import('/node_modules/.vite/deps/mediabunny.js')
    async function image(name, color) {
      const canvas = document.createElement('canvas')
      canvas.width = 100; canvas.height = 100
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color; ctx.fillRect(0, 0, 100, 100)
      return new File([await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))], name, { type: 'image/png' })
    }
    const red = await image('red.png', '#ff0000')
    const blue = await image('blue.png', '#0000ff')
    const rate = 48000
    const wav = new ArrayBuffer(44 + rate * 2)
    const v = new DataView(wav)
    const text = (offset, value) => [...value].forEach((character, i) => v.setUint8(offset + i, character.charCodeAt(0)))
    text(0, 'RIFF'); v.setUint32(4, 36 + rate * 2, true); text(8, 'WAVE')
    text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true)
    v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true)
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data')
    v.setUint32(40, rate * 2, true)
    for (let i = 0; i < rate; i++) {
      const frequency = i < rate * 0.85 ? 440 : 880
      v.setInt16(44 + i * 2, Math.round(9000 * Math.sin(2 * Math.PI * frequency * i / rate)), true)
    }
    const sound = new File([wav], 'tone.wav', { type: 'audio/wav' })
    const crop = { x: 0, y: 0, width: 100, height: 100 }
    const visual = (id, file) => ({ id, kind: 'image', file, start: 0, duration: 1, width: 100, height: 100, crop })
    const videoTrack = (id, clip, opacity, scale) => ({ id, name: id, kind: 'video', clips: [clip], opacity, scale, x: 0, y: 0 })
    const audio = (id, start, duration, pitch) => ({ id, kind: 'audio', file: sound, start, duration, sourceStart: 0, sourceEnd: 1, pitch })
    const tracks = [
      videoTrack('overlay', visual('blue', blue), 0.5, 0.5),
      videoTrack('base', visual('red', red), 1, 1),
      { id: 'audio', name: 'Audio', kind: 'audio', volume: 1, clips: [
        audio('slow', 0, 2, 0), audio('pitched', 2, 1, 12),
        { ...audio('short', 3, 0.16, 0), sourceEnd: 0.08 },
      ] },
    ]
    const blob = await renderLayeredProject(tracks, 'landscape', new AbortController().signal, () => {})
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(blob) })
    try {
      const video = await input.getPrimaryVideoTrack()
      const audioTrack = await input.getPrimaryAudioTrack()
      const sink = new m.VideoSampleSink(video)
      const sample = await sink.getSample(2.5)
      const canvas = document.createElement('canvas')
      canvas.width = 1280; canvas.height = 720
      const ctx = canvas.getContext('2d')
      sample.draw(ctx, 0, 0, 1280, 720); sample.close()
      const center = [...ctx.getImageData(640, 360, 1, 1).data]
      const edge = [...ctx.getImageData(350, 360, 1, 1).data]
      const pieces = []
      for await (const part of new m.AudioBufferSink(audioTrack).buffers()) pieces.push(part)
      function strength(start, end, frequency) {
        let sin = 0; let cos = 0; let count = 0
        for (const { buffer, timestamp } of pieces) {
          const data = buffer.getChannelData(0)
          for (let i = 0; i < data.length; i++) {
            const t = timestamp + i / buffer.sampleRate
            if (t >= start && t < end) { sin += data[i] * Math.sin(2 * Math.PI * frequency * t); cos += data[i] * Math.cos(2 * Math.PI * frequency * t); count++ }
          }
        }
        return count ? 2 * Math.hypot(sin, cos) / count : 0
      }
      return { duration: await input.computeDuration(), center, edge, slow440: strength(0.7, 1.4, 440), slow220: strength(0.7, 1.4, 220), pitch880: strength(2.3, 2.8, 880), pitch440: strength(2.3, 2.8, 440), beginning: strength(0.02, 0.1, 440), ending: strength(1.85, 1.95, 880), short: strength(3.02, 3.1, 440) }
    } finally { input.dispose() }
  })

  expect(result.duration).toBeGreaterThan(3.15)
  expect(result.duration).toBeLessThan(3.2)
  expect(result.center[0]).toBeGreaterThan(70)
  expect(result.center[2]).toBeGreaterThan(70)
  expect(result.edge[0]).toBeGreaterThan(200)
  expect(result.edge[2]).toBeLessThan(30)
  expect(result.slow440).toBeGreaterThan(0.03)
  expect(result.slow440).toBeGreaterThan(result.slow220 * 3)
  expect(result.beginning).toBeGreaterThan(0.03)
  expect(result.ending).toBeGreaterThan(0.03)
  expect(result.short).toBeGreaterThan(0.03)
  expect(result.pitch880).toBeGreaterThan(0.03)
  expect(result.pitch880).toBeGreaterThan(result.pitch440 * 3)
})

test('timeline resizes, ripples, and pastes a selected range', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 32; canvas.height = 32
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'one.png', { type: 'image/png' }))
    data.items.add(new File([blob], 'two.png', { type: 'image/png' }))
    const input = document.querySelector('input[aria-label="Add videos or photos"]')
    input.files = data.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(page.getByRole('button', { name: 'Select clip two.png' })).toBeVisible()
  const edge = page.getByRole('button', { name: 'Resize clip one.png' })
  const box = await edge.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2)
  await page.mouse.up()
  await page.getByRole('button', { name: 'Select clip two.png' }).click()
  await expect(page.getByLabel('Clip start (seconds)')).toHaveValue('4')
  await page.getByRole('button', { name: 'Select clip one.png' }).click()
  await page.getByLabel('Selection start (seconds)').fill('1')
  await page.getByLabel('Selection end (seconds)').fill('2')
  await page.getByRole('button', { name: 'Copy selection' }).click()
  await page.getByRole('button', { name: 'Select clip two.png' }).click()
  await page.getByRole('button', { name: 'Paste clip' }).click()
  await expect(page.getByRole('button', { name: 'Select clip one.png' })).toHaveCount(2)
})

test('extended video holds its last frame', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const m = await import('/node_modules/.vite/deps/mediabunny.js')
    const { renderLayeredProject } = await import('/src/layeredRender.ts')
    const canvas = document.createElement('canvas')
    canvas.width = 64; canvas.height = 64
    const ctx = canvas.getContext('2d')
    const target = new m.BufferTarget()
    const output = new m.Output({ format: new m.Mp4OutputFormat(), target })
    const source = new m.CanvasSource(canvas, { codec: 'avc', quality: new m.Quality('medium') })
    output.addVideoTrack(source, { frameRate: 30 })
    await output.start()
    for (let frame = 0; frame < 30; frame++) {
      ctx.fillStyle = frame < 15 ? '#ff0000' : '#00ff00'
      ctx.fillRect(0, 0, 64, 64)
      await source.add(frame / 30, 1 / 30)
    }
    source.close(); await output.finalize()
    const file = new File([target.buffer], 'source.mp4', { type: 'video/mp4' })
    const clip = { id: 'clip', kind: 'video', file, start: 0, duration: 2, sourceStart: 0, sourceEnd: 1, sourceDuration: 1, speed: 1,
      width: 64, height: 64, crop: { x: 0, y: 0, width: 100, height: 100 } }
    const track = { id: 'track', name: 'Video', kind: 'video', clips: [clip], opacity: 1, scale: 1, x: 0, y: 0 }
    const blob = await renderLayeredProject([track], 'landscape', new AbortController().signal, () => {})
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(blob) })
    try {
      const video = await input.getPrimaryVideoTrack()
      const sink = new m.VideoSampleSink(video)
      const colors = []
      for (const time of [0.1, 1.5]) {
        const sample = await sink.getSample(time)
        const frame = document.createElement('canvas')
        frame.width = 1280; frame.height = 720
        const context = frame.getContext('2d')
        sample.draw(context, 0, 0, 1280, 720); sample.close()
        colors.push([...context.getImageData(640, 360, 1, 1).data])
      }
      return colors
    } finally { input.dispose() }
  })
  expect(result[0][0]).toBeGreaterThan(200)
  expect(result[1][1]).toBeGreaterThan(200)
})

test('exports trimmed and cropped video, image, source audio, and music as MP4', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    const m = await import('/node_modules/.vite/deps/mediabunny.js')
    async function videoFile(second) {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 180
      const context = canvas.getContext('2d')
      const target = new m.BufferTarget()
      const output = new m.Output({ format: new m.Mp4OutputFormat(), target })
      const video = new m.CanvasSource(canvas, { codec: 'avc', quality: new m.Quality('medium') })
      const audio = new m.AudioBufferSource({ codec: 'aac', quality: new m.Quality({ bitrate: 128000 }) })
      output.addVideoTrack(video, { frameRate: 30 })
      output.addAudioTrack(audio)
      await output.start()
      const buffer = new AudioBuffer({ length: 48000, numberOfChannels: 2, sampleRate: 48000 })
      for (let channel = 0; channel < 2; channel++) {
        const samples = buffer.getChannelData(channel)
        for (let i = 0; i < samples.length; i++) samples[i] = 0.2 * Math.sin(2 * Math.PI * (second ? 660 : 440) * i / 48000)
      }
      await Promise.all([
        (async () => {
          for (let i = 0; i < 30; i++) {
            context.fillStyle = second ? '#0000ff' : '#00ff00'
            context.fillRect(0, 0, 320, 180)
            if (!second) {
              context.fillStyle = i < 7 ? '#ff00ff' : '#ff0000'
              context.fillRect(32, 18, 256, 144)
            }
            await video.add(i / 30, 1 / 30)
          }
          video.close()
        })(),
        (async () => { await audio.add(buffer); audio.close() })(),
      ])
      await output.finalize()
      return new File([target.buffer], second ? 'second.mp4' : 'first.mp4', { type: 'video/mp4' })
    }

    const first = await videoFile(false)
    const second = await videoFile(true)
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffff00'
    context.fillRect(0, 0, 320, 180)
    const imageBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    const image = new File([imageBlob], 'still.png', { type: 'image/png' })
    const rate = 48000
    const samples = rate * 3
    const wav = new ArrayBuffer(44 + samples * 2)
    const view = new DataView(wav)
    const text = (offset, value) => [...value].forEach((character, i) => view.setUint8(offset + i, character.charCodeAt(0)))
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE')
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
    view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true)
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data')
    view.setUint32(40, samples * 2, true)
    for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.round(6000 * Math.sin(2 * Math.PI * 220 * i / rate)), true)
    const music = new File([wav], 'music.wav', { type: 'audio/wav' })
    window.testMusic = music
    const data = new DataTransfer()
    ;[second, first, image].forEach((file) => data.items.add(file))
    const element = document.querySelector('input[aria-label="Add videos or photos"]')
    element.files = data.files
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })

  const videoTrack = page.locator('.track-row').filter({ has: page.getByRole('button', { name: 'Select track Video 1' }) })
  const audioTrack = page.locator('.track-row').filter({ has: page.getByRole('button', { name: 'Select track Audio 1' }) })
  await videoTrack.getByRole('button', { name: 'Select clip first.mp4' }).click()
  await page.getByRole('button', { name: 'Move earlier' }).click()
  await page.getByLabel('Source start (seconds)').fill('0.25')
  await page.getByLabel('Crop left (%)').fill('10')
  await page.getByLabel('Crop top (%)').fill('10')
  await page.getByLabel('Crop width (%)').fill('80')
  await page.getByLabel('Crop height (%)').fill('80')
  await expect(page.getByLabel('Crop guide for first.mp4')).toHaveAttribute('style', /left: 10%/)
  await audioTrack.getByRole('button', { name: 'Select clip first.mp4' }).click({ timeout: 8000 })
  await page.getByRole('button', { name: 'Move earlier' }).click()
  await page.getByLabel('Source start (seconds)').fill('0.25')
  await videoTrack.getByRole('button', { name: 'Select clip still.png' }).click()
  await page.getByLabel('Clip duration (seconds)').fill('1')
  await page.getByRole('button', { name: '+ Audio track' }).click()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(window.testMusic)
    const element = document.querySelector('input[aria-label="Add audio"]')
    element.files = data.files
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(page.getByRole('status')).toContainText('Added 1 audio clip')
  await page.getByRole('button', { name: 'Render preview' }).click()
  await expect(page.getByRole('status')).toContainText('Ready', { timeout: 90_000 })
  const result = await page.evaluate(async () => {
    const m = await import('/node_modules/.vite/deps/mediabunny.js')
    const videoElement = document.querySelector('video[aria-label="Rendered preview"]')
    await new Promise((resolve, reject) => {
      if (videoElement.readyState >= 1) return resolve()
      videoElement.onloadedmetadata = resolve
      videoElement.onerror = () => reject(new Error('Browser could not play the MP4'))
    })
    videoElement.muted = true
    await videoElement.play()
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('MP4 playback did not advance')), 5000)
      videoElement.ontimeupdate = () => {
        if (videoElement.currentTime > 0) {
          clearTimeout(timeout)
          resolve()
        }
      }
    })
    videoElement.pause()
    const blob = await (await fetch(videoElement.src)).blob()
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(blob) })
    try {
      const video = await input.getPrimaryVideoTrack()
      const audio = await input.getPrimaryAudioTrack()
      if (!video || !audio) throw new Error('Output is missing a video or audio track')
      const sink = new m.VideoSampleSink(video)
      const colors = []
      for (const time of [0.1, 1.1, 2.1]) {
        const sample = await sink.getSample(time)
        if (!sample) throw new Error(`Missing frame at ${time}`)
        const canvas = document.createElement('canvas')
        canvas.width = 1280; canvas.height = 720
        const context = canvas.getContext('2d')
        sample.draw(context, 0, 0, 1280, 720)
        colors.push([...context.getImageData(10, 360, 1, 1).data].slice(0, 3))
        sample.close()
      }
      const pieces = []
      for await (const part of new m.AudioBufferSink(audio).buffers()) pieces.push(part)
      function strength(time, frequency, duration = 0.15) {
        let sin = 0; let cos = 0; let count = 0
        for (const { buffer, timestamp } of pieces) {
          const data = buffer.getChannelData(0)
          for (let i = 0; i < data.length; i++) {
            const t = timestamp + i / buffer.sampleRate
            if (t >= time && t < time + duration) {
              sin += data[i] * Math.sin(2 * Math.PI * frequency * t)
              cos += data[i] * Math.cos(2 * Math.PI * frequency * t)
              count++
            }
          }
        }
        return count ? 2 * Math.hypot(sin, cos) / count : 0
      }
      return {
        mime: await input.getMimeType(),
        duration: await input.computeDuration(),
        width: await video.getDisplayWidth(),
        height: await video.getDisplayHeight(),
        colors,
        first: [strength(0.3, 440), strength(0.3, 220)],
        second: [strength(1.1, 660), strength(1.1, 220)],
        image: [strength(2.1, 440), strength(2.1, 660), strength(2.1, 220)],
        boundaries: [strength(0.68, 440, 0.05), strength(0.77, 660, 0.05), strength(1.78, 220, 0.05), strength(1.78, 660, 0.05)],
      }
    } finally { input.dispose() }
  })
  expect(result.mime).toContain('video/mp4')
  expect(result.duration).toBeGreaterThan(2.9)
  expect(result.duration).toBeLessThan(3.1)
  expect([result.width, result.height]).toEqual([1280, 720])
  expect(result.colors[0][0]).toBeGreaterThan(200)
  expect(result.colors[0][1]).toBeLessThan(50)
  expect(result.colors[0][2]).toBeLessThan(50)
  expect(result.colors[1][2]).toBeGreaterThan(200)
  expect(result.colors[2][0]).toBeGreaterThan(200)
  expect(result.colors[2][1]).toBeGreaterThan(200)
  expect(result.first[0]).toBeGreaterThan(0.05)
  expect(result.first[1]).toBeGreaterThan(0.03)
  expect(result.second[0]).toBeGreaterThan(0.05)
  expect(result.second[1]).toBeGreaterThan(0.03)
  expect(result.image[0]).toBeLessThan(0.01)
  expect(result.image[1]).toBeLessThan(0.01)
  expect(result.image[2]).toBeGreaterThan(0.03)
  expect(result.boundaries[0]).toBeGreaterThan(0.04)
  expect(result.boundaries[1]).toBeGreaterThan(0.04)
  expect(result.boundaries[2]).toBeGreaterThan(0.03)
  expect(result.boundaries[3]).toBeLessThan(0.02)
})

test('captures a frame from a simulated camera', async ({ page, context }) => {
  await context.grantPermissions(['camera'])
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.getByRole('button', { name: 'Open camera' }).click()
  await expect(page.getByRole('button', { name: 'Capture frame' })).toBeVisible()
  await expect(page.getByLabel('Inspector camera preview')).toBeVisible()
  await expect.poll(() => page.getByLabel('Inspector camera preview').evaluate((video) => video.videoWidth)).toBeGreaterThan(0)
  await expect.poll(() => page.getByLabel('Camera preview', { exact: true }).evaluate((video) => video.videoWidth)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Capture frame' }).click()
  await expect(page.getByRole('button', { name: 'Select clip camera-frame-1.png' })).toBeVisible()
  await page.getByRole('button', { name: 'Capture frame' }).click()
  await expect(page.getByRole('button', { name: 'Select clip camera-frame-2.png' })).toBeVisible()
  await page.getByRole('button', { name: 'Close camera' }).click()
  await expect(page.getByRole('button', { name: 'Open camera' })).toBeVisible()
})

test('mobile layout renders an image-only portrait and cancels a later render', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 32
    canvas.getContext('2d').fillRect(0, 0, 32, 32)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'photo.png', { type: 'image/png' }))
    const input = document.querySelector('input[type=file]')
    input.files = data.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.getByRole('button', { name: 'Close inspector' }).click()
  await page.getByRole('button', { name: 'Select clip photo.png' }).click()
  await page.getByLabel('Clip duration (seconds)').fill('0.5')
  await page.getByRole('button', { name: 'Close inspector' }).click()
  await page.getByLabel('Format').selectOption('portrait')
  await page.getByRole('button', { name: 'Render preview' }).click()
  await expect(page.getByRole('status')).toContainText('Ready', { timeout: 90000 })
  await expect(page.getByRole('link', { name: 'Download MP4' })).toBeVisible()
  const dimensions = await page.getByLabel('Rendered preview').evaluate((video) => [video.videoWidth, video.videoHeight])
  expect(dimensions).toEqual([720, 1280])
  await page.getByRole('button', { name: 'Select clip photo.png' }).click()
  await page.getByLabel('Clip duration (seconds)').fill('30')
  await page.getByRole('button', { name: 'Close inspector' }).click()
  await page.getByRole('button', { name: 'Render preview' }).click()
  await page.getByRole('button', { name: 'Cancel render' }).click()
  await expect(page.getByRole('status')).toContainText('cancelled')
  await expect(page.getByRole('link', { name: 'Download MP4' })).toHaveCount(0)
})
