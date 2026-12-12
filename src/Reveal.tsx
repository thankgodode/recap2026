import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, Download, LoaderCircle, Pause, Play, Share2, Volume2, VolumeX, X } from 'lucide-react'
import { FramedPhoto } from './FramedPhoto'
import { memoryIdea, useMemoryMediaUrl } from './memories'
import type { Memory } from './memories'
import { createRecapCover } from './recapCover'
import { MAX_CLIP_DURATION } from './video'
import type { Look } from './video'
import './reveal.css'

type RevealProps = {
  memories: Memory[]
  look: Look
  soundtrack?: File | string
  loopSoundtrack: boolean
  onClose: () => void
  onReview: () => void
  onMakeRecap?: () => void
}

export function Reveal({ memories, look, soundtrack, loopSoundtrack, onClose, onReview, onMakeRecap }: RevealProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const coverHeading = useRef<HTMLHeadingElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const [index, setIndex] = useState(0)
  const [storyVisible, setStoryVisible] = useState(false)
  const [soundOff, setSoundOff] = useState(false)
  const [audible, setAudible] = useState(false)
  const soundtrackUrl = useMemoryMediaUrl(soundtrack)
  const [coverId, setCoverId] = useState(() => (memories.find(({ media }) => media) ?? memories[0])?.id)
  const memory = memories[index]
  const inStory = Boolean(memory)
  const selected = memories.find(({ id }) => id === coverId) ?? memories[0]
  const chapter = memories.find(({ story, prompt }) => story === 'chapter' && prompt.trim())?.prompt.trim() ?? ''
  const revealCaption = hasScreenshotCaption(memory)
  const captionHidden = revealCaption && !storyVisible
  const title = memory ? captionHidden ? 'The screenshot I kept' : memoryTitle(memory) : ''
  const caption = memory && !captionHidden && memory.caption.trim() !== title ? memory.caption.trim() : ''
  const hasPrevious = index > 0 || storyVisible

  useEffect(() => {
    const overlay = dialog.current
    if (!overlay) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    overlay.showModal()
    closeButton.current?.focus()
    return () => {
      overlay.close()
      document.body.style.overflow = previousOverflow
    }
  }, [])

  useEffect(() => {
    if (!memory) coverHeading.current?.focus({ preventScroll: true })
  }, [memory])

  useEffect(() => {
    const element = audio.current
    if (!element || !inStory || soundOff) return
    void element.play().catch(() => undefined)
    return () => element.pause()
  }, [inStory, soundOff, soundtrackUrl])

  function toggleSoundtrack() {
    const element = audio.current
    if (!element) return
    if (!element.paused) {
      setSoundOff(true)
      element.pause()
    } else {
      setSoundOff(false)
      void element.play().catch(() => undefined)
    }
  }

  function advance() {
    if (!memory) return
    const element = audio.current
    if (!soundOff && element?.paused && !element.ended && (revealCaption && !storyVisible || index < memories.length - 1)) {
      void element.play().catch(() => undefined)
    }
    if (revealCaption && !storyVisible) {
      setStoryVisible(true)
      return
    }
    setStoryVisible(false)
    setIndex(index + 1)
  }

  function previous() {
    if (storyVisible) {
      setStoryVisible(false)
      return
    }
    if (index === 0) return
    setStoryVisible(hasScreenshotCaption(memories[index - 1]))
    setIndex(index - 1)
  }

  function handleKeys(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
    if (event.target instanceof HTMLElement && event.target.closest('.reveal-cover-options')) return
    if (event.key === 'ArrowRight' && memory) {
      event.preventDefault()
      advance()
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      previous()
    }
  }

  const nextLabel = revealCaption && !storyVisible ? 'Reveal the story' : index === memories.length - 1 ? 'Choose a cover' : 'Next memory'

  return (
    <dialog
      className="recap-reveal reveal-dialog"
      ref={dialog}
      aria-label="Reveal my 2026"
      onKeyDown={handleKeys}
      onCancel={(event) => { event.preventDefault(); onClose() }}
    >
      {soundtrackUrl && <audio ref={audio} src={soundtrackUrl} loop={loopSoundtrack} preload="none" onPlaying={() => setAudible(true)} onPause={() => setAudible(false)} onEnded={() => setAudible(false)} />}
      <div className={`reveal-stage${memory ? '' : ' reveal-stage--cover'}`}>
        <span className="reveal-announcement" aria-live="polite" aria-atomic="true">
          {memory && `Memory ${index + 1} of ${memories.length}. ${title}${caption ? `. ${caption}` : ''}`}
        </span>
        <header className="reveal-toolbar">
          {hasPrevious ? (
            <button type="button" className="icon-button reveal-icon" aria-label="Previous memory" onClick={previous}><ArrowLeft size={21} aria-hidden="true" /></button>
          ) : <span />}
          {memory ? (
            <progress className="reveal-progress" value={index + 1} max={memories.length} aria-label={`Memory ${index + 1} of ${memories.length}`} />
          ) : <span />}
          <div className="reveal-toolbar-actions">
            {memory && soundtrackUrl && (
              <button type="button" className="icon-button reveal-icon" aria-label={audible ? 'Mute soundtrack' : 'Play soundtrack'} onClick={toggleSoundtrack}>
                {audible ? <Volume2 size={20} aria-hidden="true" /> : <VolumeX size={20} aria-hidden="true" />}
              </button>
            )}
            <button type="button" className="icon-button reveal-icon" ref={closeButton} aria-label="Close reveal" onClick={onClose}><X size={22} aria-hidden="true" /></button>
          </div>
        </header>

        {memory ? (
          <RevealMemory
            key={memory.id}
            memory={memory}
            look={look}
            title={title}
            caption={caption}
            nextLabel={nextLabel}
            onAdvance={advance}
          />
        ) : selected ? (
          <section className="reveal-picker">
            <h1 ref={coverHeading} tabIndex={-1}>Which moment would you put on the cover?</h1>
            {memories.length > 1 && (
              <div className="reveal-cover-options" role="group" aria-label="Cover memory">
                {memories.map((choice, position) => (
                  <CoverChoice key={choice.id} memory={choice} position={position} selected={choice.id === selected.id} onSelect={() => setCoverId(choice.id)} />
                ))}
              </div>
            )}
            <CoverOutput key={selected.id} memory={selected} chapter={chapter} look={look} onMakeRecap={onMakeRecap} />
            <button type="button" className="text-button reveal-review" onClick={onReview}>Review video <ArrowRight size={15} aria-hidden="true" /></button>
          </section>
        ) : (
          <section className="reveal-picker">
            <h1 ref={coverHeading} tabIndex={-1}>Add a memory to start your story.</h1>
            <button type="button" className="button button--primary" onClick={onClose}>Back to memories</button>
          </section>
        )}
      </div>
    </dialog>
  )
}

