import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget,
  CanvasSink, CanvasSource, canEncodeAudio, canEncodeVideo, Input, Mp4OutputFormat,
  Output, Quality,
} from 'mediabunny'
import type { InputAudioTrack, InputVideoTrack } from 'mediabunny'
import { buildTimeline, cropPixels, FPS } from './timeline'
import type { MediaItem } from './timeline'

const SAMPLE_RATE = 48000
type TimelineEntry = ReturnType<typeof buildTimeline<MediaItem>>[number]
type VideoEntry = { item: TimelineEntry; video: InputVideoTrack; audio: InputAudioTrack | null; start: number }

async function scheduleAudio(
  context: OfflineAudioContext, track: InputAudioTrack, from: number, to: number,
  at: number, volume: number, signal: AbortSignal,
) {
  const gain = context.createGain()
  gain.gain.value = volume
  gain.connect(context.destination)
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(from, to)) {
    signal.throwIfAborted()
    const begin = Math.max(from, timestamp)
    const end = Math.min(to, timestamp + buffer.duration)
    if (end <= begin) continue
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(gain)
    node.start(at + begin - from, begin - timestamp, end - begin)
  }
}

function drawContained(context: CanvasRenderingContext2D, image: CanvasImageSource, width: number, height: number) {
  const canvas = context.canvas
  const scale = Math.min(canvas.width / width, canvas.height / height)
  const w = width * scale
  const h = height * scale
  context.fillStyle = '#000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
}

