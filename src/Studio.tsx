import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, PointerEvent as ReactPointerEvent } from 'react'
import { inspectMedia, inspectMusic, inspectVideoAudio } from './media'
import { renderLayeredProject } from './layeredRender'
import { deleteRange, insertClip, projectDuration, resizeClip, sliceClip } from './project'
import type { AudioClip, AudioTrack, Clip, Track, VideoTrack, VisualClip } from './project'
import { FPS } from './timeline'
import type { Crop } from './timeline'
import './App.css'

const PIXELS_PER_SECOND = 80
const TRACKS_PER_PAGE = 3
const zoomLevels = [40, 80, 160, 320, 640, 1280, 1920]
const initialTracks: Track[] = [
  { id: 'video-1', kind: 'video', name: 'Video 1', clips: [], opacity: 1, scale: 1, x: 0, y: 0 },
  { id: 'audio-1', kind: 'audio', name: 'Audio 1', clips: [], volume: 1 },
]

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function trackEnd(track: Track) {
  return Math.max(0, ...track.clips.map((clip) => clip.start + clip.duration))
}

function newTrack(kind: 'video' | 'audio', tracks: Track[]): Track {
  const numbers = tracks.filter((track) => track.kind === kind)
    .map((track) => Number(track.name.match(/\d+$/)?.[0] ?? 0))
  const number = Math.max(0, ...numbers) + 1
  return kind === 'video'
    ? { id: crypto.randomUUID(), kind, name: `Video ${number}`, clips: [], opacity: 1, scale: 1, x: 0, y: 0 }
    : { id: crypto.randomUUID(), kind, name: `Audio ${number}`, clips: [], volume: 1 }
}

function SourcePreview({ clip }: { clip: Clip }) {
  const imageRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(clip.file)
    const element = imageRef.current ?? videoRef.current ?? audioRef.current
    if (element) element.src = url
    return () => URL.revokeObjectURL(url)
  }, [clip.file, clip.kind])
  useEffect(() => {
    const video = videoRef.current
    if (video && clip.kind === 'video' && video.readyState >= 1) video.currentTime = clip.sourceStart
  }, [clip])
  if (clip.kind === 'audio') return <audio ref={audioRef} controls aria-label={`Source preview: ${clip.file.name}`} />
  return <div className="source-preview" style={{ aspectRatio: `${clip.width} / ${clip.height}`, maxWidth: 180 * clip.width / clip.height }}>
    {clip.kind === 'image'
      ? <img ref={imageRef} alt={`Source preview: ${clip.file.name}`} />
      : <video ref={videoRef} muted playsInline controls preload="metadata"
        aria-label={`Source preview: ${clip.file.name}`}
        onLoadedMetadata={(event) => { event.currentTarget.currentTime = clip.sourceStart }} />}
    <div role="img" aria-label={`Crop guide for ${clip.file.name}`} className="crop-guide"
      style={{ left: `${clip.crop.x}%`, top: `${clip.crop.y}%`, width: `${clip.crop.width}%`, height: `${clip.crop.height}%` }} />
  </div>
}

function ClipThumbnail({ clip }: { clip: VisualClip }) {
  const imageRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(clip.file)
    const element = imageRef.current ?? videoRef.current
    if (element) element.src = url
    return () => URL.revokeObjectURL(url)
  }, [clip.file, clip.kind])
  return clip.kind === 'image'
    ? <img ref={imageRef} className="clip-thumbnail" alt="" />
    : <video ref={videoRef} className="clip-thumbnail" muted playsInline preload="metadata" aria-hidden="true"
      onLoadedMetadata={(event) => { event.currentTarget.currentTime = clip.sourceStart }} />
}