function memoryTitle(memory: Memory) {
  return (memory.starter === undefined ? memory.prompt.trim() : '') || memoryIdea(memory)?.title || memory.caption.trim() || 'A moment from 2026'
}

function hasScreenshotCaption(memory?: Memory) {
  return memory?.media?.kind === 'screenshot' && Boolean(memory.caption.trim())
}

type RevealMemoryProps = {
  memory: Memory
  look: Look
  title: string
  caption: string
  nextLabel: string
  onAdvance: () => void
}

function RevealMemory({ memory, look, title, caption, nextLabel, onAdvance }: RevealMemoryProps) {
  const { media } = memory
  const url = useMemoryMediaUrl(media?.src)
  const video = useRef<HTMLVideoElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const clip = media?.kind === 'video'
  const screenshot = media?.kind === 'screenshot'

  useEffect(() => {
    if (document.activeElement === document.body) next.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const element = video.current
    return () => element?.pause()
  }, [url])

  function capClip() {
    const element = video.current
    if (!element || element.currentTime < MAX_CLIP_DURATION) return
    element.pause()
    if (element.currentTime > MAX_CLIP_DURATION) element.currentTime = MAX_CLIP_DURATION
  }

  async function toggleClip() {
    const element = video.current
    if (!element) return
    if (!element.paused) {
      element.pause()
      return
    }
    if (element.ended || element.currentTime >= MAX_CLIP_DURATION) element.currentTime = 0
    try {
      await element.play()
    } catch {
      setFailed(true)
    }
  }

  return (
    <section className={`reveal-memory reveal-memory--${look}${screenshot ? ' reveal-memory--screenshot' : ''}${url && !failed ? ' reveal-memory--media' : ''}`}>
      <div className="reveal-tap-area" onClick={onAdvance}>
        {url && media && !failed && (media.kind === 'video' ? (
          <video
            ref={video}
            className="reveal-asset"
            src={url}
            muted
            playsInline
            autoPlay={!window.matchMedia('(prefers-reduced-motion: reduce)').matches}
            preload="metadata"
            aria-hidden="true"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onTimeUpdate={capClip}
            onError={() => setFailed(true)}
          />
        ) : (
          <FramedPhoto key={url} src={url} kind={media.kind} onError={() => setFailed(true)} />
        ))}
        <div className="reveal-memory-copy">
          <h1>{title}</h1>
          {caption && <p className="reveal-caption">{caption}</p>}
        </div>
      </div>
      <div className="reveal-memory-actions">
        {clip && url && !failed && (
          <button className="icon-button reveal-icon" type="button" aria-label={playing ? 'Pause clip' : 'Play clip'} onClick={() => void toggleClip()}>
            {playing ? <Pause size={19} aria-hidden="true" /> : <Play size={19} aria-hidden="true" />}
          </button>
        )}
        <button className="button button--primary" type="button" ref={next} onClick={onAdvance}>{nextLabel} <ArrowRight size={18} aria-hidden="true" /></button>
      </div>
    </section>
  )
}

