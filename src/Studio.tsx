import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, PointerEvent as ReactPointerEvent } from 'react'
import { inspectMedia, inspectMusic, inspectVideoAudio } from './media'
import { renderLayeredProject } from './layeredRender'
import { addVideoClip, deleteRange, exportDimensions, insertClip, moveTimelineClip, projectDuration, resizeClip, sliceClip } from './project'
import type { AudioClip, AudioTrack, Clip, Track, VideoTrack, VisualClip } from './project'
import { FPS } from './timeline'
import { applySegmentDraft, draftFromClip, updateDraft } from './segmentDraft'
import type { SegmentDraft } from './segmentDraft'
import VisualEditor from './VisualEditor'
import BufferedNumber from './BufferedNumber'
import GroupEditor from './GroupEditor'
import { copyGroup, deleteGroup, pasteGroup } from './groupEdit'
import type { GroupClipboard } from './groupEdit'
import './App.css'

const PIXELS_PER_SECOND = 80
const zoomLevels = [40, 80, 160, 320, 640, 1280, 1920]
const initialTracks: Track[] = [
  { id: 'video-1', kind: 'video', audioTrackId: 'audio-1', name: 'Video 1', clips: [], opacity: 1, scale: 1, x: 0, y: 0 },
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

function SourcePreview({ clip }: { clip: AudioClip }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(clip.file)
    if (audioRef.current) audioRef.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [clip.file])
  return <audio ref={audioRef} controls aria-label={`Source preview: ${clip.file.name}`} />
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
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([])
  const [multiSelecting, setMultiSelecting] = useState(false)
  const [selectionStart, setSelectionStart] = useState(0)
  const [selectionEnd, setSelectionEnd] = useState(0)
  const [clipboard, setClipboard] = useState<Clip | null>(null)
  const [groupClipboard, setGroupClipboard] = useState<GroupClipboard | null>(null)
  const [pixelsPerSecond, setPixelsPerSecond] = useState(PIXELS_PER_SECOND)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape')
  const orientationInitialized = useRef(false)
  const [draft, setDraft] = useState<SegmentDraft | null>(null)
  const [draftDirty, setDraftDirty] = useState(false)
  const [fps, setFps] = useState(12)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<string | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraStarting, setCameraStarting] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordStarting, setRecordStarting] = useState(false)
  const cameraRef = useRef<HTMLVideoElement>(null)
  const inspectorCameraRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const cameraRequestRef = useRef(0)
  const cameraCount = useRef(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const microphoneRef = useRef<MediaStream | null>(null)
  const recordRequestRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const dragRef = useRef<{ trackId: string; clipId: string; x: number; duration: number } | null>(null)
  const timelineRef = useRef<HTMLDivElement>(null)
  const moveRef = useRef<{
    trackId: string; clipId: string; x: number; y: number; start: number; scrollLeft: number; active: boolean
  } | null>(null)
  const [movePreview, setMovePreview] = useState<{ clipId: string; trackId: string; start: number } | null>(null)
  const longPressRef = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null)
  const suppressClickRef = useRef<string | null>(null)

  const selectedTrack = tracks.find((track) => track.id === selectedTrackId)
  const selectedClip = selectedTrack?.clips.find((clip) => clip.id === selectedClipId)
  const movingClip = movePreview ? tracks.flatMap<Clip>((track) => track.clips).find((clip) => clip.id === movePreview.clipId) : null
  const selectedEntries = tracks.flatMap((track) => track.clips
    .filter((clip) => selectedClipIds.includes(clip.id)).map((clip) => ({ trackId: track.id, clip })))
  const isGroup = selectedEntries.length > 1
  const hasClipboard = !!clipboard || !!groupClipboard
  const loading = pending > 0
  const duration = projectDuration(tracks)
  const visualCount = tracks.reduce((count, track) => count + (track.kind === 'video' ? track.clips.length : 0), 0)
  const tickStep = Math.max(1, Math.ceil(duration / 200))
  const frame = visualCount ? exportDimensions(tracks, orientation) : { width: 16, height: 9 }
  let draftError = ''
  if (draft && selectedTrack && selectedClip) {
    try { applySegmentDraft(selectedTrack, selectedClip, draft) } catch (error) { draftError = messageOf(error) }
  }

  useEffect(() => () => {
    cameraRequestRef.current++
    recordRequestRef.current++
    if (longPressRef.current) clearTimeout(longPressRef.current.timer)
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null
      recorder.onstop = null
      recorder.stop()
    }
    microphoneRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current?.getTracks().forEach((track) => track.stop())
    abortRef.current?.abort()
  }, [])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result) }, [result])
  useEffect(() => {
    const row = timelineRef.current?.querySelector<HTMLElement>(`[data-track-id="${selectedTrackId}"]`)
    const scroll = timelineRef.current
    if (!row || !scroll) return
    const bounds = row.getBoundingClientRect()
    const viewport = scroll.getBoundingClientRect()
    if (bounds.top < viewport.top) scroll.scrollTop += bounds.top - viewport.top
    else if (bounds.bottom > viewport.bottom) scroll.scrollTop += bounds.bottom - viewport.bottom
  }, [selectedTrackId, tracks.length])
  useEffect(() => {
    const video = inspectorCameraRef.current
    if (cameraActive && video) video.srcObject = streamRef.current
    return () => { if (video) video.srcObject = null }
  }, [cameraActive])
  function commit(next: Track[]) {
    tracksRef.current = next
    setTracks(next)
    if (!draftDirty) {
      const clip = next.find((track) => track.id === selectedTrackId)?.clips.find((item) => item.id === selectedClipId)
      setDraft(clip ? draftFromClip(clip) : null)
    }
    setResult(null)
  }

  function select(trackId: string, clipId: string | null, open = true) {
    if (draftDirty && (isGroup || trackId !== selectedTrackId || clipId !== selectedClipId)) {
      setMessage('Save or discard segment changes before selecting another clip.')
      return
    }
    setSelectedTrackId(trackId)
    setSelectedClipId(clipId)
    setSelectedClipIds(clipId ? [clipId] : [])
    setMultiSelecting(false)
    const clip = tracksRef.current.find((track) => track.id === trackId)?.clips.find((item) => item.id === clipId)
    if (!draftDirty) setDraft(clip ? draftFromClip(clip) : null)
    setSelectionStart(0)
    setSelectionEnd(clip?.duration ?? 0)
    if (open) setInspectorOpen(true)
  }

  function toggleClip(trackId: string, clipId: string, keepExisting = false) {
    if (draftDirty) {
      setMessage('Save or discard segment changes before changing the selection.')
      return
    }
    const alreadySelected = selectedClipIds.includes(clipId)
    const next = alreadySelected && !keepExisting
      ? selectedClipIds.filter((id) => id !== clipId)
      : alreadySelected ? selectedClipIds : [...selectedClipIds, clipId]
    setSelectedClipIds(next)
    const primaryId = next.includes(clipId) ? clipId : next.at(-1) ?? null
    const primaryTrack = tracksRef.current.find((track) => track.clips.some((clip) => clip.id === primaryId))
    setSelectedTrackId(primaryTrack?.id ?? trackId)
    setSelectedClipId(primaryId)
    const clip = primaryTrack?.clips.find((item) => item.id === primaryId)
    setDraft(clip ? draftFromClip(clip) : null)
    setSelectionStart(0); setSelectionEnd(clip?.duration ?? 0)
  }

  function cancelLongPress() {
    if (longPressRef.current) clearTimeout(longPressRef.current.timer)
    longPressRef.current = null
  }

  function startLongPress(event: ReactPointerEvent<HTMLButtonElement>, trackId: string, clipId: string) {
    if (event.pointerType !== 'touch' || busy || loading || draftDirty) return
    cancelLongPress()
    const { clientX: x, clientY: y } = event
    const timer = setTimeout(() => {
      longPressRef.current = null
      suppressClickRef.current = clipId
      toggleClip(trackId, clipId, true)
      setMultiSelecting(true)
      setInspectorOpen(false)
      setMessage('Tap clips to select them, then choose Edit selected.')
    }, 500)
    longPressRef.current = { timer, x, y }
  }

  function editTrack(trackId: string, update: (track: Track) => Track) {
    try {
      const current = tracksRef.current
      if (!current.some((track) => track.id === trackId)) throw new Error('The selected track no longer exists.')
      commit(current.map((track) => track.id === trackId ? update(track) : track))
    } catch (error) { setMessage(messageOf(error)) }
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
    if (busy || loading || draftDirty) return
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

  function startMove(event: ReactPointerEvent<HTMLButtonElement>, track: Track, clip: Clip) {
    suppressClickRef.current = null
    startLongPress(event, track.id, clip.id)
    if (event.button !== 0 || busy || loading || draftDirty || multiSelecting || event.shiftKey || event.ctrlKey || event.metaKey) return
    event.currentTarget.setPointerCapture(event.pointerId)
    moveRef.current = { trackId: track.id, clipId: clip.id, x: event.clientX, y: event.clientY,
      start: clip.start, scrollLeft: timelineRef.current?.scrollLeft ?? 0, active: false }
  }

  function updateMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = moveRef.current
    if (!drag || multiSelecting) return
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 10) return
    cancelLongPress()
    drag.active = true
    suppressClickRef.current = drag.clipId
    const scroll = timelineRef.current
    if (scroll) {
      const bounds = scroll.getBoundingClientRect()
      if (event.clientY < bounds.top + 24) scroll.scrollTop -= 12
      else if (event.clientY > bounds.bottom - 24) scroll.scrollTop += 12
      if (event.clientX < bounds.left + 150) scroll.scrollLeft -= 12
      else if (event.clientX > bounds.right - 24) scroll.scrollLeft += 12
    }
    const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.track-lane')
    const trackId = lane?.closest<HTMLElement>('[data-track-id]')?.dataset.trackId ?? ''
    const delta = event.clientX - drag.x + (scroll?.scrollLeft ?? 0) - drag.scrollLeft
    setMovePreview({ clipId: drag.clipId, trackId, start: Math.max(0, Math.round((drag.start + delta / pixelsPerSecond) * FPS) / FPS) })
  }

  function finishMove(cancel = false) {
    cancelLongPress()
    const drag = moveRef.current
    moveRef.current = null
    setMovePreview(null)
    if (cancel || !drag?.active || !movePreview) return
    try {
      if (!movePreview.trackId) throw new Error('Drop the clip inside a matching track.')
      const next = moveTimelineClip(tracksRef.current, drag.trackId, drag.clipId, movePreview.trackId, movePreview.start)
      commit(next)
      select(movePreview.trackId, drag.clipId, false)
      setMessage('Clip moved.')
    } catch (error) { setMessage(messageOf(error)) }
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
          let sound: AudioClip | null = null
          if (audio) {
            const audioStart = start + Math.max(0, audio.offset)
            const sourceStart = Math.max(0, -audio.offset)
            const sourceEnd = Math.min(audio.duration, clip.duration - audio.offset)
            const audioDuration = sourceEnd - sourceStart
            if (audioDuration < 1 / FPS) throw new Error(`${file.name}: audio is too short to place on the timeline.`)
            sound = { id: crypto.randomUUID(), kind: 'audio', file, start: audioStart,
              duration: audioDuration, sourceStart, sourceEnd, sourceDuration: audio.duration, pitch: 0 }
          }
          const next = addVideoClip(current, target.id, clip, sound, () => {
            const created = newTrack('audio', current)
            if (created.kind !== 'audio') throw new Error('Could not create an audio track.')
            return created
          })
          commit(next)
          if (!orientationInitialized.current) {
            orientationInitialized.current = true
            setOrientation(item.height > item.width ? 'portrait' : 'landscape')
          }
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
            duration: info.duration, sourceStart: 0, sourceEnd: info.duration, sourceDuration: info.duration, pitch: 0 }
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
    recordRequestRef.current++
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    else {
      microphoneRef.current?.getTracks().forEach((track) => track.stop())
      microphoneRef.current = null
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (cameraRef.current) cameraRef.current.srcObject = null
    if (inspectorCameraRef.current) inspectorCameraRef.current.srcObject = null
    setCameraActive(false)
    setCameraStarting(false)
    setRecordStarting(false)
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

  async function startRecording(withAudio: boolean) {
    const camera = streamRef.current
    const request = ++recordRequestRef.current
    if (!camera || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessage('Video recording is not supported by this browser.')
      return
    }
    setRecordStarting(true)
    try {
      const microphone = withAudio ? await navigator.mediaDevices.getUserMedia({ audio: true }) : null
      if (request !== recordRequestRef.current || streamRef.current !== camera) {
        microphone?.getTracks().forEach((track) => track.stop())
        return
      }
      microphoneRef.current = microphone
      const combined = new MediaStream([...camera.getVideoTracks(), ...(microphone?.getAudioTracks() ?? [])])
      const type = (withAudio ? ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'])
        .find((candidate) => MediaRecorder.isTypeSupported(candidate))
      const recorder = type ? new MediaRecorder(combined, { mimeType: type }) : new MediaRecorder(combined)
      const chunks: Blob[] = []
      let failed = false
      recorderRef.current = recorder
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => { failed = true; setMessage('Video recording failed. Try another browser or device.') }
      recorder.onstop = () => {
        microphone?.getTracks().forEach((track) => track.stop())
        if (microphoneRef.current === microphone) microphoneRef.current = null
        if (recorderRef.current === recorder) recorderRef.current = null
        setRecording(false)
        if (failed) return
        const mime = recorder.mimeType.split(';')[0]
        if (!chunks.length || !mime.startsWith('video/')) { setMessage('The camera did not produce a video.'); return }
        cameraCount.current++
        const extension = mime === 'video/mp4' ? 'mp4' : 'webm'
        void addVisuals([new File(chunks, `camera-video-${cameraCount.current}.${extension}`, { type: mime })], 3, selectedTrackId)
      }
      recorder.start()
      setRecording(true)
      setMessage(withAudio ? 'Recording video and microphone audio.' : 'Recording silent video.')
    } catch (error) {
      recorderRef.current = null
      microphoneRef.current?.getTracks().forEach((track) => track.stop())
      microphoneRef.current = null
      setMessage(`Video recording could not start: ${messageOf(error)}`)
    } finally { if (request === recordRequestRef.current) setRecordStarting(false) }
  }

  function addTrack(kind: 'video' | 'audio') {
    const next = [...tracksRef.current]
    const track = newTrack(kind, next)
    if (kind === 'video') next.unshift(track)
    else next.push(track)
    commit(next)
    select(track.id, null)
  }

  function copySelection(range: boolean) {
    if (!selectedClip) return
    try {
      if (isGroup) {
        setGroupClipboard(copyGroup(tracksRef.current, selectedClipIds))
        setClipboard(null)
        setMessage('Clips copied.')
        return
      }
      const copied = range ? sliceClip(selectedClip, selectionStart, selectionEnd) : { ...selectedClip }
      setClipboard(copied)
      setGroupClipboard(null)
      setMessage(range ? 'Selection copied.' : 'Clip copied.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function removeSelection(range: boolean, cut = false) {
    if (!selectedTrack || !selectedClip) return
    try {
      if (isGroup) {
        const copied = cut ? copyGroup(tracksRef.current, selectedClipIds) : null
        const next = deleteGroup(tracksRef.current, selectedClipIds)
        commit(next)
        if (copied) { setGroupClipboard(copied); setClipboard(null) }
        setSelectedClipId(null); setSelectedClipIds([]); setMultiSelecting(false)
        setMessage(cut ? 'Clips cut.' : 'Clips deleted.')
        return
      }
      const from = range ? selectionStart : 0
      const to = range ? selectionEnd : selectedClip.duration
      const copied = cut ? sliceClip(selectedClip, from, to) : null
      const next = deleteRange(selectedTrack, selectedClip.id, from, to)
      commit(tracksRef.current.map((track) => track.id === next.id ? next : track))
      if (copied) { setClipboard(copied); setGroupClipboard(null) }
      setSelectedClipId(null)
      setSelectedClipIds([])
      setMessage(cut ? 'Selection cut.' : range ? 'Selection deleted.' : 'Clip deleted.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function pasteClip() {
    try {
      if (groupClipboard) {
        const at = selectedEntries.length
          ? Math.max(...selectedEntries.map(({ clip }) => clip.start + clip.duration))
          : projectDuration(tracksRef.current)
        commit(pasteGroup(tracksRef.current, groupClipboard, at))
        setMessage('Clips pasted on their original tracks.')
        return
      }
      if (!selectedTrack || !clipboard) return
      const at = selectedClip ? selectedClip.start + selectedClip.duration : trackEnd(selectedTrack)
      const next = insertClip(selectedTrack, clipboard, at)
      commit(tracksRef.current.map((track) => track.id === next.id ? next : track))
      setMessage('Clip pasted after the selection.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function copyGroupRange(range: { start: number; end: number }) {
    try {
      setGroupClipboard(copyGroup(tracksRef.current, selectedClipIds, range))
      setClipboard(null)
      setMessage('Selection copied from all selected clips.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function removeGroupRange(range: { start: number; end: number }, cut: boolean) {
    try {
      const copied = cut ? copyGroup(tracksRef.current, selectedClipIds, range) : null
      const next = deleteGroup(tracksRef.current, selectedClipIds, range)
      commit(next)
      if (copied) { setGroupClipboard(copied); setClipboard(null) }
      setSelectedClipId(null); setSelectedClipIds([]); setMultiSelecting(false)
      setMessage(cut ? 'Selection cut from all selected clips.' : 'Selection deleted from all selected clips.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function moveGroupToTrack(targetId: string) {
    try {
      const current = tracksRef.current
      const target = current.find((track) => track.id === targetId)
      if (!target || selectedEntries.some(({ clip }) => (clip.kind === 'audio') !== (target.kind === 'audio'))) {
        throw new Error('Choose a matching track for all selected clips.')
      }
      const wanted = new Set(selectedClipIds)
      const next = current.map((track): Track => {
        if (track.kind === 'video') {
          const clips = track.clips.filter((clip) => !wanted.has(clip.id))
          if (track.id === targetId) {
            for (const { clip } of selectedEntries) {
              if (clip.kind === 'audio') throw new Error('Choose a matching track.')
              clips.push(clip)
            }
          }
          return { ...track, clips: clips.sort((a, b) => a.start - b.start) }
        }
        const clips = track.clips.filter((clip) => !wanted.has(clip.id))
        if (track.id === targetId) {
          for (const { clip } of selectedEntries) {
            if (clip.kind !== 'audio') throw new Error('Choose a matching track.')
            clips.push(clip)
          }
        }
        return { ...track, clips: clips.sort((a, b) => a.start - b.start) }
      })
      const destination = next.find((track) => track.id === targetId)
      if (!destination || destination.clips.some((clip, index, clips) =>
        index > 0 && clips[index - 1].start + clips[index - 1].duration > clip.start + 1e-8)) {
        throw new Error('Clips cannot overlap on the destination track.')
      }
      commit(next)
      setSelectedTrackId(targetId)
      setMessage('Selected clips moved to the track.')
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
  }

  function moveClipToTrack(targetId: string) {
    if (!selectedClip || !selectedTrack || targetId === selectedTrack.id) return
    try {
      const next = moveTimelineClip(tracksRef.current, selectedTrack.id, selectedClip.id, targetId, selectedClip.start)
      commit(next)
      select(targetId, selectedClip.id)
      setMessage('Clip moved to the selected track.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  function dragSelection(event: ReactPointerEvent<HTMLButtonElement>, side: 'start' | 'end') {
    if (!selectedClip || !event.currentTarget.parentElement) return
    const bounds = event.currentTarget.parentElement.getBoundingClientRect()
    const raw = Math.max(0, Math.min(selectedClip.duration, (event.clientX - bounds.left) / bounds.width * selectedClip.duration))
    const value = Math.min(selectedClip.duration, Math.round(raw * FPS) / FPS)
    if (side === 'start') setSelectionStart(Math.min(value, selectionEnd))
    else setSelectionEnd(Math.max(value, selectionStart))
  }

  function saveSegment() {
    if (!draft || !selectedClip || !selectedTrack) return
    try {
      const updated = applySegmentDraft(selectedTrack, selectedClip, draft)
      commit(tracksRef.current.map((track) => track.id === updated.id ? updated : track))
      const saved = updated.clips.find((clip) => clip.id === selectedClip.id)
      setSelectionStart(0); setSelectionEnd(saved?.duration ?? selectedClip.duration)
      if (saved) setDraft(draftFromClip(saved))
      setDraftDirty(false)
      setMessage('Segment changes saved.')
    } catch (error) { setMessage(messageOf(error)) }
  }

  async function render() {
    if (!visualCount) return
    stopCamera()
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
      if (busy || loading || draftDirty || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && selectedClip) { event.preventDefault(); copySelection(false) }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'x' && selectedClip) { event.preventDefault(); removeSelection(false, true) }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v' && hasClipboard) { event.preventDefault(); pasteClip() }
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedClip) { event.preventDefault(); removeSelection(false) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  return <main className="studio">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">F</span><strong>flipframe</strong><span className="badge">STUDIO</span></div>
      <span className="privacy">Your files stay on your device</span>
      <button className="mobile-inspector" type="button" onClick={() => { setMultiSelecting(false); setInspectorOpen(true) }}>Inspector</button>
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
              <button type="button" disabled={busy || loading || draftDirty || !selectedClip} onClick={() => copySelection(false)}>Copy clip</button>
              <button type="button" disabled={busy || loading || draftDirty || !hasClipboard || (!groupClipboard && !selectedTrack)} onClick={pasteClip}>Paste clip</button>
              <button type="button" disabled={busy || loading || draftDirty || !selectedClip} onClick={() => removeSelection(false)}>Delete clip</button>
            </div>
          </div>
          <div ref={timelineRef} className="timeline-scroll" aria-label="Timeline tracks" tabIndex={0}>
            <div className="timeline-content" style={{ width: Math.max(640, 130 + (Math.ceil(duration) + 2) * pixelsPerSecond) }}>
              <div className="ruler"><span className="track-label-spacer" />{Array.from({ length: Math.max(7, Math.ceil(duration / tickStep) + 3) }, (_, index) =>
                <span key={index} style={{ left: 130 + index * tickStep * pixelsPerSecond }}>{index * tickStep}s</span>)}</div>
              {tracks.map((track) =>
                <div key={track.id} data-track-id={track.id} className={`track-row ${selectedTrackId === track.id ? 'track-selected' : ''}`}>
                  <button type="button" className="track-name" onClick={() => { if (!multiSelecting) select(track.id, null) }} aria-label={`Select track ${track.name}`}>
                    <span>{track.kind === 'video' ? '▣' : '♫'}</span><strong>{track.name}</strong><small>{track.kind}</small>
                  </button>
                  <div className={`track-lane ${track.kind}`} style={{ backgroundSize: `${pixelsPerSecond}px 100%` }} onClick={() => { if (!multiSelecting) select(track.id, null) }}>
                    {track.clips.map((clip) => <div key={clip.id} className={`timeline-clip ${selectedClipIds.includes(clip.id) ? 'selected' : ''} ${movePreview?.clipId === clip.id ? 'moving' : ''}`}
                      style={{ left: clip.start * pixelsPerSecond, width: clip.duration * pixelsPerSecond }}>
                      <button type="button" className="clip-select" aria-label={`Select clip ${clip.file.name}`} aria-pressed={selectedClipIds.includes(clip.id)}
                        onPointerDown={(event) => startMove(event, track, clip)}
                        onPointerMove={updateMove}
                        onPointerUp={() => finishMove()} onPointerCancel={() => finishMove(true)}
                        onLostPointerCapture={() => { if (moveRef.current) finishMove(true) }}
                        onContextMenu={(event) => event.preventDefault()}
                        onClick={(event) => {
                          event.stopPropagation()
                          if (suppressClickRef.current === clip.id) { suppressClickRef.current = null; return }
                          suppressClickRef.current = null
                          if (multiSelecting || event.shiftKey || event.ctrlKey || event.metaKey) {
                            toggleClip(track.id, clip.id)
                            if (!multiSelecting) setInspectorOpen(true)
                          } else select(track.id, clip.id)
                        }}>
                        {clip.kind !== 'audio' && <ClipThumbnail clip={clip} />}
                        <span className="clip-kind">{clip.kind === 'audio' ? '♫' : clip.kind === 'image' ? '▧' : '▶'}</span>
                        <strong>{clip.file.name}</strong><small>{clip.duration.toFixed(2)}s</small>
                      </button>
                      <button type="button" className="clip-resize" aria-label={`Resize clip ${clip.file.name}`}
                        disabled={isGroup || multiSelecting}
                        onPointerDown={(event) => onResizeStart(event, track, clip)} onPointerMove={onResizeMove}
                        onPointerUp={() => { dragRef.current = null }} onPointerCancel={() => { dragRef.current = null }}
                        onKeyDown={(event) => {
                          if (!draftDirty && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
                            event.preventDefault()
                            resize(track.id, clip.id, clip.duration + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 0.5 : 1 / FPS))
                          }
                        }}><span /></button>
                    </div>)}
                    {movePreview?.trackId === track.id && movingClip && <div className="timeline-clip move-preview" aria-hidden="true"
                      style={{ left: movePreview.start * pixelsPerSecond, width: movingClip.duration * pixelsPerSecond }}>
                      <span>{movingClip.file.name}<br />{movePreview.start.toFixed(2)}s</span>
                    </div>}
                  </div>
                </div>)}
            </div>
          </div>
          <div className="track-footer">
            <div className="track-add">
              <button type="button" disabled={busy || loading || draftDirty} onClick={() => addTrack('video')}>+ Video track</button>
              <button type="button" disabled={busy || loading || draftDirty} onClick={() => addTrack('audio')}>+ Audio track</button>
              <button type="button" disabled={busy || loading || draftDirty} onClick={() => {
                if (multiSelecting) { setMultiSelecting(false); if (selectedClipIds.length) setInspectorOpen(true) }
                else { setMultiSelecting(true); setInspectorOpen(false) }
              }}>{multiSelecting ? selectedClipIds.length ? `Edit ${selectedClipIds.length} selected` : 'Done selecting' : 'Select multiple'}</button>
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
              <label className="upload-button">+ Video / photo<input type="file" aria-label="Add videos or photos" accept="image/*,video/*" multiple disabled={busy || loading || draftDirty || recording || recordStarting}
                onChange={(event) => handleFileChange(event, 'visual')} /></label>
              <label className="upload-button">+ Audio<input type="file" aria-label="Add audio" accept="audio/*" multiple disabled={busy || loading || draftDirty || recording || recordStarting}
                onChange={(event) => handleFileChange(event, 'audio')} /></label>
            </div>
            <p className="hint">Media is added to the selected matching track. Video audio is added to an independent audio track.</p>
            {cameraActive && <video ref={inspectorCameraRef} className="camera-inspector-preview" autoPlay muted playsInline aria-label="Inspector camera preview" />}
            <div className="camera-actions">
              {cameraActive
                ? <><button type="button" disabled={busy || loading || draftDirty || recording || recordStarting} onClick={capture}>Capture frame</button>
                  {recording
                    ? <button type="button" onClick={() => { if (recorderRef.current?.state === 'recording') recorderRef.current.stop() }}>Stop recording</button>
                    : <><button type="button" disabled={busy || loading || draftDirty || recordStarting} onClick={() => void startRecording(true)}>
                      {recordStarting ? 'Starting recording...' : 'Record video'}</button>
                      <button type="button" disabled={busy || loading || draftDirty || recordStarting} onClick={() => void startRecording(false)}>Record silent video</button></>}
                  <button type="button" onClick={stopCamera}>Close camera</button></>
                : <button type="button" disabled={busy || loading || cameraStarting || draftDirty} onClick={startCamera}>{cameraStarting ? 'Opening camera...' : 'Open camera'}</button>}
            </div>
            <label>Stop-motion frames per second<BufferedNumber value={fps} onCommit={setFps} min={1} max={30} integer /></label>
            <button type="button" disabled={busy || loading || draftDirty || !Number.isInteger(fps) || fps < 1 || fps > 30 ||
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
          {selectedTrack && !isGroup && <section className="inspector-section">
            <div className="section-title"><h3>{selectedTrack.name}</h3><span>{selectedTrack.kind} track</span></div>
            <p className="hint">{selectedTrack.kind === 'video' ? 'Tracks higher in the list appear on top.' : 'Audio tracks play simultaneously.'}</p>
            {selectedTrack.kind === 'video' && <p className="hint">Associated audio line: {tracks.find((track) => track.id === selectedTrack.audioTrackId)?.name ?? 'created when importing audio'}.
              {' '}Audio and video can be edited or deleted independently.</p>}
            {selectedTrack.kind === 'audio' && <p className="hint">Associated video line: {tracks.find((track) => track.kind === 'video' && track.audioTrackId === selectedTrack.id)?.name ?? 'none'}.</p>}
            {selectedTrack.kind === 'video' ? <>
              <label>Opacity: {Math.round(selectedTrack.opacity * 100)}%<input type="range" min="0" max="100" value={selectedTrack.opacity * 100}
                onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'video' ? { ...track, opacity: Number(event.target.value) / 100 } : track)} /></label>
              <label>Size: {Math.round(selectedTrack.scale * 100)}%<input type="range" min="10" max="200" value={selectedTrack.scale * 100}
                onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'video' ? { ...track, scale: Number(event.target.value) / 100 } : track)} /></label>
              <div className="field-pair">{(['x', 'y'] as const).map((key) => <label key={key}>{key === 'x' ? 'Horizontal' : 'Vertical'} offset (%)
                <BufferedNumber value={selectedTrack[key]} onCommit={(value) => editTrack(selectedTrack.id, (track) => track.kind === 'video' ? { ...track, [key]: value } : track)} /></label>)}</div>
            </> : <label>Track volume: {Math.round(selectedTrack.volume * 100)}%<input type="range" min="0" max="100" value={selectedTrack.volume * 100}
              onChange={(event) => editTrack(selectedTrack.id, (track) => track.kind === 'audio' ? { ...track, volume: Number(event.target.value) / 100 } : track)} /></label>}
            <div className="edit-buttons"><button type="button" onClick={() => moveTrack(-1)}>Move track up</button>
              <button type="button" onClick={() => moveTrack(1)}>Move track down</button></div>
            <button type="button" disabled={busy || loading || draftDirty || (selectedTrack.kind === 'video' && tracks.filter((track) => track.kind === 'video').length === 1)}
              onClick={() => {
                const next = tracksRef.current.filter((track) => track.id !== selectedTrack.id)
                  .map((track) => track.kind === 'video' && track.audioTrackId === selectedTrack.id ? { ...track, audioTrackId: undefined } : track)
                commit(next)
                select(next[0].id, null)
              }}>Delete track</button>
          </section>}
          {isGroup && <GroupEditor key={selectedEntries.map(({ trackId, clip }) => `${trackId}:${clip.id}`).join('|')} tracks={tracks} entries={selectedEntries} frame={frame}
            dirty={draftDirty} hasClipboard={hasClipboard} onDirty={setDraftDirty}
            onSave={(next) => { commit(next); setMessage('Segment changes saved.') }}
            onCopy={copyGroupRange} onRemove={removeGroupRange} onPaste={pasteClip} onMove={moveGroupToTrack} onError={setMessage} />}
          {!isGroup && selectedClip && selectedTrack && draft && <section className="inspector-section">
            <div className="section-title"><h3>Segment editor</h3><span>{selectedClip.kind}</span></div>
            <strong className="clip-filename">{selectedClip.file.name}</strong>
            {selectedClip.kind === 'audio' ? <SourcePreview clip={selectedClip} />
              : selectedTrack.kind === 'video' && <VisualEditor clip={selectedClip} track={selectedTrack} draft={draft} frame={frame}
                onChange={(next) => { setDraft(next); setDraftDirty(true) }} />}
            <p className="hint">Save segment changes before rendering or editing another clip.</p>
            <div className="field-pair">
              <label>Clip start (seconds)<input type="text" inputMode="decimal" value={draft.start}
                aria-invalid={draftDirty && draftError.startsWith('Clip start')} aria-describedby={draftDirty && draftError ? 'segment-error' : undefined}
                onChange={(event) => { setDraft(updateDraft(draft, selectedClip, 'start', event.target.value)); setDraftDirty(true) }} /></label>
              <label>Clip duration (seconds)<input type="text" inputMode="decimal" value={draft.duration}
                aria-invalid={draftDirty && /duration/i.test(draftError)} aria-describedby={draftDirty && draftError ? 'segment-error' : undefined}
                onChange={(event) => { setDraft(updateDraft(draft, selectedClip, 'duration', event.target.value)); setDraftDirty(true) }} /></label>
            </div>
            <label>Move clip to track<select aria-label="Move clip to track" disabled={draftDirty} value={selectedTrack.id} onChange={(event) => moveClipToTrack(event.target.value)}>
              {tracks.filter((track) => (track.kind === 'audio') === (selectedClip.kind === 'audio'))
                .map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}
            </select></label>
            {selectedClip.kind !== 'image' && <>
              <div className="field-pair">
                <label>Source start (seconds)<input type="text" inputMode="decimal" value={draft.sourceStart}
                  aria-invalid={draftDirty && /source range/i.test(draftError)} aria-describedby={draftDirty && draftError ? 'segment-error' : undefined}
                  onChange={(event) => { setDraft(updateDraft(draft, selectedClip, 'sourceStart', event.target.value)); setDraftDirty(true) }} /></label>
                <label>Source end (seconds)<input type="text" inputMode="decimal" value={draft.sourceEnd}
                  aria-invalid={draftDirty && /source range/i.test(draftError)} aria-describedby={draftDirty && draftError ? 'segment-error' : undefined}
                  onChange={(event) => { setDraft(updateDraft(draft, selectedClip, 'sourceEnd', event.target.value)); setDraftDirty(true) }} /></label>
              </div>
              <label>Speed (×)<input type="text" inputMode="decimal" value={draft.speed}
                aria-invalid={draftDirty && /speed/i.test(draftError)} aria-describedby={draftDirty && draftError ? 'segment-error' : undefined}
                onChange={(event) => { setDraft(updateDraft(draft, selectedClip, 'speed', event.target.value)); setDraftDirty(true) }} /></label>
            </>}
            {selectedClip.kind === 'audio' && <label>Pitch (semitones)<input type="text" inputMode="text" value={draft.pitch}
              aria-invalid={draftDirty && /pitch/i.test(draftError)} aria-describedby={draftDirty && draftError ? 'segment-error' : undefined}
              onChange={(event) => { setDraft(updateDraft(draft, selectedClip, 'pitch', event.target.value)); setDraftDirty(true) }} /></label>}
            {draftDirty && draftError && <p id="segment-error" className="field-error" role="alert">{draftError}</p>}
            <div className="edit-buttons"><button type="button" className="primary" disabled={!draftDirty || !!draftError} onClick={saveSegment}>Save segment</button>
              <button type="button" disabled={!draftDirty} onClick={() => { setDraft(draftFromClip(selectedClip)); setDraftDirty(false); setMessage('Segment changes discarded.') }}>Discard changes</button></div>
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
                <label>Selection start (seconds)<BufferedNumber value={selectionStart} min={0} max={selectionEnd} onCommit={setSelectionStart} /></label>
                <label>Selection end (seconds)<BufferedNumber value={selectionEnd} min={selectionStart} max={selectedClip.duration} onCommit={setSelectionEnd} /></label>
              </div>
              <div className="edit-buttons"><button type="button" disabled={draftDirty} onClick={() => copySelection(true)}>Copy selection</button>
                <button type="button" disabled={draftDirty} onClick={() => removeSelection(true, true)}>Cut selection</button>
                <button type="button" disabled={draftDirty} onClick={() => removeSelection(true)}>Delete selection</button>
                <button type="button" disabled={draftDirty || !hasClipboard} onClick={pasteClip}>Paste selection</button></div>
              <p className="hint">Paste inserts after the selected clip and shifts later clips on that track.</p>
            </div>
            <div className="edit-buttons"><button type="button" disabled={draftDirty} onClick={() => moveClip(-1)}>Move earlier</button>
              <button type="button" disabled={draftDirty} onClick={() => moveClip(1)}>Move later</button></div>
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
        {result && !draftDirty && <a className="download" href={result} download="flipframe.mp4">Download MP4 ↓</a>}
        <button type="button" className="primary" disabled={!visualCount || busy || loading || draftDirty || recording || recordStarting} onClick={render}>Render preview</button>
      </div>
      <p role="status" aria-live="polite" className="status">{message}</p>
    </footer>
  </main>
}

export default Studio
