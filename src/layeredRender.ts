import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget,
  CanvasSink, CanvasSource, canEncodeAudio, canEncodeVideo, Input, Mp4OutputFormat,
  Output, Quality,
} from 'mediabunny'
import { SoundTouch } from '@soundtouchjs/core'
import { cropPixels, FPS } from './timeline'
import { exportDimensions, frameBoundary, projectDuration } from './project'
import type { AudioClip, Track, VideoClip, VideoTrack, VisualClip } from './project'

const SAMPLE_RATE = 48000
const epsilon = 1e-8
type Progress = (message: string, value: number) => void
type FrameIterator = AsyncIterator<{ canvas: HTMLCanvasElement | OffscreenCanvas } | null>
type PreparedVisual = { image?: HTMLCanvasElement; frames?: FrameIterator }
type PreparedAudio = { clip: AudioClip; volume: number; buffer: AudioBuffer }

function validate(tracks: Track[]) {
  const visual = tracks.filter((track): track is VideoTrack => track.kind === 'video')
  if (!visual.some((track) => track.clips.length)) throw new Error('Add at least one video or image.')
  for (const track of tracks) {
    const clips = [...track.clips].sort((a, b) => a.start - b.start)
    if (track.kind === 'video' && (![track.opacity, track.scale, track.x, track.y].every(Number.isFinite) ||
      track.opacity < 0 || track.opacity > 1 || track.scale <= 0)) throw new Error('Check video track settings.')
    if (track.kind === 'audio' && (!Number.isFinite(track.volume) || track.volume < 0 || track.volume > 1)) {
      throw new Error('Audio track volume must be between 0 and 100%.')
    }
    clips.forEach((clip, index) => {
      if (!Number.isFinite(clip.start) || clip.start < 0 || !Number.isFinite(clip.duration) || clip.duration < 1 / FPS - epsilon) {
        throw new Error(`Check the timing of ${clip.file.name}.`)
      }
      if (index && clips[index - 1].start + clips[index - 1].duration > clip.start + epsilon) {
        throw new Error(`Clips overlap on ${track.name}. Move one to another track or change its start.`)
      }
      if (clip.kind !== 'audio') {
        cropPixels(clip.crop, clip.width, clip.height)
        if (![clip.scale ?? 1, clip.x ?? 0, clip.y ?? 0].every(Number.isFinite) || (clip.scale ?? 1) <= 0) {
          throw new Error(`Check the size and position of ${clip.file.name}.`)
        }
      }
      if (clip.kind === 'video' && (![clip.speed, clip.sourceStart, clip.sourceEnd, clip.sourceDuration].every(Number.isFinite) || clip.speed <= 0 ||
          clip.sourceStart < 0 || clip.sourceEnd > clip.sourceDuration || clip.sourceStart >= clip.sourceEnd)) {
        throw new Error(`Check the video range and speed for ${clip.file.name}.`)
      }
      if (clip.kind === 'audio') {
        const rate = (clip.sourceEnd - clip.sourceStart) / clip.duration
        if (![clip.sourceStart, clip.sourceEnd, clip.pitch, rate].every(Number.isFinite) ||
            clip.sourceStart < 0 || clip.sourceEnd <= clip.sourceStart || rate < 0.1 || rate > 8 ||
            clip.pitch < -24 || clip.pitch > 24) {
          throw new Error(`Check the audio range, speed (0.1–8×), and pitch (−24–24) for ${clip.file.name}.`)
        }
      }
    })
  }
}

function drawVisual(context: CanvasRenderingContext2D, image: CanvasImageSource, clip: VisualClip, track: VideoTrack) {
  const canvas = context.canvas
  const scale = Math.min(canvas.width / clip.width, canvas.height / clip.height) * track.scale * (clip.scale ?? 1)
  const crop = cropPixels(clip.crop, clip.width, clip.height)
  const w = clip.width * scale
  const h = clip.height * scale
  context.globalAlpha = track.opacity
  context.drawImage(image, (canvas.width - w) / 2 + canvas.width * (track.x + (clip.x ?? 0) * track.scale) / 100 + crop.left * scale,
    (canvas.height - h) / 2 + canvas.height * (track.y + (clip.y ?? 0) * track.scale) / 100 + crop.top * scale,
    crop.width * scale, crop.height * scale)
  context.globalAlpha = 1
}

