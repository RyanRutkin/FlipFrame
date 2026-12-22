import { useState } from 'react'
import type { PointerEvent } from 'react'
import BufferedNumber from './BufferedNumber'
import { applyGroupDrafts, groupOverlap } from './groupEdit'
import type { Clip, Track } from './project'
import { draftFromClip, updateDraft } from './segmentDraft'
import type { SegmentDraft } from './segmentDraft'
import { FPS } from './timeline'
import VisualEditor from './VisualEditor'

type Entry = { trackId: string; clip: Clip }
type DraftEntry = { id: string; draft: SegmentDraft }
type Field = 'duration' | 'sourceStart' | 'sourceEnd' | 'speed' | 'pitch'
type Values = Record<Field | 'start', string>
type Range = { start: number; end: number }
type Props = {
  tracks: Track[]
  entries: Entry[]
  frame: { width: number; height: number }
  dirty: boolean
  hasClipboard: boolean
  onDirty: (dirty: boolean) => void
  onSave: (tracks: Track[]) => void
  onCopy: (range: Range) => void
  onRemove: (range: Range, cut: boolean) => void
  onPaste: () => void
  onMove: (trackId: string) => void
  onError: (message: string) => void
}

function initialDrafts(entries: Entry[]): DraftEntry[] {
  return entries.map(({ clip }) => ({ id: clip.id, draft: draftFromClip(clip) }))
}

function fieldsFor(entries: Entry[], drafts: DraftEntry[]): Values {
  const common = (key: Field) => {
    const values = drafts.map(({ draft }) => draft[key])
    return values.every((value) => value === values[0]) ? values[0] : ''
  }
  return {
    start: String(Number(Math.min(...entries.map(({ clip }) => clip.start)).toFixed(8))),
    duration: common('duration'), sourceStart: common('sourceStart'), sourceEnd: common('sourceEnd'),
    speed: common('speed'), pitch: common('pitch'),
  }
}