function Studio() {
  const [tracks, setTracks] = useState<Track[]>(initialTracks)
  const tracksRef = useRef(tracks)
  const [selectedTrackId, setSelectedTrackId] = useState('video-1')
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [selectionStart, setSelectionStart] = useState(0)
  const [selectionEnd, setSelectionEnd] = useState(0)
  const [clipboard, setClipboard] = useState<Clip | null>(null)
  const [page, setPage] = useState(0)
  const [pixelsPerSecond, setPixelsPerSecond] = useState(PIXELS_PER_SECOND)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape')
  const [fps, setFps] = useState(12)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<string | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraStarting, setCameraStarting] = useState(false)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const inspectorCameraRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const cameraRequestRef = useRef(0)
  const cameraCount = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const dragRef = useRef<{ trackId: string; clipId: string; x: number; duration: number } | null>(null)

  const selectedTrack = tracks.find((track) => track.id === selectedTrackId)
  const selectedClip = selectedTrack?.clips.find((clip) => clip.id === selectedClipId)
  const loading = pending > 0
  const duration = projectDuration(tracks)
  const visualCount = tracks.reduce((count, track) => count + (track.kind === 'video' ? track.clips.length : 0), 0)
  const pageCount = Math.max(1, Math.ceil(tracks.length / TRACKS_PER_PAGE))
  const tickStep = Math.max(1, Math.ceil(duration / 200))

  useEffect(() => () => {
    cameraRequestRef.current++
    streamRef.current?.getTracks().forEach((track) => track.stop())
    abortRef.current?.abort()
  }, [])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result) }, [result])
  useEffect(() => {
    const video = inspectorCameraRef.current
    if (cameraActive && video) video.srcObject = streamRef.current
    return () => { if (video) video.srcObject = null }
  }, [cameraActive])
  function commit(next: Track[]) {
    tracksRef.current = next
    setTracks(next)
    setResult(null)
  }

  function select(trackId: string, clipId: string | null, open = true) {
    setSelectedTrackId(trackId)
    setSelectedClipId(clipId)
    const clip = tracksRef.current.find((track) => track.id === trackId)?.clips.find((item) => item.id === clipId)
    setSelectionStart(0)
    setSelectionEnd(clip?.duration ?? 0)
    const index = tracksRef.current.findIndex((track) => track.id === trackId)
    if (index >= 0) setPage(Math.floor(index / TRACKS_PER_PAGE))
    if (open) setInspectorOpen(true)
  }

  function editTrack(trackId: string, update: (track: Track) => Track) {
    try {
      const current = tracksRef.current
      if (!current.some((track) => track.id === trackId)) throw new Error('The selected track no longer exists.')
      commit(current.map((track) => track.id === trackId ? update(track) : track))
    } catch (error) { setMessage(messageOf(error)) }
  }

  function editClip(trackId: string, clipId: string, update: (clip: Clip) => Clip) {
    editTrack(trackId, (track) => {
      if (track.kind === 'video') {
        return { ...track, clips: track.clips.map((clip) => {
          if (clip.id !== clipId) return clip
          const next = update(clip)
          if (next.kind === 'audio') throw new Error('Cannot put audio on a video track.')
          return next
        }) }
      }
      return { ...track, clips: track.clips.map((clip) => {
        if (clip.id !== clipId) return clip
        const next = update(clip)
        if (next.kind !== 'audio') throw new Error('Cannot put video on an audio track.')
        return next
      }) }
    })
  }

  function resize(trackId: string, clipId: string, value: number) {
    const track = tracksRef.current.find((entry) => entry.id === trackId)
    const clip = track?.clips.find((entry) => entry.id === clipId)
    if (!clip) { setMessage('The selected clip no longer exists.'); return }
    if (!Number.isFinite(value)) { setMessage('Choose a valid clip duration.'); return }
    const min = clip.kind === 'audio' ? Math.max(1 / FPS, (clip.sourceEnd - clip.sourceStart) / 8) : 1 / FPS
    const max = clip.kind === 'audio' ? (clip.sourceEnd - clip.sourceStart) / 0.1 : Infinity
    const next = Math.max(min, Math.min(max, value))
    if (next !== value) setMessage(clip.kind === 'audio' ? 'Audio speed must stay between 0.1× and 8×.' : 'Clip duration must be at least one frame.')
    editTrack(trackId, (entry) => resizeClip(entry, clipId, next))
    if (selectedClipId === clipId) {
      setSelectionStart((start) => Math.min(start, next))
      setSelectionEnd((end) => end >= clip.duration - 1e-8 ? next : Math.min(end, next))
    }
  }

  function onResizeStart(event: ReactPointerEvent<HTMLButtonElement>, track: Track, clip: Clip) {
    if (busy || loading) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { trackId: track.id, clipId: clip.id, x: event.clientX, duration: clip.duration }
    select(track.id, clip.id, false)
  }

  function onResizeMove(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!dragRef.current) return
    const drag = dragRef.current
    resize(drag.trackId, drag.clipId, drag.duration + (event.clientX - drag.x) / pixelsPerSecond)
  }

  async function addVisuals(files: File[], imageDuration = 3, targetId = selectedTrackId) {
    if (!files.length) return
    setPending((count) => count + 1)
    const errors: string[] = []
    let added = 0
    try {
      for (const file of files) {
        try {
          const item = await inspectMedia(file, imageDuration)
          const audio = item.kind === 'video' ? await inspectVideoAudio(file) : null
          const current = tracksRef.current
          const target = current.find((track): track is VideoTrack => track.id === targetId && track.kind === 'video')
            ?? current.find((track): track is VideoTrack => track.kind === 'video')
          if (!target) throw new Error('Add a video track first.')
          const start = trackEnd(target)
          const clip: VisualClip = item.kind === 'image'
            ? { ...item, start }
            : { ...item, start, duration: item.trimEnd - item.trimStart, sourceStart: item.trimStart,
              sourceEnd: item.trimEnd, sourceDuration: item.sourceDuration ?? item.trimEnd, speed: 1 }
          let next: Track[] = current.map((track) => track.id === target.id && track.kind === 'video'
            ? { ...track, clips: [...track.clips, clip] } : track)
          if (audio) {
            const audioStart = start + Math.max(0, audio.offset)
            const sourceStart = Math.max(0, -audio.offset)
            const sourceEnd = Math.min(audio.duration, clip.duration - audio.offset)
            const audioDuration = sourceEnd - sourceStart
            if (audioDuration < 1 / FPS) throw new Error(`${file.name}: audio is too short to place on the timeline.`)
            const sound: AudioClip = { id: crypto.randomUUID(), kind: 'audio', file, start: audioStart,
              duration: audioDuration, sourceStart, sourceEnd, pitch: 0 }
            let audioTrack = next.find((track): track is AudioTrack => track.kind === 'audio' &&
              track.clips.every((other) => other.start + other.duration <= audioStart + 1e-8 ||
                other.start >= audioStart + audioDuration - 1e-8))
            if (!audioTrack) {
              audioTrack = newTrack('audio', next) as AudioTrack
              next = [...next, audioTrack]
            }
            const targetAudioId = audioTrack.id
            next = next.map((track) => track.id === targetAudioId && track.kind === 'audio'
              ? { ...track, clips: [...track.clips, sound].sort((a, b) => a.start - b.start) } : track)
          }
          commit(next)
          added++
        } catch (error) { errors.push(`${file.name}: ${messageOf(error)}`) }
      }
      setMessage(errors.length ? errors.join(' ') : `Added ${added} ${added === 1 ? 'item' : 'items'}.`)
    } finally { setPending((count) => count - 1) }
  }

  async function addAudio(files: File[]) {
    if (!files.length) return
    setPending((count) => count + 1)
    const errors: string[] = []
    let added = 0
    try {
      for (const file of files) {
        try {
          const info = await inspectMusic(file)
          const current = tracksRef.current
          let target = current.find((track): track is AudioTrack => track.id === selectedTrackId && track.kind === 'audio')
            ?? current.find((track): track is AudioTrack => track.kind === 'audio')
          let next = current
          if (!target) {
            target = newTrack('audio', current) as AudioTrack
            next = [...current, target]
          }
          const id = target.id
          const clip: AudioClip = { id: crypto.randomUUID(), kind: 'audio', file, start: trackEnd(target),
            duration: info.duration, sourceStart: 0, sourceEnd: info.duration, pitch: 0 }
          commit(next.map((track) => track.id === id && track.kind === 'audio'
            ? { ...track, clips: [...track.clips, clip] } : track))
          added++
        } catch (error) { errors.push(`${file.name}: ${messageOf(error)}`) }
      }
      setMessage(errors.length ? errors.join(' ') : `Added ${added} audio ${added === 1 ? 'clip' : 'clips'}.`)
    } finally { setPending((count) => count - 1) }
  }

  function stopCamera() {
    cameraRequestRef.current++
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (cameraRef.current) cameraRef.current.srcObject = null
    if (inspectorCameraRef.current) inspectorCameraRef.current.srcObject = null
    setCameraActive(false)
    setCameraStarting(false)
  }

  async function startCamera() {
    const request = ++cameraRequestRef.current
    setCameraStarting(true)
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.')
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      if (request !== cameraRequestRef.current) { stream.getTracks().forEach((track) => track.stop()); return }
      streamRef.current = stream
      if (cameraRef.current) cameraRef.current.srcObject = stream
      setCameraActive(true)
      setMessage('Camera ready. Capture as many frames as you need.')
    } catch (error) {
      if (request === cameraRequestRef.current) setMessage(`Camera could not be opened: ${messageOf(error)}`)
    } finally { if (request === cameraRequestRef.current) setCameraStarting(false) }
  }

  function capture() {
    const video = cameraRef.current
    if (!video?.videoWidth || !video.videoHeight) { setMessage('The camera is not ready yet.'); return }
    if (!Number.isInteger(fps) || fps < 1 || fps > 30) { setMessage('Choose a stop-motion frame rate between 1 and 30.'); return }
    setPixelsPerSecond((current) => Math.max(current, zoomLevels.find((zoom) => zoom / fps >= 48) ?? 1920))
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth; canvas.height = video.videoHeight
    const context = canvas.getContext('2d')
    if (!context) { setMessage('Could not create a camera canvas.'); return }
    context.drawImage(video, 0, 0)
    setPending((count) => count + 1)
    canvas.toBlob((blob) => {
      if (!blob) { setMessage('Could not capture the camera frame.'); setPending((count) => count - 1); return }
      cameraCount.current++
      void addVisuals([new File([blob], `camera-frame-${cameraCount.current}.png`, { type: 'image/png' })], 1 / fps)
        .finally(() => setPending((count) => count - 1))
    }, 'image/png')
  }

  function addTrack(kind: 'video' | 'audio') {
    const next = [...tracksRef.current]
    const track = newTrack(kind, next)
    if (kind === 'video') {
      const index = next.findIndex((item) => item.kind === 'audio')
      next.splice(index < 0 ? next.length : index, 0, track)
    } else next.push(track)
    commit(next)
    select(track.id, null)
  }

  function copySelection(range: boolean) {
    if (!selectedClip) return
    try {
      const copied = range ? sliceClip(selectedClip, selectionStart, selectionEnd) : { ...selectedClip }
      setClipboard(copied)
      setMessage(range ? 'Selection copied.' : 'Clip copied.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function removeSelection(range: boolean, cut = false) {
    if (!selectedTrack || !selectedClip) return
    try {
      const from = range ? selectionStart : 0
      const to = range ? selectionEnd : selectedClip.duration
      const copied = cut ? sliceClip(selectedClip, from, to) : null
      const next = deleteRange(selectedTrack, selectedClip.id, from, to)
      commit(tracksRef.current.map((track) => track.id === next.id ? next : track))
      if (copied) setClipboard(copied)
      setSelectedClipId(null)
      setMessage(cut ? 'Selection cut.' : range ? 'Selection deleted.' : 'Clip deleted.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function pasteClip() {
    if (!selectedTrack || !clipboard) return
    try {
      const at = selectedClip ? selectedClip.start + selectedClip.duration : trackEnd(selectedTrack)
      const next = insertClip(selectedTrack, clipboard, at)
      commit(tracksRef.current.map((track) => track.id === next.id ? next : track))
      setMessage('Clip pasted after the selection.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function moveClip(direction: -1 | 1) {
    if (!selectedTrack || !selectedClip) return
    const clips = [...selectedTrack.clips].sort((a, b) => a.start - b.start)
    const index = clips.findIndex((clip) => clip.id === selectedClip.id)
    const other = clips[index + direction]
    if (!other) { setMessage(`The clip is already ${direction < 0 ? 'first' : 'last'} on its track.`); return }
    const first = direction < 0 ? other : selectedClip
    const second = direction < 0 ? selectedClip : other
    const gap = Math.max(0, second.start - first.start - first.duration)
    editTrack(selectedTrack.id, (track) => ({
      ...track,
      clips: track.clips.map((clip) => clip.id === second.id ? { ...clip, start: first.start }
        : clip.id === first.id ? { ...clip, start: first.start + second.duration + gap } : clip),
    }) as Track)
  }

  function moveTrack(direction: -1 | 1) {
    if (!selectedTrack) return
    const next = [...tracksRef.current]
    const index = next.findIndex((track) => track.id === selectedTrack.id)
    let other = index + direction
    while (other >= 0 && other < next.length && next[other].kind !== selectedTrack.kind) other += direction
    if (other < 0 || other >= next.length) { setMessage(`The track is already ${direction < 0 ? 'first' : 'last'} among its type.`); return }
    ;[next[index], next[other]] = [next[other], next[index]]
    commit(next)
    setPage(Math.floor(other / TRACKS_PER_PAGE))
  }

  function moveClipToTrack(targetId: string) {
    if (!selectedClip || !selectedTrack || targetId === selectedTrack.id) return
    try {
      const current = tracksRef.current
      const target = current.find((track) => track.id === targetId)
      if (!target || (target.kind === 'audio') !== (selectedClip.kind === 'audio')) throw new Error('Choose a matching track.')
      if (target.clips.some((clip) => clip.start < selectedClip.start + selectedClip.duration - 1e-8 &&
          clip.start + clip.duration > selectedClip.start + 1e-8)) throw new Error('The destination track already has a clip at this time.')
      const next = current.map((track): Track => {
        if (track.id === selectedTrack.id) {
          if (track.kind === 'video') return { ...track, clips: track.clips.filter((clip) => clip.id !== selectedClip.id) }
          return { ...track, clips: track.clips.filter((clip) => clip.id !== selectedClip.id) }
        }
        if (track.id !== targetId) return track
        if (track.kind === 'video' && selectedClip.kind !== 'audio') return { ...track, clips: [...track.clips, selectedClip] }
        if (track.kind === 'audio' && selectedClip.kind === 'audio') return { ...track, clips: [...track.clips, selectedClip] }
        throw new Error('Choose a matching track.')
      })
      commit(next)
      select(targetId, selectedClip.id)
      setMessage('Clip moved to the selected track.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function changeClipStart(value: number) {
    if (!selectedTrack || !selectedClip) return
    if (!Number.isFinite(value) || value < 0) { setMessage('Clip start must be zero or greater.'); return }
    if (selectedTrack.clips.some((clip) => clip.id !== selectedClip.id &&
        clip.start < value + selectedClip.duration - 1e-8 && clip.start + clip.duration > value + 1e-8)) {
      setMessage('Clips cannot overlap on the same track.'); return
    }
    editClip(selectedTrack.id, selectedClip.id, (clip) => ({ ...clip, start: value }))
  }

  function dragSelection(event: ReactPointerEvent<HTMLButtonElement>, side: 'start' | 'end') {
    if (!selectedClip || !event.currentTarget.parentElement) return
    const bounds = event.currentTarget.parentElement.getBoundingClientRect()
    const raw = Math.max(0, Math.min(selectedClip.duration, (event.clientX - bounds.left) / bounds.width * selectedClip.duration))
    const value = Math.min(selectedClip.duration, Math.round(raw * FPS) / FPS)
    if (side === 'start') setSelectionStart(Math.min(value, selectionEnd))
    else setSelectionEnd(Math.max(value, selectionStart))
  }

  function changeSpeed(speed: number) {
    if (!selectedClip || !selectedTrack || selectedClip.kind === 'image') return
    if (!Number.isFinite(speed) || speed < 0.1 || speed > 8) { setMessage('Choose a speed between 0.1× and 8×.'); return }
    const value = selectedClip.kind === 'audio'
      ? (selectedClip.sourceEnd - selectedClip.sourceStart) / speed
      : selectedClip.duration * selectedClip.speed / speed
    try {
      const updated = resizeClip(selectedTrack, selectedClip.id, value, false)
      commit(tracksRef.current.map((track) => track.id === updated.id ? updated : track))
      if (selectedClip.kind === 'video') editClip(selectedTrack.id, selectedClip.id, (clip) => clip.kind === 'video' ? { ...clip, speed } : clip)
      setSelectionStart(0); setSelectionEnd(value)
    } catch (error) { setMessage(messageOf(error)) }
  }

  function updateSourceRange(which: 'sourceStart' | 'sourceEnd', value: number) {
    if (!selectedClip || !selectedTrack || selectedClip.kind === 'image') return
    const start = which === 'sourceStart' ? value : selectedClip.sourceStart
    const end = which === 'sourceEnd' ? value : selectedClip.sourceEnd
    const maximum = selectedClip.kind === 'video' ? selectedClip.sourceDuration : Infinity
    if (!Number.isFinite(value) || start < 0 || end <= start || end > maximum) {
      setMessage('Choose a valid source range.'); return
    }
    const oldSpan = selectedClip.sourceEnd - selectedClip.sourceStart
    const duration = selectedClip.duration * (end - start) / oldSpan
    if (duration < 1 / FPS) { setMessage('The clip must be at least one frame long.'); return }
    const updated = resizeClip(selectedTrack, selectedClip.id, duration, false)
    commit(tracksRef.current.map((track) => track.id === updated.id ? updated : track))
    editClip(selectedTrack.id, selectedClip.id, (clip) => clip.kind === 'image' ? clip : { ...clip, sourceStart: start, sourceEnd: end })
    setSelectionStart(0); setSelectionEnd(duration)
  }

  async function render() {
    if (!visualCount) return
    setBusy(true); setResult(null); setProgress(0)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const blob = await renderLayeredProject(tracksRef.current, orientation, controller.signal,
        (text, value) => { setMessage(text); setProgress(value) })
      setResult(URL.createObjectURL(blob))
      setMessage('Ready: preview or download your MP4.')
    } catch (error) {
      setMessage(controller.signal.aborted ? 'Render cancelled.' : `Render failed: ${messageOf(error)}`)
    } finally { abortRef.current = null; setBusy(false) }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>, kind: 'visual' | 'audio') {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (kind === 'visual') void addVisuals(files)
    else void addAudio(files)
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (busy || loading || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && selectedClip) { event.preventDefault(); copySelection(false) }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'x' && selectedClip) { event.preventDefault(); removeSelection(false, true) }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v' && clipboard) { event.preventDefault(); pasteClip() }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedClip) { event.preventDefault(); removeSelection(false) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  return <main className="studio">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">F</span><strong>flipframe</strong><span className="badge">STUDIO</span></div>
      <span className="privacy">Your files stay on your device</span>
      <button className="mobile-inspector" type="button" onClick={() => setInspectorOpen(true)}>Inspector</button>
    </header>
    <div className="workspace">
      <section className="main-workspace" aria-label="Editing workspace">
        <div className="viewer">
          <div className="viewer-heading"><span>PREVIEW</span><span>{duration.toFixed(2)} sec</span></div>
          <div className="preview-stage">
            <video ref={cameraRef} autoPlay muted playsInline hidden={!cameraActive} aria-label="Camera preview" />
            {result && !cameraActive ? <video aria-label="Rendered preview" controls playsInline src={result} />
              : !cameraActive && <div className="preview-empty"><span className="preview-icon">▶</span><strong>Your story starts here</strong><small>Add media to the timeline, then render a preview.</small></div>}
          </div>
        </div>
        <div className="timeline">
          <div className="timeline-heading">
            <div><strong>Timeline</strong><span className="timeline-subtitle"> · {duration.toFixed(2)}s</span></div>
            <div className="timeline-tools">
              <label className="zoom-label">Zoom<select aria-label="Timeline zoom" value={pixelsPerSecond}
                onChange={(event) => setPixelsPerSecond(Number(event.target.value))}>
                {zoomLevels.map((zoom) => <option key={zoom} value={zoom}>{zoom / 80}×</option>)}
              </select></label>
              <button type="button" disabled={busy || loading || !selectedClip} onClick={() => copySelection(false)}>Copy clip</button>
              <button type="button" disabled={busy || loading || !clipboard || !selectedTrack} onClick={pasteClip}>Paste clip</button>
              <button type="button" disabled={busy || loading || !selectedClip} onClick={() => removeSelection(false)}>Delete clip</button>
            </div>
          </div>
          <div className="timeline-scroll" aria-label="Timeline tracks">
            <div className="timeline-content" style={{ width: Math.max(640, 130 + (Math.ceil(duration) + 2) * pixelsPerSecond) }}>
              <div className="ruler"><span className="track-label-spacer" />{Array.from({ length: Math.max(7, Math.ceil(duration / tickStep) + 3) }, (_, index) =>
                <span key={index} style={{ left: 130 + index * tickStep * pixelsPerSecond }}>{index * tickStep}s</span>)}</div>
              {tracks.slice(page * TRACKS_PER_PAGE, (page + 1) * TRACKS_PER_PAGE).map((track) =>
                <div key={track.id} className={`track-row ${selectedTrackId === track.id ? 'track-selected' : ''}`}>
                  <button type="button" className="track-name" onClick={() => select(track.id, null)} aria-label={`Select track ${track.name}`}>
                    <span>{track.kind === 'video' ? '▣' : '♫'}</span><strong>{track.name}</strong><small>{track.kind}</small>
                  </button>
                  <div className={`track-lane ${track.kind}`} style={{ backgroundSize: `${pixelsPerSecond}px 100%` }} onClick={() => select(track.id, null)}>
                    {track.clips.map((clip) => <div key={clip.id} className={`timeline-clip ${selectedClipId === clip.id ? 'selected' : ''}`}
                      style={{ left: clip.start * pixelsPerSecond, width: clip.duration * pixelsPerSecond }}>
                      <button type="button" className="clip-select" aria-label={`Select clip ${clip.file.name}`}
                        onClick={(event) => { event.stopPropagation(); select(track.id, clip.id) }}>
                        {clip.kind !== 'audio' && <ClipThumbnail clip={clip} />}
                        <span className="clip-kind">{clip.kind === 'audio' ? '♫' : clip.kind === 'image' ? '▧' : '▶'}</span>
                        <strong>{clip.file.name}</strong><small>{clip.duration.toFixed(2)}s</small>
                      </button>
                      <button type="button" className="clip-resize" aria-label={`Resize clip ${clip.file.name}`}
                        onPointerDown={(event) => onResizeStart(event, track, clip)} onPointerMove={onResizeMove}
                        onPointerUp={() => { dragRef.current = null }} onPointerCancel={() => { dragRef.current = null }}
                        onKeyDown={(event) => {
                          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                            event.preventDefault()
                            resize(track.id, clip.id, clip.duration + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 0.5 : 1 / FPS))
                          }
                        }}><span /></button>
                    </div>)}
                  </div>
                </div>)}
            </div>
          </div>
          <div className="track-footer">
            <div className="track-add">
              <button type="button" disabled={busy || loading} onClick={() => addTrack('video')}>+ Video track</button>
              <button type="button" disabled={busy || loading} onClick={() => addTrack('audio')}>+ Audio track</button>
            </div>
            <div className="track-pages">
              <button type="button" aria-label="Previous tracks" disabled={page === 0} onClick={() => setPage(page - 1)}>↑</button>
              <span>{page + 1}/{pageCount}</span>
              <button type="button" aria-label="Next tracks" disabled={page >= pageCount - 1} onClick={() => setPage(page + 1)}>↓</button>
            </div>
          </div>
        </div>
      </section>
      <aside className={`inspector ${inspectorOpen ? 'inspector-open' : ''}`} aria-label="Inspector">
        <div className="inspector-heading"><div><small>EDIT YOUR PROJECT</small><h2>Inspector</h2></div>
          <button type="button" className="close-inspector" onClick={() => setInspectorOpen(false)} aria-label="Close inspector">×</button></div>
        <fieldset className="inspector-content" disabled={busy || loading}>
          <section className="inspector-section">
            <h3>Add media</h3>
            <div className="add-media">
              <label className="upload-button">+ Video / photo<input type="file" aria-label="Add videos or photos" accept="image/*,video/*" multiple disabled={busy || loading}
                onChange={(event) => handleFileChange(event, 'visual')} /></label>
              <label className="upload-button">+ Audio<input type="file" aria-label="Add audio" accept="audio/*" multiple disabled={busy || loading}
                onChange={(event) => handleFileChange(event, 'audio')} /></label>
            </div>
            <p className="hint">Media is added to the selected matching track. Video audio is added to an independent audio track.</p>
            {cameraActive && <video ref={inspectorCameraRef} className="camera-inspector-preview" autoPlay muted playsInline aria-label="Inspector camera preview" />}
            <div className="camera-actions">
              {cameraActive
                ? <><button type="button" disabled={busy || loading} onClick={capture}>Capture frame</button><button type="button" onClick={stopCamera}>Close camera</button></>
                : <button type="button" disabled={busy || loading || cameraStarting} onClick={startCamera}>{cameraStarting ? 'Opening camera...' : 'Open camera'}</button>}
            </div>
            <label>Stop-motion frames per second<input type="number" min="1" max="30" step="1" value={fps} disabled={busy || loading}
              onChange={(event) => setFps(Number(event.target.value))} /></label>
            <button type="button" disabled={busy || loading || !Number.isInteger(fps) || fps < 1 || fps > 30 ||
              !tracks.some((track) => track.kind === 'video' && track.clips.some((clip) => clip.kind === 'image'))}
              onClick={() => {
                commit(tracksRef.current.map((track) => {
                  if (track.kind !== 'video') return track
                  let next: Track = track
                  for (const clip of track.clips) if (clip.kind === 'image') next = resizeClip(next, clip.id, 1 / fps)
                  return next
                }))
                if (selectedClip) select(selectedTrackId, selectedClip.id, false)
                setPixelsPerSecond((current) => Math.max(current, zoomLevels.find((zoom) => zoom / fps >= 48) ?? 1920))
                setMessage('Applied stop-motion timing to all images.')
              }}>Apply to all images</button>
          </section>
          {selectedTrack && <section className="inspector-section">
            <div className="section-title"><h3>{selectedTrack.name}</h3><span>{selectedTrack.kind} track</span></div>
            <p className="hint">{selectedTrack.kind === 'video' ? 'Tracks higher in the list appear on top.' : 'Audio tracks play simultaneously.'}</p>
            {selectedTrack.kind === 'video' ? <>
              <label>Opacity: {Math.round(selectedTrack.opacity * 100)}%<input type="range" min="0" max="100" value={selectedTrack.opacity * 100}
                onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'video' ? { ...track, opacity: Number(event.target.value) / 100 } : track)} /></label>
              <label>Size: {Math.round(selectedTrack.scale * 100)}%<input type="range" min="10" max="200" value={selectedTrack.scale * 100}
                onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'video' ? { ...track, scale: Number(event.target.value) / 100 } : track)} /></label>
              <div className="field-pair">{(['x', 'y'] as const).map((key) => <label key={key}>{key === 'x' ? 'Horizontal' : 'Vertical'} offset (%)<input type="number" value={selectedTrack[key]}
                onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'video' ? { ...track, [key]: Number(event.target.value) } : track)} /></label>)}</div>
            </> : <label>Track volume: {Math.round(selectedTrack.volume * 100)}%<input type="range" min="0" max="100" value={selectedTrack.volume * 100}
              onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'audio' ? { ...track, volume: Number(event.target.value) / 100 } : track)} /></label>}
            <div className="edit-buttons"><button type="button" onClick={() => moveTrack(-1)}>Move track up</button>
              <button type="button" onClick={() => moveTrack(1)}>Move track down</button></div>
            <button type="button" disabled={busy || loading || (selectedTrack.kind === 'video' && tracks.filter((track) => track.kind === 'video').length === 1)}
              onClick={() => {
                const next = tracksRef.current.filter((track) => track.id !== selectedTrack.id)
                commit(next)
                select(next[0].id, null)
              }}>Delete track</button>
          </section>}
          {selectedClip && selectedTrack && <section className="inspector-section">
            <div className="section-title"><h3>Segment editor</h3><span>{selectedClip.kind}</span></div>
            <strong className="clip-filename">{selectedClip.file.name}</strong>
            <SourcePreview clip={selectedClip} />
            <p className="hint">Source preview is unprocessed; render the project to preview edits.</p>
            <div className="field-pair">
              <label>Clip start (seconds)<input type="number" min="0" step="0.01" value={Number(selectedClip.start.toFixed(3))}
                onChange={(event) => changeClipStart(Number(event.target.value))} /></label>
              <label>Clip duration (seconds)<input type="number" min={1 / FPS} step="0.01" value={Number(selectedClip.duration.toFixed(3))}
                onChange={(event) => resize(selectedTrack.id, selectedClip.id, Number(event.target.value))} /></label>
            </div>
            <label>Move clip to track<select aria-label="Move clip to track" value={selectedTrack.id} onChange={(event) => moveClipToTrack(event.target.value)}>
              {tracks.filter((track) => (track.kind === 'audio') === (selectedClip.kind === 'audio'))
                .map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}
            </select></label>
            {selectedClip.kind !== 'image' && <>
              <div className="field-pair">
                <label>Source start (seconds)<input type="number" min="0" step="0.01" value={Number(selectedClip.sourceStart.toFixed(3))}
                  onChange={(event) => updateSourceRange('sourceStart', Number(event.target.value))} /></label>
                <label>Source end (seconds)<input type="number" min="0" step="0.01" value={Number(selectedClip.sourceEnd.toFixed(3))}
                  onChange={(event) => updateSourceRange('sourceEnd', Number(event.target.value))} /></label>
              </div>
              <label>Speed (×)<input type="number" min="0.1" max="8" step="0.1"
                value={Number((selectedClip.kind === 'audio' ? (selectedClip.sourceEnd - selectedClip.sourceStart) / selectedClip.duration : selectedClip.speed).toFixed(2))}
                onChange={(event) => changeSpeed(Number(event.target.value))} /></label>
            </>}
            {selectedClip.kind === 'audio' ? <label>Pitch (semitones)<input type="number" min="-24" max="24" step="1" value={selectedClip.pitch}
              onChange={(event) => editClip(selectedTrack.id, selectedClip.id, (clip) => clip.kind === 'audio' ? { ...clip, pitch: Number(event.target.value) } : clip)} /></label>
              : <details open><summary>Crop rectangle</summary><div className="field-pair">
                {([['x', 'Crop left (%)'], ['y', 'Crop top (%)'], ['width', 'Crop width (%)'], ['height', 'Crop height (%)']] as [keyof Crop, string][]).map(([key, label]) =>
                  <label key={key}>{label}<input type="number" min="0" max="100" step="1" value={selectedClip.crop[key]}
                    onChange={(event) => editClip(selectedTrack.id, selectedClip.id, (clip) => clip.kind === 'audio' ? clip : { ...clip, crop: { ...clip.crop, [key]: Number(event.target.value) } })} /></label>)}
              </div></details>}
            <div className="range-editor">
              <h4>Time selection</h4>
              <div className="range-strip"><span style={{ left: `${selectionStart / selectedClip.duration * 100}%`,
                width: `${Math.max(0, selectionEnd - selectionStart) / selectedClip.duration * 100}%` }} />
                {(['start', 'end'] as const).map((side) => <button key={side} type="button" className="range-handle"
                  aria-label={`Drag selection ${side} handle`}
                  style={{ left: `${(side === 'start' ? selectionStart : selectionEnd) / selectedClip.duration * 100}%` }}
                  onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragSelection(event, side) }}
                  onPointerMove={(event) => { if (event.buttons) dragSelection(event, side) }} />)}
              </div>
              <label>Drag selection start<input type="range" min="0" max={selectedClip.duration} step={1 / FPS} value={selectionStart}
                onChange={(event) => setSelectionStart(Math.min(Number(event.target.value), selectionEnd))} /></label>
              <label>Drag selection end<input type="range" min="0" max={selectedClip.duration} step={1 / FPS} value={selectionEnd}
                onChange={(event) => setSelectionEnd(Math.max(Number(event.target.value), selectionStart))} /></label>
              <div className="field-pair">
                <label>Selection start (seconds)<input type="number" min="0" max={selectedClip.duration} step="0.01" value={Number(selectionStart.toFixed(3))}
                  onChange={(event) => setSelectionStart(Number(event.target.value))} /></label>
                <label>Selection end (seconds)<input type="number" min="0" max={selectedClip.duration} step="0.01" value={Number(selectionEnd.toFixed(3))}
                  onChange={(event) => setSelectionEnd(Number(event.target.value))} /></label>
              </div>
              <div className="edit-buttons"><button type="button" onClick={() => copySelection(true)}>Copy selection</button>
                <button type="button" onClick={() => removeSelection(true, true)}>Cut selection</button>
                <button type="button" onClick={() => removeSelection(true)}>Delete selection</button>
                <button type="button" disabled={!clipboard} onClick={pasteClip}>Paste selection</button></div>
              <p className="hint">Paste inserts after the selected clip and shifts later clips on that track.</p>
            </div>
            <div className="edit-buttons"><button type="button" onClick={() => moveClip(-1)}>Move earlier</button>
              <button type="button" onClick={() => moveClip(1)}>Move later</button></div>
          </section>}
          {!selectedClip && <p className="inspector-empty">Select a clip to edit its range, crop, speed, or pitch.</p>}
          <p className="hint notice-link"><a href={`${import.meta.env.BASE_URL}third-party-notices.html`} target="_blank" rel="noreferrer">Third-party notices</a></p>
        </fieldset>
      </aside>
    </div>
    <footer className="export-bar">
      <div className="export-info"><strong>{duration.toFixed(2)} sec</strong><span>MP4 · H.264</span></div>
      <label className="format-label">Format<select aria-label="Format" disabled={busy || loading} value={orientation}
        onChange={(event) => { setOrientation(event.target.value === 'portrait' ? 'portrait' : 'landscape'); setResult(null) }}>
        <option value="landscape">Landscape</option><option value="portrait">Portrait</option>
      </select></label>
      <div className="export-actions">
        {busy && <><progress max="1" value={progress} /><button type="button" onClick={() => abortRef.current?.abort()}>Cancel render</button></>}
        {result && <a className="download" href={result} download="flipframe.mp4">Download MP4 ↓</a>}
        <button type="button" className="primary" disabled={!visualCount || busy || loading} onClick={render}>Render preview</button>
      </div>
      <p role="status" aria-live="polite" className="status">{message}</p>
    </footer>
  </main>
}

export default Studio