export async function renderProject(
  items: MediaItem[], music: File | null, orientation: 'landscape' | 'portrait',
  sourceVolume: number, musicVolume: number, signal: AbortSignal,
  report: (message: string, progress: number) => void,
): Promise<Blob> {
  if (!items.length) throw new Error('Add at least one video or image.')
  const timeline = buildTimeline(items)
  const width = orientation === 'landscape' ? 1280 : 720
  const height = orientation === 'landscape' ? 720 : 1280
  const totalFrames = timeline.reduce((sum, item) => sum + item.frames, 0)
  const duration = totalFrames / FPS
  timeline.forEach((item) => cropPixels(item.crop, item.width, item.height))
  signal.throwIfAborted()
  report('Checking media and codecs...', 0)
  if (!await canEncodeVideo('avc', { width, height, frameRate: FPS, quality: new Quality('medium') })) {
    throw new Error('This browser cannot encode H.264 at the selected resolution.')
  }

  const inputs: Input[] = []
  let output: Output | undefined
  try {
    const videos = new Map<string, VideoEntry>()
    for (const item of timeline) {
      signal.throwIfAborted()
      if (item.kind !== 'video') continue
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(item.file) })
      inputs.push(input)
      const video = await input.getPrimaryVideoTrack()
      if (!video || !await video.canDecode()) throw new Error(`Cannot decode video in ${item.file.name}.`)
      const audio = await input.getPrimaryAudioTrack()
      if (audio && !await audio.canDecode()) throw new Error(`Cannot decode audio in ${item.file.name}.`)
      videos.set(item.id, { item, video, audio, start: (await video.getFirstTimestamp()) + item.trimStart })
    }
    let musicTrack: InputAudioTrack | null = null
    let musicStart = 0
    if (music) {
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(music) })
      inputs.push(input)
      musicTrack = await input.getPrimaryAudioTrack()
      if (!musicTrack || !await musicTrack.canDecode()) throw new Error(`Cannot decode audio in ${music.name}.`)
      musicStart = await musicTrack.getFirstTimestamp()
    }
    const hasAudio = !!musicTrack || [...videos.values()].some((clip) => clip.audio)
    if (hasAudio) {
      const config = { numberOfChannels: 2, sampleRate: SAMPLE_RATE, quality: new Quality({ bitrate: 128000 }) }
      if (!await canEncodeAudio('aac', config)) {
        const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
        registerAacEncoder()
      }
      if (!await canEncodeAudio('aac', config)) throw new Error('This browser cannot encode AAC audio.')
    }
    signal.throwIfAborted()
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not create an export canvas.')
    const target = new BufferTarget()
    output = new Output({ format: new Mp4OutputFormat(), target })
    const videoSource = new CanvasSource(canvas, { codec: 'avc', quality: new Quality('medium') })
    const audioSource = hasAudio ? new AudioBufferSource({ codec: 'aac', quality: new Quality({ bitrate: 128000 }) }) : null
    output.addVideoTrack(videoSource, { frameRate: FPS })
    if (audioSource) output.addAudioTrack(audioSource)
    await output.start()
    report('Rendering video and audio...', 0)
    await Promise.all([
      (async () => {
        let frameCount = 0
        for (const item of timeline) {
          signal.throwIfAborted()
          const crop = cropPixels(item.crop, item.width, item.height)
          if (item.kind === 'video') {
            const clip = videos.get(item.id)
            if (!clip) throw new Error(`Video ${item.file.name} is unavailable.`)
            const sink = new CanvasSink(clip.video, { crop, poolSize: 2 })
            const times = (function* () {
              for (let i = 0; i < item.frames; i++) yield clip.start + i / FPS
            })()
            let i = 0
            for await (const frame of sink.canvasesAtTimestamps(times)) {
              signal.throwIfAborted()
              if (!frame) throw new Error(`A frame in ${item.file.name} could not be decoded.`)
              drawContained(context, frame.canvas, frame.canvas.width, frame.canvas.height)
              await videoSource.add(item.offset + i++ / FPS, 1 / FPS)
              frameCount++
              if (frameCount % 10 === 0) {
                report('Rendering video and audio...', frameCount / totalFrames)
                await new Promise((resolve) => setTimeout(resolve, 0))
              }
            }
          } else {
            const bitmap = await createImageBitmap(item.file)
            try {
              const cropped = document.createElement('canvas')
              cropped.width = crop.width
              cropped.height = crop.height
              const croppedContext = cropped.getContext('2d')
              if (!croppedContext) throw new Error('Could not create an image canvas.')
              croppedContext.drawImage(bitmap, crop.left, crop.top, crop.width, crop.height, 0, 0, crop.width, crop.height)
              drawContained(context, cropped, crop.width, crop.height)
              for (let i = 0; i < item.frames; i++) {
                signal.throwIfAborted()
                await videoSource.add(item.offset + i / FPS, 1 / FPS)
                frameCount++
                if (frameCount % 10 === 0) {
                  report('Rendering video and audio...', frameCount / totalFrames)
                  await new Promise((resolve) => setTimeout(resolve, 0))
                }
              }
            } finally { bitmap.close() }
          }
        }
        videoSource.close()
      })(),
      (async () => {
        if (!audioSource) return
        const mixScale = musicTrack && [...videos.values()].some((clip) => clip.audio) ? 0.5 : 1
        for (let chunkStart = 0; chunkStart < duration; chunkStart += 1) {
          signal.throwIfAborted()
          const chunkEnd = Math.min(duration, chunkStart + 1)
          const audioContext = new OfflineAudioContext(2, Math.ceil((chunkEnd - chunkStart) * SAMPLE_RATE), SAMPLE_RATE)
          for (const clip of videos.values()) {
            if (!clip.audio) continue
            const start = Math.max(chunkStart, clip.item.offset)
            const end = Math.min(chunkEnd, clip.item.offset + clip.item.frames / FPS)
            if (end > start) {
              const sourceEnd = clip.item.kind === 'video' ? clip.start + clip.item.trimEnd - clip.item.trimStart : Infinity
              const from = clip.start + start - clip.item.offset
              const to = Math.min(sourceEnd, clip.start + end - clip.item.offset)
              if (to > from) await scheduleAudio(audioContext, clip.audio, from, to, start - chunkStart, sourceVolume * mixScale, signal)
            }
          }
          if (musicTrack) {
            await scheduleAudio(audioContext, musicTrack, musicStart + chunkStart, musicStart + chunkEnd,
              0, musicVolume * mixScale, signal)
          }
          const buffer = await audioContext.startRendering()
          signal.throwIfAborted()
          await audioSource.add(buffer)
        }
        audioSource.close()
      })(),
    ])
    signal.throwIfAborted()
    report('Finishing MP4...', 1)
    await output.finalize()
    signal.throwIfAborted()
    if (!target.buffer) throw new Error('The MP4 output was empty.')
    return new Blob([target.buffer], { type: 'video/mp4' })
  } catch (error) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel()
    throw error
  } finally {
    inputs.forEach((input) => input.dispose())
  }
}
