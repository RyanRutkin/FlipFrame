import { useEffect, useRef, useState } from 'react'
import { inspectMedia, inspectMusic } from './media'
import { renderProject } from './render'
import { buildTimeline, cropPixels } from './timeline'
import type { Crop, MediaItem } from './timeline'
import './App.css'

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function MediaPreview({ item }: { item: MediaItem }) {
  const imageRef = useRef<HTMLImageElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const start = item.kind === 'video' ? item.trimStart : 0
  useEffect(() => {
    const url = URL.createObjectURL(item.file)
    const element = imageRef.current ?? videoRef.current
    if (element) element.src = url
    return () => URL.revokeObjectURL(url)
  }, [item.file])
  useEffect(() => {
    const video = videoRef.current
    if (video && video.readyState >= 1 && Number.isFinite(start) && start >= 0) video.currentTime = start
  }, [start])
  return <div className="source-preview" style={{ aspectRatio: `${item.width} / ${item.height}`, maxWidth: 240 * item.width / item.height }}>
    {item.kind === 'image'
      ? <img ref={imageRef} alt={`Source preview: ${item.file.name}`} />
      : <video ref={videoRef} aria-label={`Source preview: ${item.file.name}`} muted playsInline controls preload="metadata"
        onLoadedMetadata={(event) => { if (Number.isFinite(start) && start >= 0) event.currentTarget.currentTime = start }} />}
    <div role="img" aria-label={`Crop guide for ${item.file.name}`} className="crop-guide"
      style={{ left: `${item.crop.x}%`, top: `${item.crop.y}%`, width: `${item.crop.width}%`, height: `${item.crop.height}%` }} />
  </div>
}

