import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { useForm, useStore } from '@tanstack/react-form'
import { BookImage, Camera, Check, Film, ImagePlus, LockKeyhole, Pause, Play, ScanLine, Shuffle, Upload, X } from 'lucide-react'
import { FramedPhoto } from './FramedPhoto'
import { applyStoryTemplate, initialMemories, memoryHasContent, memoryHeading, memoryIdea, PROMPTS, useMemoryMediaUrl } from './memories'
import type { Memory } from './memories'
import { MemoriesBoard } from './MemoriesBoard'
import type { SoundtrackChoice } from './music'
import { DEFAULT_SOUNDTRACK, SOUNDTRACKS } from './musicLibrary'
import { Reveal } from './Reveal'
import { Review } from './Review'
import { MAX_CLIP_DURATION } from './video'
import type { Look, MotionEffect, Scene } from './video'

const CAPTION_LIMIT = 96
const TITLE_LIMIT = 60
type Media = NonNullable<Scene['media']>

export type EditorLocation =
  | { view: 'memory'; index: number; fromMemories?: boolean }
  | { view: 'memories' | 'reveal' | 'review' }

type EditorProps = {
  location: EditorLocation
  example: boolean
  onNavigate: (location: EditorLocation) => void
  onMakeRecap?: () => void
}

