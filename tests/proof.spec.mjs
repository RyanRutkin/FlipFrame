import { expect, test } from '@playwright/test'

test('requires media before rendering', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Render preview' })).toBeDisabled()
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
    const files = [[second, first, image], [music]]
    document.querySelectorAll('input[type=file]').forEach((element, index) => {
      const data = new DataTransfer()
      files[index].forEach((file) => data.items.add(file))
      element.files = data.files
      element.dispatchEvent(new Event('change', { bubbles: true }))
    })
  })

  const firstItem = page.getByRole('article').filter({ hasText: 'first.mp4' })
  const imageItem = page.getByRole('article').filter({ hasText: 'still.png' })
  await expect(firstItem).toBeVisible()
  await firstItem.getByRole('button', { name: 'Move earlier' }).click()
  await firstItem.getByLabel('Trim start (seconds)').fill('0.25')
  await firstItem.getByLabel('Crop left (%)').fill('10')
  await firstItem.getByLabel('Crop top (%)').fill('10')
  await firstItem.getByLabel('Crop width (%)').fill('80')
  await firstItem.getByLabel('Crop height (%)').fill('80')
  await expect(firstItem.getByLabel('Crop guide for first.mp4')).toHaveAttribute('style', /left: 10%/)
  await imageItem.getByLabel('Image duration (seconds)').fill('1')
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
  expect(result.duration).toBeGreaterThan(2.7)
  expect(result.duration).toBeLessThan(2.9)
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
  await page.goto('/')
  await page.getByRole('button', { name: 'Open camera' }).click()
  await expect(page.getByRole('button', { name: 'Capture frame' })).toBeVisible()
  await expect.poll(() => page.locator('video').evaluate((video) => video.videoWidth)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Capture frame' }).click()
  await expect(page.getByText('camera-frame-1.png')).toBeVisible()
  await page.getByRole('button', { name: 'Capture frame' }).click()
  await expect(page.getByText('camera-frame-2.png')).toBeVisible()
  await page.getByRole('button', { name: 'Close camera' }).click()
  await expect(page.getByRole('button', { name: 'Open camera' })).toBeVisible()
})

test('mobile layout renders an image-only portrait and cancels a later render', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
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
  const image = page.getByRole('article').filter({ hasText: 'photo.png' })
  await expect(image).toBeVisible()
  await image.getByLabel('Image duration (seconds)').fill('0.5')
  await page.getByLabel('Format').selectOption('portrait')
  await page.getByRole('button', { name: 'Render preview' }).click()
  await expect(page.getByRole('status')).toContainText('Ready', { timeout: 90000 })
  await expect(page.getByRole('link', { name: 'Download MP4' })).toBeVisible()
  const dimensions = await page.getByLabel('Rendered preview').evaluate((video) => [video.videoWidth, video.videoHeight])
  expect(dimensions).toEqual([720, 1280])
  await image.getByLabel('Image duration (seconds)').fill('30')
  await page.getByRole('button', { name: 'Render preview' }).click()
  await page.getByRole('button', { name: 'Cancel render' }).click()
  await expect(page.getByRole('status')).toContainText('cancelled')
  await expect(page.getByRole('link', { name: 'Download MP4' })).toHaveCount(0)
})