function CoverChoice({ memory, position, selected, onSelect }: { memory: Memory; position: number; selected: boolean; onSelect: () => void }) {
  const url = useMemoryMediaUrl(memory.media?.src)
  const label = memoryTitle(memory)
  return (
    <button type="button" className="reveal-cover-choice" aria-label={`${position + 1}. ${label}`} aria-pressed={selected} onClick={onSelect}>
      {url && (memory.media?.kind === 'video' ? (
        <video src={url} muted playsInline preload="metadata" aria-hidden="true" />
      ) : <img src={url} alt="" loading="lazy" />)}
      <span>{label}</span>
    </button>
  )
}

function CoverOutput({ memory, chapter, look, onMakeRecap }: { memory: Memory; chapter: string; look: Look; onMakeRecap?: () => void }) {
  const [cover, setCover] = useState<{ file: File; url: string }>()
  const [failure, setFailure] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [sharing, setSharing] = useState(false)
  const [shareHelp, setShareHelp] = useState(false)
  const canShare = Boolean(cover && window.isSecureContext && typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' && navigator.canShare({ files: [cover.file] }))

  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    void createRecapCover(memory, chapter, look, controller.signal).then((file) => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(file)
      setCover({ file, url })
    }).catch(() => {
      if (!controller.signal.aborted) setFailure(true)
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [attempt, chapter, look, memory])

  async function shareCover() {
    if (!cover || !canShare || sharing) return
    setSharing(true)
    try {
      await navigator.share({ files: [cover.file] })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setShareHelp(true)
    } finally {
      setSharing(false)
    }
  }

  return (
    <>
      <div className="reveal-cover-preview" aria-busy={!failure && !cover}>
        {cover ? <img src={cover.url} alt="Your 2026 cover" /> : failure ? (
          <div className="reveal-cover-status">
            <p role="status">The cover couldn’t be made.</p>
            <button type="button" className="text-button" onClick={() => { setFailure(false); setAttempt(attempt + 1) }}>Try again</button>
          </div>
        ) : (
          <div className="reveal-cover-status" role="status"><LoaderCircle className="spinner" size={20} aria-hidden="true" /> Making your cover…</div>
        )}
      </div>
      {onMakeRecap && (
        <button type="button" className="button button--primary reveal-make-recap" onClick={onMakeRecap}>
          Make my recap <ArrowRight size={18} aria-hidden="true" />
        </button>
      )}
      {cover && (
        <div className="reveal-cover-actions">
          {canShare && <button type="button" className={`button ${onMakeRecap ? 'button--secondary' : 'button--primary'}`} disabled={sharing} onClick={() => void shareCover()}><Share2 size={17} aria-hidden="true" /> Share cover</button>}
          <a className={`button ${canShare || onMakeRecap ? 'button--secondary' : 'button--primary'}`} href={cover.url} download={cover.file.name}><Download size={17} aria-hidden="true" /> Download cover</a>
        </div>
      )}
      {shareHelp && <p className="reveal-share-help" role="status">Download the cover to post it in WhatsApp or X.</p>}
    </>
  )
}