export default function Editor({ location, example, onNavigate, onMakeRecap }: EditorProps) {
  const form = useForm({ defaultValues: { scenes: initialMemories(example) } })
  const scenes = useStore(form.store, (state) => state.values.scenes)
  const [error, setError] = useState('')
  const [musicChoice, setMusicChoice] = useState<SoundtrackChoice>({ kind: 'library', id: DEFAULT_SOUNDTRACK.id })
  const [look, setLook] = useState<Look>('original')
  const [effect, setEffect] = useState<MotionEffect>('highlight-reel')
  const [checking, setChecking] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragDepth = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const currentCheck = useRef<AbortController | null>(null)
  const nextCustomMemory = useRef(0)
  const step = location.view === 'memory' ? Math.max(0, Math.min(location.index, scenes.length - 1)) : 0
  const fromMemories = location.view === 'memory' && location.fromMemories
  const active: Memory | undefined = scenes[step]
  const choices = active?.starter === undefined ? undefined : PROMPTS[active.starter]
  const prompt = choices?.find((item) => item.title === active?.prompt) ?? choices?.[0]
  const idea = active && memoryIdea(active)
  const readyMemories = useMemo(() => scenes.filter(memoryHasContent), [scenes])
  const reviewScenes = useMemo(() => readyMemories.map((memory) => ({
    prompt: memoryHeading(memory),
    caption: memory.caption,
    media: memory.media,
  })), [readyMemories])
  const hasMemories = readyMemories.length > 0
  const lastMemory = step === scenes.length - 1
  const continueLabel = lastMemory && !hasMemories
    ? 'Go to memories'
    : lastMemory || (active && memoryHasContent(active)) ? 'Add another memory' : 'Skip prompt'
  const view = (location.view === 'memory' && !active) || (location.view === 'reveal' && !hasMemories)
    ? 'memories'
    : location.view
  const showMemories = () => onNavigate({ view: 'memories' })
  const showReveal = () => onNavigate({ view: 'reveal' })
  const showReview = () => onNavigate({ view: 'review' })

  useEffect(() => {
    setError('')
    setChecking(false)
    setDragging(false)
    dragDepth.current = 0
    heading.current?.focus({ preventScroll: true })
    return () => currentCheck.current?.abort()
  }, [view, step])

  function editMemory(index: number, returnToMemories = false) {
    onNavigate({ view: 'memory', index, fromMemories: returnToMemories })
  }

  function updateScene(partial: Partial<Scene>) {
    if (!active) return
    form.setFieldValue('scenes', (previous) => previous.map((scene) => scene.id === active.id ? { ...scene, ...partial } : scene))
  }

  function addCustomMemory(prompt = '') {
    const index = form.state.values.scenes.length
    const memory: Memory = { id: `custom-${nextCustomMemory.current++}`, prompt, caption: '' }
    form.setFieldValue('scenes', (previous) => [...previous, memory])
    editMemory(index, true)
  }

  function continueGuidedMemory() {
    if (!lastMemory) editMemory(step + 1)
    else if (hasMemories) addCustomMemory()
    else showMemories()
  }

  function moveMemory(index: number, direction: -1 | 1) {
    form.setFieldValue('scenes', (previous) => {
      const target = index + direction
      if (target < 0 || target >= previous.length) return previous
      const reordered = previous.slice()
      const [memory] = reordered.splice(index, 1)
      reordered.splice(target, 0, memory)
      return reordered
    })
  }

  function removeMemory(index: number) {
    form.setFieldValue('scenes', (previous) => previous.filter((memory, position) => position !== index || memory.starter !== undefined))
  }

  function swapPrompt() {
    if (!choices || !active) return
    const next = choices[(choices.findIndex((item) => item.title === active.prompt) + 1) % choices.length]
    updateScene({ prompt: next.title })
  }

  function pickFile(accept: 'image/*' | 'video/*') {
    if (!input.current) return
    input.current.accept = accept === 'video/*' ? 'video/*,.mp4,.mov,.m4v,.webm' : accept
    input.current.value = ''
    input.current.click()
  }

  async function useFile(file?: File) {
    if (!file || !active) return
    currentCheck.current?.abort()
    setError('')
    setChecking(false)
    const isClip = file.type.startsWith('video/') || /\.(m4v|mov|mp4|webm)$/i.test(file.name)
    const isPhoto = file.type.startsWith('image/') || /\.(avif|gif|heic|heif|jpe?g|png|webp)$/i.test(file.name)
    if (!isClip && !isPhoto) {
      setError('Choose a photo, screenshot, or video file.')
      return
    }
    if (isClip && scenes.some((scene, index) => index !== step && scene.media?.kind === 'video')) {
      setError('Use one clip per recap. Replace the earlier clip or choose a photo for this memory.')
      return
    }
    if (!isClip && file.size > 40 * 1024 * 1024) {
      setError('Choose an image under 40 MB.')
      return
    }
    const check = new AbortController()
    currentCheck.current = check
    setChecking(true)
    try {
      await checkMedia(file, isClip, check.signal)
      if (check.signal.aborted) return
      const isScreenshot = idea?.id === 'screenshot' || /screen.?shot|screen.?capture/i.test(file.name)
      const kind = isClip ? 'video' : isScreenshot ? 'screenshot' : 'image'
      updateScene({ media: { kind, src: file } })
    } catch {
      if (!check.signal.aborted) setError(isClip ? 'This clip couldn’t open. Try an H.264 MP4 or WebM.' : 'This image couldn’t open. Try a JPG or PNG.')
    } finally {
      if (!check.signal.aborted) setChecking(false)
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    void useFile(event.dataTransfer.files[0])
  }

  if (view === 'reveal') {
    const soundtrack = musicChoice.kind === 'upload' ? musicChoice.track.source :
      SOUNDTRACKS.find(({ id }) => musicChoice.kind === 'library' && id === musicChoice.id)?.src
    return <Reveal memories={readyMemories} look={look} soundtrack={soundtrack} loopSoundtrack={musicChoice.kind === 'library'} onClose={showMemories} onReview={showReview} onMakeRecap={onMakeRecap} />
  }

  return (
    <main className="workshop">
      <nav className="workshop-nav" aria-label="Recap progress">
        <ol>
          <li>
            <button type="button" aria-current={view !== 'review' ? 'step' : undefined} disabled={checking} onClick={showMemories}>
              <BookImage size={17} aria-hidden="true" /> Memories
            </button>
          </li>
          <li>
            <button type="button" aria-current={view === 'review' ? 'step' : undefined} disabled={checking} onClick={showReview}>
              <Film size={17} aria-hidden="true" /> Review
            </button>
          </li>
        </ol>
      </nav>

      {view === 'review' ? (
        <Review
          scenes={reviewScenes}
          heading={heading}
          example={example}
          musicChoice={musicChoice}
          onMusicChange={setMusicChoice}
          look={look}
          onLookChange={setLook}
          effect={effect}
          onEffectChange={setEffect}
          onEdit={showMemories}
        />
      ) : view === 'memories' || !active ? (
        <MemoriesBoard
          memories={scenes}
          heading={heading}
          readyCount={readyMemories.length}
          onReveal={showReveal}
          onAdd={addCustomMemory}
          onApplyStory={() => form.setFieldValue('scenes', applyStoryTemplate)}
          onEdit={(index) => editMemory(index, true)}
          onMove={moveMemory}
          onRemove={removeMemory}
        />
      ) : (
        <div className="workshop-grid workshop-enter" key={active.id}>
          <section className="memory-form" aria-labelledby="memory-heading">
            <div className="workshop-overline"><span /> Memory {step + 1}{fromMemories && ` of ${scenes.length}`}</div>
            <h1 id="memory-heading" className="workshop-heading" ref={heading} tabIndex={-1}>{prompt?.title ?? idea?.title ?? 'Make it yours.'}</h1>
            <p className="workshop-copy">
              {prompt?.hint ?? idea?.hint ?? 'Give this moment a title, tell its story, or add something from your camera roll.'}
              {!fromMemories && step === 0 && ' One photo or caption is enough.'}
            </p>
            {prompt ? (
              <button type="button" className="text-button swap-button" onClick={swapPrompt}><Shuffle size={16} aria-hidden="true" /> Swap prompt</button>
            ) : (
              <form.Field name={`scenes[${step}].prompt` as const}>
                {(field) => (
                  <div className="caption-field custom-memory-title">
                    <label htmlFor="memory-title">{active.story === 'chapter' ? 'Chapter title' : 'Memory title'} <span>Optional</span></label>
                    <input id="memory-title" value={field.state.value} maxLength={TITLE_LIMIT} placeholder={active.story === 'chapter' ? 'e.g. The year I started over' : 'Give this moment a name'} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
                  </div>
                )}
              </form.Field>
            )}

            <div
              className={`drop-zone${dragging ? ' drop-zone--active' : ''}${active.media ? ' drop-zone--selected' : ''}`}
              aria-busy={checking}
              onDragEnter={(event) => {
                event.preventDefault()
                if (event.dataTransfer.types.includes('Files')) {
                  dragDepth.current++
                  setDragging(true)
                }
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragLeave={() => {
                dragDepth.current = Math.max(0, dragDepth.current - 1)
                if (!dragDepth.current) setDragging(false)
              }}
              onDrop={onDrop}
            >
              <input ref={input} hidden type="file" aria-label="Choose media" onChange={(event) => void useFile(event.target.files?.[0])} />
              <div className="drop-label">
                <span className="drop-icon">{active.media ? <Check size={20} aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}</span>
                <div className="drop-label-text">
                  <strong>{checking ? 'Opening your file…' : active.media ? fileLabel(active.media) : 'Add a memory'}</strong>
                  <span>{active.media ? active.media.kind === 'video' ? `Your recap uses the first ${MAX_CLIP_DURATION} seconds at most.` : 'Ready to use in your recap.' : 'Drop a photo, screenshot, or video clip here.'}</span>
                </div>
                {active.media && <button type="button" className="icon-button remove-media" aria-label="Remove media" disabled={checking} onClick={() => { setError(''); updateScene({ media: undefined }) }}><X size={18} aria-hidden="true" /></button>}
              </div>
              <div className="media-actions">
                <button type="button" className="button button--compact button--secondary" disabled={checking} onClick={() => pickFile('image/*')}><ImagePlus size={17} aria-hidden="true" /> {active.media ? 'Choose photo' : 'Add photo'}</button>
                <button type="button" className="button button--compact button--secondary" disabled={checking} onClick={() => pickFile('video/*')}><Film size={17} aria-hidden="true" /> {active.media ? 'Choose clip' : 'Add clip'}</button>
                {active.media && active.media.kind !== 'video' && (
                  <button type="button" className="text-button screenshot-toggle" aria-pressed={active.media.kind === 'screenshot'} onClick={() => {
                    const media = active.media!
                    updateScene({ media: { ...media, kind: media.kind === 'screenshot' ? 'image' : 'screenshot' } })
                  }}><ScanLine size={16} aria-hidden="true" /> Fit screenshot</button>
                )}
              </div>
            </div>
            {error && <p className="inline-error" role="alert">{error}</p>}

            <form.Field name={`scenes[${step}].caption` as const}>
              {(field) => (
                <div className="caption-field">
                  <label htmlFor="memory-caption">Caption <span>Optional</span></label>
                  <div className="caption-input">
                    <textarea id="memory-caption" rows={2} maxLength={CAPTION_LIMIT} autoComplete="off" placeholder={idea?.captionPlaceholder ?? 'What’s the story behind it?'} value={field.state.value} onChange={(event) => field.handleChange(event.target.value)} onBlur={field.handleBlur} />
                    <span aria-hidden="true">{field.state.value.length}/{CAPTION_LIMIT}</span>
                  </div>
                </div>
              )}
            </form.Field>

            <div className="step-actions">
              {fromMemories ? (
                <button type="button" className="button button--primary" disabled={checking} onClick={showMemories}>Done</button>
              ) : (
                <>
                  {hasMemories && <button type="button" className="button button--primary" disabled={checking} onClick={showReveal}>Reveal my 2026</button>}
                  <button type="button" className={hasMemories ? 'text-button' : 'button button--primary'} disabled={checking} onClick={continueGuidedMemory}>
                    {continueLabel}
                  </button>
                </>
              )}
              {step > 0 && !fromMemories && <button type="button" className="text-button" disabled={checking} onClick={() => editMemory(step - 1)}>Back</button>}
            </div>
            <div className="private-note"><LockKeyhole size={14} aria-hidden="true" /> Your files stay on this device while you edit.</div>
          </section>
          <aside className="preview-column" aria-label="Memory preview">
            <MemoryCard scene={active} />
          </aside>
        </div>
      )}
    </main>
  )
}

function fileLabel(media: Media) {
  return typeof media.src === 'string' ? 'Example photo' : media.src.name
}

function checkMedia(file: File, video: boolean, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const element = video ? document.createElement('video') : new Image()
    const ready = video ? 'loadedmetadata' : 'load'
    const timer = window.setTimeout(() => finish(false), 12_000)
    const onReady = () => finish(!(element instanceof HTMLVideoElement) || (element.videoWidth > 0 && element.videoHeight > 0))
    const onError = () => finish(false)
    function finish(ok: boolean) {
      clearTimeout(timer)
      signal.removeEventListener('abort', onError)
      element.removeEventListener(ready, onReady)
      element.removeEventListener('error', onError)
      element.removeAttribute('src')
      if (element instanceof HTMLVideoElement) element.load()
      URL.revokeObjectURL(url)
      if (ok) resolve()
      else reject(new Error('Media could not be read'))
    }
    if (element instanceof HTMLVideoElement) element.preload = 'metadata'
    signal.addEventListener('abort', onError, { once: true })
    element.addEventListener(ready, onReady, { once: true })
    element.addEventListener('error', onError, { once: true })
    element.src = url
  })
}

function MemoryCard({ scene }: { scene: Memory }) {
  const { media } = scene
  const url = useMemoryMediaUrl(media?.src)
  const title = memoryHeading(scene)
  const caption = scene.caption.trim()
  const hasCaption = Boolean(caption && caption !== title)

  return (
    <div className="editor-preview editor-preview--inset">
      <div className="preview-shell">
        <div className={`memory-card${url ? ' memory-card--media' : ''}`}>
          {url && media && (media.kind === 'video'
            ? <MemoryClip key={url} url={url} />
            : <FramedPhoto key={url} src={url} kind={media.kind} />)}
          <div className="memory-card-top"><span>MY YEAR</span><span>2026</span></div>
          {!url && <Camera className="memory-card-camera" size={34} strokeWidth={1.15} aria-hidden="true" />}
          <div className="memory-card-copy">
            {hasCaption && <div className="memory-card-heading">{title}</div>}
            <div className="memory-card-title">{hasCaption ? caption : title}</div>
          </div>
        </div>
      </div>
      <span className="preview-label">Scene preview <span>9:16</span></span>
    </div>
  )
}

function MemoryClip({ url }: { url: string }) {
  const player = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')

  async function toggleClip() {
    const video = player.current
    if (!video) return
    if (!video.paused) {
      video.pause()
      return
    }

    setError('')
    if (video.ended || video.currentTime >= MAX_CLIP_DURATION) video.currentTime = 0
    try {
      await video.play()
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setError('This clip couldn’t play. Try choosing another video.')
      }
    }
  }

  return (
    <>
      <video
        ref={player}
        src={url}
        muted
        playsInline
        preload="auto"
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setError('This clip couldn’t play. Try choosing another video.')}
        onTimeUpdate={({ currentTarget: video }) => {
          if (!video.paused && video.currentTime >= MAX_CLIP_DURATION) {
            video.pause()
            video.currentTime = MAX_CLIP_DURATION
          }
        }}
      />
      <button className="button button--compact memory-clip-play" type="button" onClick={() => void toggleClip()}>
        {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
        {playing ? 'Pause clip' : 'Play clip'}
      </button>
      {error && <p className="preview-error memory-clip-error" role="alert">{error}</p>}
    </>
  )
}
