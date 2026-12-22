import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import type { VideoTrack, VisualClip } from './project'
import type { SegmentDraft } from './segmentDraft'

type Props = {
  clip: VisualClip
  track: VideoTrack
  draft: SegmentDraft
  frame: { width: number; height: number }
  onChange: (draft: SegmentDraft) => void
}
type Corner = 'nw' | 'ne' | 'sw' | 'se'
type Drag = {
  kind: 'pan' | Corner
  x: number
  y: number
  bounds: DOMRect
  draft: SegmentDraft
  fullWidth: number
  fullHeight: number
}

export default function VisualEditor({ clip, track, draft, frame, onChange }: Props) {
  const [mode, setMode] = useState<'crop' | 'scale'>('crop')
  const [playing, setPlaying] = useState(false)
  const [playError, setPlayError] = useState('')
  const stageRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const dragRef = useRef<Drag | null>(null)
  useEffect(() => {
    const url = URL.createObjectURL(clip.file)
    const media = imageRef.current ?? videoRef.current
    if (media) media.src = url
    return () => URL.revokeObjectURL(url)
  }, [clip.file, clip.kind])
  useEffect(() => {
    if (videoRef.current && clip.kind === 'video' && videoRef.current.readyState >= 1) {
      videoRef.current.currentTime = clip.sourceStart
    }
  }, [clip])

  const scale = Math.min(frame.width / clip.width, frame.height / clip.height) * track.scale * draft.scale
  const fullWidth = clip.width * scale / frame.width * 100
  const fullHeight = clip.height * scale / frame.height * 100
  const left = (100 - fullWidth) / 2 + track.x + draft.x * track.scale
  const top = (100 - fullHeight) / 2 + track.y + draft.y * track.scale
  const { crop } = draft
  const selectionStyle = {
    left: `${left + fullWidth * crop.x / 100}%`, top: `${top + fullHeight * crop.y / 100}%`,
    width: `${fullWidth * crop.width / 100}%`, height: `${fullHeight * crop.height / 100}%`,
  }
  const mediaStyle = {
    left: `${-crop.x / crop.width * 100}%`, top: `${-crop.y / crop.height * 100}%`,
    width: `${10000 / crop.width}%`, height: `${10000 / crop.height}%`,
  }

  function startDrag(event: PointerEvent<HTMLElement>, kind: Drag['kind']) {
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { kind, x: event.clientX, y: event.clientY, bounds, draft, fullWidth, fullHeight }
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current
    if (!drag) return
    const dx = (event.clientX - drag.x) / drag.bounds.width * 100
    const dy = (event.clientY - drag.y) / drag.bounds.height * 100
    if (drag.kind === 'pan') {
      onChange({ ...drag.draft, x: drag.draft.x + dx / track.scale, y: drag.draft.y + dy / track.scale })
    } else if (mode === 'scale') {
      const directionX = drag.kind.endsWith('e') ? 1 : -1
      const directionY = drag.kind.startsWith('s') ? 1 : -1
      const change = (directionX * dx / drag.fullWidth + directionY * dy / drag.fullHeight)
      onChange({ ...drag.draft, scale: Math.max(0.1, Math.min(8, drag.draft.scale * (1 + change))) })
    } else changeCrop(drag.draft, drag.kind, dx / drag.fullWidth * 100, dy / drag.fullHeight * 100)
  }

  function changeCrop(current: SegmentDraft, corner: Corner, dx: number, dy: number) {
    const original = current.crop
    const minWidth = 100 / clip.width
    const minHeight = 100 / clip.height
    const x = corner.endsWith('w')
      ? Math.max(0, Math.min(original.x + original.width - minWidth, original.x + dx)) : original.x
    const y = corner.startsWith('n')
      ? Math.max(0, Math.min(original.y + original.height - minHeight, original.y + dy)) : original.y
    const right = corner.endsWith('e')
      ? Math.min(100, Math.max(x + minWidth, original.x + original.width + dx)) : original.x + original.width
    const bottom = corner.startsWith('s')
      ? Math.min(100, Math.max(y + minHeight, original.y + original.height + dy)) : original.y + original.height
    onChange({ ...current, crop: { x, y, width: right - x, height: bottom - y } })
  }

  function keyboardCorner(event: KeyboardEvent<HTMLButtonElement>, corner: Corner) {
    const delta = event.shiftKey ? 5 : 1
    const dx = event.key === 'ArrowLeft' ? -delta : event.key === 'ArrowRight' ? delta : 0
    const dy = event.key === 'ArrowUp' ? -delta : event.key === 'ArrowDown' ? delta : 0
    if (!dx && !dy) return
    event.preventDefault()
    event.stopPropagation()
    if (mode === 'crop') changeCrop(draft, corner, dx, dy)
    else {
      const directionX = corner.endsWith('e') ? 1 : -1
      const directionY = corner.startsWith('s') ? 1 : -1
      onChange({ ...draft, scale: Math.max(0.1, Math.min(8, draft.scale * (1 + (directionX * dx + directionY * dy) / 100))) })
    }
  }

  function keyboardPan(event: KeyboardEvent<HTMLDivElement>) {
    const delta = event.shiftKey ? 5 : 1
    if (event.key === 'ArrowLeft') onChange({ ...draft, x: draft.x - delta / track.scale })
    else if (event.key === 'ArrowRight') onChange({ ...draft, x: draft.x + delta / track.scale })
    else if (event.key === 'ArrowUp') onChange({ ...draft, y: draft.y - delta / track.scale })
    else if (event.key === 'ArrowDown') onChange({ ...draft, y: draft.y + delta / track.scale })
    else return
    event.preventDefault()
  }

  return <>
    <div className="visual-tools" role="group" aria-label="Preview editing mode">
      <button type="button" aria-label="Crop mode" aria-pressed={mode === 'crop'} onClick={() => setMode('crop')}>▣</button>
      <button type="button" aria-label="Scale mode" aria-pressed={mode === 'scale'} onClick={() => setMode('scale')}>⤢</button>
      <span>{mode === 'crop' ? 'Crop' : 'Scale'}</span>
      <button type="button" className="reset-framing" onClick={() => onChange({
        ...draft, crop: { x: 0, y: 0, width: 100, height: 100 }, scale: 1, x: 0, y: 0,
      })}>Reset framing</button>
    </div>
    <div ref={stageRef} className="source-preview" style={{ aspectRatio: `${frame.width} / ${frame.height}` }}>
      <div className="visual-selection" role="group" aria-label={`Selected area for ${clip.file.name}`} tabIndex={0}
        style={selectionStyle} onKeyDown={keyboardPan}
        onPointerDown={(event) => startDrag(event, 'pan')} onPointerMove={moveDrag}
        onPointerUp={() => { dragRef.current = null }} onPointerCancel={() => { dragRef.current = null }}>
        <div className="visual-content">
          {clip.kind === 'image'
            ? <img ref={imageRef} alt={`Source preview: ${clip.file.name}`} style={mediaStyle} />
            : <video ref={videoRef} muted playsInline preload="metadata"
              aria-label={`Source preview: ${clip.file.name}`} style={mediaStyle}
              onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onLoadedMetadata={(event) => { event.currentTarget.currentTime = clip.sourceStart }} />}
        </div>
        {clip.kind === 'video' && <button type="button" onClick={() => {
          const video = videoRef.current
          if (!video) return
          if (!video.paused) video.pause()
          else void video.play().then(() => setPlayError('')).catch((error: unknown) =>
            setPlayError(`Could not play the source preview: ${error instanceof Error ? error.message : String(error)}`))
        }}>{playing ? 'Pause source' : 'Play source'}</button>}
        {playError && <p className="field-error" role="alert">{playError}</p>}
        {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => <button key={corner} type="button"
          className={`visual-handle ${corner}`} aria-label={`${mode === 'crop' ? 'Crop' : 'Scale'} ${corner} corner`}
          onKeyDown={(event) => keyboardCorner(event, corner)}
          onPointerDown={(event) => startDrag(event, corner)} onPointerMove={moveDrag}
          onPointerUp={(event) => { event.stopPropagation(); dragRef.current = null }}
          onPointerCancel={(event) => { event.stopPropagation(); dragRef.current = null }} />)}
      </div>
    </div>
    <p className="hint">Drag a corner to {mode}, or drag the selected area to move it. Arrow keys also adjust corners and position.</p>
  </>
}