async function prepareAudio(clip: AudioClip, volume: number, inputs: Input[], signal: AbortSignal): Promise<PreparedAudio> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(clip.file) })
  inputs.push(input)
  const track = await input.getPrimaryAudioTrack()
  if (!track || !await track.canDecode()) throw new Error(`Cannot decode audio in ${clip.file.name}.`)
  const first = await track.getFirstTimestamp()
  const end = await track.computeDuration() - first
  if (clip.sourceEnd > end + 1 / SAMPLE_RATE) throw new Error(`Audio range exceeds ${clip.file.name}.`)
  const sourceDuration = clip.sourceEnd - clip.sourceStart
  const context = new OfflineAudioContext(2, Math.ceil(sourceDuration * SAMPLE_RATE), SAMPLE_RATE)
  const from = first + clip.sourceStart
  const to = first + clip.sourceEnd
  let decodedAny = false
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(from, to)) {
    signal.throwIfAborted()
    const begin = Math.max(from, timestamp)
    const finish = Math.min(to, timestamp + buffer.duration)
    if (finish <= begin) continue
    decodedAny = true
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(context.destination)
    node.start(begin - from, begin - timestamp, finish - begin)
  }
  if (!decodedAny) throw new Error(`The selected audio range in ${clip.file.name} could not be decoded.`)
  const decoded = await context.startRendering()
  signal.throwIfAborted()
  const playbackRate = sourceDuration / clip.duration
  const buffer = Math.abs(playbackRate - 1) < epsilon && clip.pitch === 0
    ? decoded
    : await stretchAudio(decoded, playbackRate, clip.pitch, signal)
  signal.throwIfAborted()
  return { clip, volume, buffer }
}

async function stretchAudio(input: AudioBuffer, playbackRate: number, pitch: number, signal: AbortSignal) {
  const correction = 2 ** (pitch / 12) / playbackRate
  if (correction < 0.1 || correction > 8) {
    throw new Error('This combination of audio speed and pitch is outside the supported range.')
  }
  const length = Math.ceil(input.length / playbackRate)
  const resampler = new OfflineAudioContext(2, length, SAMPLE_RATE)
  const source = resampler.createBufferSource()
  source.buffer = input
  source.playbackRate.value = playbackRate
  source.connect(resampler.destination)
  source.start()
  const resampled = await resampler.startRendering()
  signal.throwIfAborted()
  const output = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: SAMPLE_RATE })
  const processor = new SoundTouch({ sampleRate: SAMPLE_RATE })
  processor.pitch = correction
  const inputLeft = resampled.getChannelData(0)
  const inputRight = resampled.getChannelData(1)
  const outputLeft = output.getChannelData(0)
  const outputRight = output.getChannelData(1)
  const chunkSize = 4096
  let written = 0
  let position = 0
  let padding = 0
  let iterations = 0
  while (written < length) {
    signal.throwIfAborted()
    const count = position < length ? Math.min(chunkSize, length - position) : chunkSize
    const samples = new Float32Array(count * 2)
    if (position < length) {
      for (let i = 0; i < count; i++) {
        samples[i * 2] = inputLeft[position + i]
        samples[i * 2 + 1] = inputRight[position + i]
      }
      position += count
    } else {
      padding += count
      if (padding > SAMPLE_RATE * 10) throw new Error('Audio processing could not finish this clip.')
    }
    processor.inputBuffer.putSamples(samples)
    processor.process()
    const available = Math.min(processor.outputBuffer.frameCount, length - written)
    if (available) {
      const result = new Float32Array(available * 2)
      processor.outputBuffer.extract(result, 0, available)
      processor.outputBuffer.receive(available)
      for (let i = 0; i < available; i++) {
        outputLeft[written + i] = result[i * 2]
        outputRight[written + i] = result[i * 2 + 1]
      }
      written += available
    }
    if (++iterations % 16 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return output
}

async function prepareVideo(clip: VideoClip, inputs: Input[]): Promise<PreparedVisual> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(clip.file) })
  inputs.push(input)
  const video = await input.getPrimaryVideoTrack()
  if (!video || !await video.canDecode()) throw new Error(`Cannot decode video in ${clip.file.name}.`)
  const first = await video.getFirstTimestamp()
  const sink = new CanvasSink(video, { crop: cropPixels(clip.crop, clip.width, clip.height), poolSize: 2 })
  const times = (function* () {
    const firstFrame = frameBoundary(clip.start)
    const lastFrame = frameBoundary(clip.start + clip.duration)
    for (let frame = firstFrame; frame < lastFrame; frame++) {
      const local = frame / FPS - clip.start
      yield first + Math.min(clip.sourceStart + local * clip.speed, clip.sourceEnd - 1e-6)
    }
  })()
  return { frames: sink.canvasesAtTimestamps(times)[Symbol.asyncIterator]() }
}