function App() {
  const [items, setItems] = useState<MediaItem[]>([])
  const [music, setMusic] = useState<File | null>(null)
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape')
  const [sourceVolume, setSourceVolume] = useState(100)
  const [musicVolume, setMusicVolume] = useState(100)
  const [fps, setFps] = useState(12)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState<string | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraStarting, setCameraStarting] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const cameraRequestRef = useRef(0)
  const cameraCount = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => {
    cameraRequestRef.current++
    streamRef.current?.getTracks().forEach((track) => track.stop())
    abortRef.current?.abort()
  }, [])
  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result)
  }, [result])
  const loading = pending > 0

  function changeItems(update: (current: MediaItem[]) => MediaItem[]) {
    setResult(null)
    setItems(update)
  }

  let projectError = ''
  let duration = 0
  try {
    const timeline = buildTimeline(items)
    timeline.forEach((item) => cropPixels(item.crop, item.width, item.height))
    duration = timeline.reduce((sum, item) => sum + item.frames / 30, 0)
  } catch (error) { projectError = messageOf(error) }

  async function addFiles(files: File[], imageDuration = 3) {
    if (!files.length) return
    setPending((count) => count + 1)
    const added: MediaItem[] = []
    const errors: string[] = []
    for (const file of files) {
      try { added.push(await inspectMedia(file, imageDuration)) }
      catch (error) { errors.push(`${file.name}: ${messageOf(error)}`) }
    }
    if (added.length) changeItems((current) => [...current, ...added])
    setMessage(errors.length ? errors.join(' ') : `Added ${added.length} ${added.length === 1 ? 'item' : 'items'}.`)
    setPending((count) => count - 1)
  }

  async function selectMusic(file: File | undefined) {
    if (!file) return
    setPending((count) => count + 1)
    try {
      await inspectMusic(file)
      setMusic(file)
      setResult(null)
      setMessage(`Music added: ${file.name}`)
    } catch (error) { setMessage(messageOf(error)) }
    finally { setPending((count) => count - 1) }
  }

  function updateItem(id: string, update: (item: MediaItem) => MediaItem) {
    changeItems((current) => current.map((item) => item.id === id ? update(item) : item))
  }

  function updateCrop(id: string, key: keyof Crop, value: number) {
    updateItem(id, (item) => ({ ...item, crop: { ...item.crop, [key]: value } }))
  }

  function moveItem(index: number, direction: number) {
    changeItems((current) => {
      const next = [...current]
      const target = index + direction
      if (target < 0 || target >= next.length) return current
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  function stopCamera() {
    cameraRequestRef.current++
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraActive(false)
    setCameraStarting(false)
  }

  async function startCamera() {
    const request = ++cameraRequestRef.current
    setCameraStarting(true)
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost.')
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      if (request !== cameraRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      if (videoRef.current) videoRef.current.srcObject = stream
      setCameraActive(true)
      setMessage('Camera ready. Capture as many frames as you need.')
    } catch (error) {
      if (request === cameraRequestRef.current) setMessage(`Camera could not be opened: ${messageOf(error)}`)
    } finally {
      if (request === cameraRequestRef.current) setCameraStarting(false)
    }
  }

  function capture() {
    const video = videoRef.current
    if (!video?.videoWidth || !video.videoHeight) {
      setMessage('The camera is not ready yet.')
      return
    }
    if (!Number.isInteger(fps) || fps < 1 || fps > 30) {
      setMessage('Choose a stop-motion frame rate between 1 and 30.')
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const context = canvas.getContext('2d')
    if (!context) { setMessage('Could not create a camera canvas.'); return }
    context.drawImage(video, 0, 0)
    setPending((count) => count + 1)
    canvas.toBlob((blob) => {
      if (!blob) {
        setMessage('Could not capture the camera frame.')
        setPending((count) => count - 1)
        return
      }
      cameraCount.current++
      void addFiles([new File([blob], `camera-frame-${cameraCount.current}.png`, { type: 'image/png' })], 1 / fps)
        .finally(() => setPending((count) => count - 1))
    }, 'image/png')
  }

  async function render() {
    if (!items.length || projectError) return
    setBusy(true)
    setResult(null)
    setProgress(0)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const blob = await renderProject(items, music, orientation, sourceVolume / 100, musicVolume / 100,
        controller.signal, (text, value) => { setMessage(text); setProgress(value) })
      setResult(URL.createObjectURL(blob))
      setMessage('Ready: preview or download your MP4.')
    } catch (error) {
      setMessage(controller.signal.aborted ? 'Render cancelled.' : `Render failed: ${messageOf(error)}`)
    } finally {
      abortRef.current = null
      setBusy(false)
    }
  }

  return (
    <main className="shell">
      <header className="masthead">
        <div className="brand"><span className="brand-mark">F</span><strong>flipframe</strong><span className="badge">BETA</span></div>
        <p className="privacy">Your files stay on your device</p>
      </header>
      <section className="intro">
        <p className="eyebrow">YOUR STORY, FRAME BY FRAME</p>
        <h1>Make something<br /><span>worth sharing.</span></h1>
        <p>Stitch clips, turn photos into a slideshow, or bring a stop-motion idea to life. No uploads, no account.</p>
      </section>

      <div className="layout">
        <div className="editor">
          <section className="panel">
            <div className="section-heading"><div><p className="step">01 / YOUR MEDIA</p><h2>Build your sequence</h2></div><span className="count">{items.length} {items.length === 1 ? 'item' : 'items'}</span></div>
            <p>Add videos and photos in any order. Use the arrows to rearrange them.</p>
            <fieldset disabled={busy || loading}>
              <label className="upload"> <span className="upload-icon">+</span><span><strong>Add videos or photos</strong><small>Choose one or more files</small></span>
                <input type="file" accept="image/*,video/*" multiple onChange={(event) => {
                  void addFiles(Array.from(event.target.files ?? [])); event.target.value = ''
                }} />
              </label>
              <div className="camera-controls">
                <video ref={videoRef} autoPlay muted playsInline hidden={!cameraActive} />
                {cameraActive
                  ? <div className="button-row"><button type="button" onClick={capture}>Capture frame</button><button type="button" className="secondary" onClick={stopCamera}>Close camera</button></div>
                  : <button type="button" className="secondary" onClick={startCamera} disabled={cameraStarting}>{cameraStarting ? 'Opening camera...' : 'Open camera'}</button>}
              </div>
              <div className="fps-row">
                <label>Stop-motion frames per second<input type="number" min="1" max="30" step="1" value={fps} onChange={(event) => setFps(Number(event.target.value))} /></label>
                <button type="button" className="secondary" disabled={!items.some((item) => item.kind === 'image') || !Number.isInteger(fps) || fps < 1 || fps > 30}
                  onClick={() => changeItems((current) => current.map((item) => item.kind === 'image' ? { ...item, duration: 1 / fps } : item))}>Apply to all images</button>
              </div>
              <p className="hint">Camera frames use this rate; applying it also changes every image duration.</p>
              {!items.length && <div className="empty">Your sequence starts here. Add a few clips or photos above.</div>}
              <div className="items">
                {items.map((item, index) => <article className="item" key={item.id}>
                  <div className="item-head">
                    <span className="item-number">{String(index + 1).padStart(2, '0')}</span>
                    <div className="item-name"><strong>{item.file.name}</strong><small>{item.kind === 'video' ? 'Video' : 'Image'} · {item.width} × {item.height}</small></div>
                    <div className="item-actions">
                      <button type="button" aria-label="Move earlier" disabled={index === 0} onClick={() => moveItem(index, -1)}>↑</button>
                      <button type="button" aria-label="Move later" disabled={index === items.length - 1} onClick={() => moveItem(index, 1)}>↓</button>
                      <button type="button" aria-label="Remove" onClick={() => changeItems((current) => current.filter((entry) => entry.id !== item.id))}>×</button>
                    </div>
                    <MediaPreview item={item} />
                  </div>
                  <div className="fields">
                    {item.kind === 'video' ? <>
                      <label>Trim start (seconds)<input type="number" min="0" max={item.sourceDuration} step="0.01" value={item.trimStart}
                        onChange={(event) => updateItem(item.id, (entry) => entry.kind === 'video' ? { ...entry, trimStart: Number(event.target.value) } : entry)} /></label>
                      <label>Trim end (seconds)<input type="number" min="0" max={item.sourceDuration} step="0.01" value={item.trimEnd}
                        onChange={(event) => updateItem(item.id, (entry) => entry.kind === 'video' ? { ...entry, trimEnd: Number(event.target.value) } : entry)} /></label>
                    </> : <label>Image duration (seconds)<input type="number" min={1 / 30} step="0.01" value={item.duration}
                      onChange={(event) => updateItem(item.id, (entry) => entry.kind === 'image' ? { ...entry, duration: Number(event.target.value) } : entry)} /></label>}
                  </div>
                  <details open><summary>Crop rectangle</summary><p className="hint">Percentages measured from the top-left of the original.</p>
                    <div className="fields crop-fields">
                      {([['x', 'Crop left (%)'], ['y', 'Crop top (%)'], ['width', 'Crop width (%)'], ['height', 'Crop height (%)']] as const).map(([key, label]) =>
                        <label key={key}>{label}<input type="number" min="0" max="100" step="1" value={item.crop[key]}
                          onChange={(event) => updateCrop(item.id, key, Number(event.target.value))} /></label>)}
                    </div>
                  </details>
                </article>)}
              </div>
            </fieldset>
          </section>

          <section className="panel">
            <div className="section-heading"><div><p className="step">02 / SOUND</p><h2>Set the mood</h2></div></div>
            <p>Original clip audio is kept. Add an optional music track to play from the beginning.</p>
            <fieldset disabled={busy || loading}>
              <label className="file-label">Choose music<input type="file" accept="audio/*" onChange={(event) => {
                void selectMusic(event.target.files?.[0]); event.target.value = ''
              }} /></label>
              {music && <div className="music-name"><span>{music.name}</span><button type="button" className="text-button" onClick={() => { setMusic(null); setResult(null) }}>Remove music</button></div>}
              <div className="fields volume-fields">
                <label>Clip audio: {sourceVolume}%<input type="range" min="0" max="100" value={sourceVolume} onChange={(event) => { setSourceVolume(Number(event.target.value)); setResult(null) }} /></label>
                <label>Music: {musicVolume}%<input type="range" min="0" max="100" value={musicVolume} onChange={(event) => { setMusicVolume(Number(event.target.value)); setResult(null) }} /></label>
              </div>
              <p className="hint">When both sources are present, their levels are reduced to prevent clipping. Music stops at the end and does not loop.</p>
            </fieldset>
          </section>
        </div>

        <aside>
          <section className="panel output-panel">
            <p className="step">03 / MAKE IT YOURS</p><h2>Preview & export</h2>
            <p>Render a preview, then download the same video as an MP4.</p>
            <label>Format
              <select disabled={busy || loading} value={orientation} onChange={(event) => { setOrientation(event.target.value === 'portrait' ? 'portrait' : 'landscape'); setResult(null) }}>
                <option value="landscape">Landscape · 1280 × 720</option>
                <option value="portrait">Portrait · 720 × 1280</option>
              </select>
            </label>
            <div className="summary-row"><span>Estimated duration</span><strong>{duration.toFixed(2)} sec</strong></div>
            <div className="summary-row"><span>Output</span><strong>MP4 · H.264</strong></div>
            {projectError && <p className="error" role="alert">{projectError}</p>}
            <button type="button" className="primary" disabled={!items.length || !!projectError || busy || loading} onClick={render}>Render preview</button>
            {busy && <><progress max="1" value={progress} /><button type="button" className="secondary cancel" onClick={() => abortRef.current?.abort()}>Cancel render</button></>}
            <p role="status" aria-live="polite" className="status">{message}</p>
            {result && <div className="result"><video aria-label="Rendered preview" controls playsInline src={result} /><a className="download" href={result} download="flipframe.mp4">Download MP4 ↓</a></div>}
            <p className="hint">Rendering happens on your device. Large projects need more time and memory. Refreshing this page clears the project.</p>
          </section>
        </aside>
      </div>
      <footer>Made for little stories and big ideas. <span>No uploads. Just you and your frames.</span>
        <a href={`${import.meta.env.BASE_URL}third-party-notices.html`}>Third-party notices</a>
      </footer>
    </main>
  )
}

export default App