export default function GroupEditor({ tracks, entries, frame, dirty, hasClipboard, onDirty, onSave, onCopy, onRemove, onPaste, onMove, onError }: Props) {
  const [drafts, setDrafts] = useState(() => initialDrafts(entries))
  const [values, setValues] = useState(() => fieldsFor(entries, initialDrafts(entries)))
  const overlap = groupOverlap(entries.map(({ clip }) => clip))
  const [range, setRange] = useState<Range>(() => overlap ?? { start: 0, end: 0 })
  const [rangeInputsValid, setRangeInputsValid] = useState({ start: true, end: true })
  const [rangeRevision, setRangeRevision] = useState(0)
  const allVisual = entries.every(({ clip }) => clip.kind !== 'audio')
  const allTimed = entries.every(({ clip }) => clip.kind !== 'image')
  const allAudio = entries.every(({ clip }) => clip.kind === 'audio')
  const sameTrackKind = entries.every(({ clip }) => (clip.kind === 'audio') === (entries[0].clip.kind === 'audio'))
  const primary = entries[0]
  const primaryTrack = tracks.find((track) => track.id === primary.trackId)
  let error = ''
  try { applyGroupDrafts(tracks, drafts) } catch (caught) { error = caught instanceof Error ? caught.message : String(caught) }

  function changeField(key: Field | 'start', value: string) {
    const earliest = Math.min(...entries.map(({ clip }) => clip.start))
    const start = value.trim() === '' ? NaN : Number(value)
    const next: DraftEntry[] = []
    for (const { id, draft } of drafts) {
      const clip = entries.find((entry) => entry.clip.id === id)?.clip
      if (!clip) { onError('Some selected clips are no longer available.'); return }
      if (key === 'start') {
        next.push({ id, draft: { ...draft, start: Number.isFinite(start) ? String(Number((clip.start + start - earliest).toFixed(8))) : '' } })
      } else {
        next.push({ id, draft: updateDraft(draft, clip, key, value) })
      }
    }
    const updated = fieldsFor(entries, next)
    setDrafts(next)
    setValues({ ...updated, start: key === 'start' ? value : values.start, [key]: value })
    onDirty(true)
  }

  function save() {
    try {
      const next = applyGroupDrafts(tracks, drafts)
      const saved = entries.map(({ trackId, clip }) => {
        const updated = next.find((track) => track.id === trackId)?.clips.find((item) => item.id === clip.id)
        if (!updated) throw new Error('Some selected clips are no longer available.')
        return { trackId, clip: updated }
      })
      const fresh = initialDrafts(saved)
      onSave(next)
      setDrafts(fresh)
      setValues(fieldsFor(saved, fresh))
      setRange(groupOverlap(saved.map(({ clip }) => clip)) ?? { start: 0, end: 0 })
      setRangeInputsValid({ start: true, end: true })
      setRangeRevision((revision) => revision + 1)
      onDirty(false)
    } catch (caught) { onError(caught instanceof Error ? caught.message : String(caught)) }
  }

  function discard() {
    const fresh = initialDrafts(entries)
    setDrafts(fresh); setValues(fieldsFor(entries, fresh)); onDirty(false)
  }

  function dragRange(event: PointerEvent<HTMLButtonElement>, side: 'start' | 'end') {
    if (!overlap || !event.currentTarget.parentElement) return
    const bounds = event.currentTarget.parentElement.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
    const raw = overlap.start + fraction * (overlap.end - overlap.start)
    const point = Math.max(overlap.start, Math.min(overlap.end, Math.round(raw * FPS) / FPS))
    setRange((current) => side === 'start'
      ? { ...current, start: Math.min(point, current.end) }
      : { ...current, end: Math.max(point, current.start) })
  }

  const rangeValid = !!overlap && rangeInputsValid.start && rangeInputsValid.end &&
    range.start >= overlap.start - 1e-8 && range.end <= overlap.end + 1e-8 &&
    range.end - range.start >= 1 / FPS - 1e-8
  const position = (value: number) => overlap ? (value - overlap.start) / (overlap.end - overlap.start) * 100 : 0
  const invalidField = (key: Field | 'start') => {
    if (key === 'start') return /start|overlap/i.test(error)
    if (key === 'duration') return /duration|overlap/i.test(error)
    if (key === 'sourceStart' || key === 'sourceEnd') return /source range/i.test(error)
    return new RegExp(key, 'i').test(error)
  }
  const numeric = (key: Field | 'start', label: string) => <label>{label}<input type="text"
    inputMode={key === 'pitch' ? 'text' : 'decimal'} value={values[key]} placeholder="Mixed"
    aria-invalid={dirty && invalidField(key)}
    aria-describedby={dirty && error ? 'group-error' : undefined}
    onChange={(event) => changeField(key, event.target.value)} /></label>

  return <section className="inspector-section">
    <div className="section-title"><h3>Segment editor</h3><span>{entries.length} segments selected</span></div>
    <p className="hint">Only shared properties are shown. Moving the group preserves its offsets.</p>
    {allVisual && primary.clip.kind !== 'audio' && primaryTrack?.kind === 'video' && <VisualEditor
      clip={primary.clip} track={primaryTrack} draft={drafts[0].draft} frame={frame} onChange={(next) => {
        const old = drafts[0].draft
        setDrafts(drafts.map(({ id, draft }) => ({ id, draft: {
          ...draft,
          crop: next.crop !== old.crop ? next.crop : draft.crop,
          scale: next.scale !== old.scale ? next.scale : draft.scale,
          x: next.x !== old.x ? next.x : draft.x,
          y: next.y !== old.y ? next.y : draft.y,
        } })))
        onDirty(true)
      }} />}
    <div className="field-pair">{numeric('start', 'Group start (seconds)')}{numeric('duration', 'Clip duration (seconds)')}</div>
    {sameTrackKind && <label>Move clips to track<select aria-label="Move clips to track" value="" disabled={dirty}
      onChange={(event) => { if (event.target.value) onMove(event.target.value) }}>
      <option value="">Choose a track</option>
      {tracks.filter((track) => (track.kind === 'audio') === allAudio)
        .map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}
    </select></label>}
    {allTimed && <>
      <div className="field-pair">{numeric('sourceStart', 'Source start (seconds)')}{numeric('sourceEnd', 'Source end (seconds)')}</div>
      {numeric('speed', 'Speed (×)')}
    </>}
    {allAudio && numeric('pitch', 'Pitch (semitones)')}
    {dirty && error && <p id="group-error" className="field-error" role="alert">{error}</p>}
    <div className="edit-buttons"><button type="button" className="primary" disabled={!dirty || !!error} onClick={save}>Save segments</button>
      <button type="button" disabled={!dirty} onClick={discard}>Discard changes</button></div>
    <div className="range-editor">
      <h4>Time selection</h4>
      {overlap ? <>
        <p className="hint">Project time within the overlap of all selected clips.</p>
        <div className="range-strip"><span style={{ left: `${position(range.start)}%`, width: `${position(range.end) - position(range.start)}%` }} />
          {(['start', 'end'] as const).map((side) => <button key={side} type="button" className="range-handle"
            aria-label={`Drag selection ${side} handle`} style={{ left: `${position(range[side])}%` }}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragRange(event, side) }}
            onPointerMove={(event) => { if (event.buttons) dragRange(event, side) }} />)}
        </div>
        <label>Drag selection start<input type="range" min={overlap.start} max={overlap.end} step="any" value={range.start}
          onChange={(event) => setRange({ ...range, start: Math.min(Number(event.target.value), range.end) })} /></label>
        <label>Drag selection end<input type="range" min={overlap.start} max={overlap.end} step="any" value={range.end}
          onChange={(event) => setRange({ ...range, end: Math.max(Number(event.target.value), range.start) })} /></label>
        <div className="field-pair">
          <label>Selection start (project seconds)<BufferedNumber key={`start-${rangeRevision}`} value={range.start} min={overlap.start} max={range.end}
            onValidityChange={(valid) => setRangeInputsValid((current) => ({ ...current, start: valid }))}
            onCommit={(value) => setRange({ ...range, start: value })} /></label>
          <label>Selection end (project seconds)<BufferedNumber key={`end-${rangeRevision}`} value={range.end} min={range.start} max={overlap.end}
            onValidityChange={(valid) => setRangeInputsValid((current) => ({ ...current, end: valid }))}
            onCommit={(value) => setRange({ ...range, end: value })} /></label>
        </div>
      </> : <p className="field-error">Selected clips do not overlap for at least one frame.</p>}
      <div className="edit-buttons"><button type="button" disabled={dirty || !rangeValid} onClick={() => onCopy(range)}>Copy selection</button>
        <button type="button" disabled={dirty || !rangeValid} onClick={() => onRemove(range, true)}>Cut selection</button>
        <button type="button" disabled={dirty || !rangeValid} onClick={() => onRemove(range, false)}>Delete selection</button>
        <button type="button" disabled={dirty || !hasClipboard} onClick={onPaste}>Paste selection</button></div>
      <p className="hint">Grouped pastes use the original tracks and preserve relative timing.</p>
    </div>
  </section>
}