export async function renderLayeredProject(
  tracks: Track[], orientation: 'landscape' | 'portrait', signal: AbortSignal, report: Progress,
): Promise<Blob> {
  validate(tracks)
  const { width, height } = exportDimensions(tracks, orientation)
  const totalFrames = frameBoundary(projectDuration(tracks))
  const duration = totalFrames / FPS
  const videoTracks = tracks.filter((track): track is VideoTrack => track.kind === 'video')
  const lastVisualEnd = Math.max(...videoTracks.flatMap((track) => track.clips.map((clip) => clip.start + clip.duration)))
  signal.throwIfAborted()
  report('Checking media and codecs...', 0)
  if (!await canEncodeVideo('avc', { width, height, frameRate: FPS, quality: new Quality('medium') })) {
    throw new Error('This browser cannot encode H.264 at the selected resolution.')
  }
  const inputs: Input[] = []
  const visuals = new Map<string, PreparedVisual>()
  let output: Output | undefined
  try {
    for (const track of videoTracks) {
      for (const clip of track.clips) {
        signal.throwIfAborted()
        if (clip.kind === 'video') visuals.set(clip.id, await prepareVideo(clip, inputs))
        else {
          const bitmap = await createImageBitmap(clip.file)
          try {
            const crop = cropPixels(clip.crop, clip.width, clip.height)
            const image = document.createElement('canvas')
            image.width = crop.width; image.height = crop.height
            const context = image.getContext('2d')
            if (!context) throw new Error('Could not create an image canvas.')
            context.drawImage(bitmap, crop.left, crop.top, crop.width, crop.height, 0, 0, crop.width, crop.height)
            visuals.set(clip.id, { image })
          } finally { bitmap.close() }
        }
      }
    }
    const sounds: PreparedAudio[] = []
    for (const track of tracks) {
      if (track.kind !== 'audio') continue
      for (const clip of track.clips) {
        report(`Preparing audio: ${clip.file.name}`, 0)
        sounds.push(await prepareAudio(clip, track.volume, inputs, signal))
      }
    }
    if (sounds.length) {
      const config = { numberOfChannels: 2, sampleRate: SAMPLE_RATE, quality: new Quality({ bitrate: 128000 }) }
      if (!await canEncodeAudio('aac', config)) {
        const { registerAacEncoder } = await import('@mediabunny/aac-encoder')
        registerAacEncoder()
      }
      if (!await canEncodeAudio('aac', config)) throw new Error('This browser cannot encode AAC audio.')
    }
    const canvas = document.createElement('canvas')
    canvas.width = width; canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not create an export canvas.')
    const target = new BufferTarget()
    output = new Output({ format: new Mp4OutputFormat(), target })
    const videoSource = new CanvasSource(canvas, { codec: 'avc', quality: new Quality('medium') })
    const audioSource = sounds.length ? new AudioBufferSource({ codec: 'aac', quality: new Quality({ bitrate: 128000 }) }) : null
    output.addVideoTrack(videoSource, { frameRate: FPS })
    if (audioSource) output.addAudioTrack(audioSource)
    await output.start()
    await Promise.all([
      (async () => {
        for (let frame = 0; frame < totalFrames; frame++) {
          signal.throwIfAborted()
          const time = frame / FPS
          if (time < lastVisualEnd - epsilon) {
            context.fillStyle = '#000'
            context.fillRect(0, 0, width, height)
            for (const track of [...videoTracks].reverse()) {
              const clip: VisualClip | undefined = track.clips.find((item) => time >= item.start - epsilon && time < item.start + item.duration - epsilon)
              if (!clip) continue
              const prepared = visuals.get(clip.id)
              if (!prepared) throw new Error(`Media ${clip.file.name} is unavailable.`)
              if (clip.kind === 'image') {
                if (!prepared.image) throw new Error(`Image ${clip.file.name} is unavailable.`)
                drawVisual(context, prepared.image, clip, track)
              } else {
                const next = await prepared.frames?.next()
                if (!next || next.done || !next.value) throw new Error(`A frame in ${clip.file.name} could not be decoded.`)
                drawVisual(context, next.value.canvas, clip, track)
              }
            }
          }
          await videoSource.add(time, 1 / FPS)
          if (frame % 10 === 0) {
            report('Rendering video and audio...', frame / totalFrames)
            await new Promise((resolve) => setTimeout(resolve, 0))
          }
        }
        videoSource.close()
      })(),
      (async () => {
        if (!audioSource) return
        const changes = sounds.flatMap(({ clip, volume }) => [
          { time: clip.start, amount: volume },
          { time: clip.start + clip.duration, amount: -volume },
        ]).sort((a, b) => a.time - b.time || a.amount - b.amount)
        let level = 0
        let peak = 1
        for (const change of changes) { level += change.amount; peak = Math.max(peak, level) }
        const mixScale = 1 / peak
        for (let chunkStart = 0; chunkStart < duration - epsilon; chunkStart += 1) {
          signal.throwIfAborted()
          const chunkEnd = Math.min(duration, chunkStart + 1)
          const context = new OfflineAudioContext(2, Math.ceil((chunkEnd - chunkStart) * SAMPLE_RATE), SAMPLE_RATE)
          for (const { clip, volume, buffer } of sounds) {
            const start = Math.max(chunkStart, clip.start)
            const end = Math.min(chunkEnd, clip.start + clip.duration, clip.start + buffer.duration)
            if (end <= start) continue
            const gain = context.createGain()
            gain.gain.value = volume * mixScale
            gain.connect(context.destination)
            const source = context.createBufferSource()
            source.buffer = buffer
            source.connect(gain)
            source.start(start - chunkStart, start - clip.start, end - start)
          }
          const buffer = await context.startRendering()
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
