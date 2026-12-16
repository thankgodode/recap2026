import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Blend, Download, Film, LoaderCircle, Monitor, Pause, Play, Scaling, SlidersHorizontal, Sparkles, Sun, Volume2 } from 'lucide-react'
import { useBackgroundExport } from './backgroundExport'
import { LOOKS } from './memories'
import { prepareMusic, soundtrackForDuration } from './music'
import type { MusicTrack, SoundtrackChoice } from './music'
import { SOUNDTRACKS } from './musicLibrary'
import { SoundtrackPicker } from './SoundtrackPicker'
import { HEIGHT, WIDTH, prepareRecap } from './video'
import type { Look, MotionEffect, PreparedRecap, Scene } from './video'

type ReviewProps = {
  scenes: Scene[]
  heading: RefObject<HTMLHeadingElement | null>
  example: boolean
  musicChoice: SoundtrackChoice
  onMusicChange: (music: SoundtrackChoice) => void
  look: Look
  onLookChange: (look: Look) => void
  effect: MotionEffect
  onEffectChange: (effect: MotionEffect) => void
  onEdit: () => void
}

const effects = [
  { value: 'highlight-reel', label: 'Highlight reel', Icon: Film },
  { value: 'fade', label: 'Soft fade', Icon: Blend },
  { value: 'zoom', label: 'Slow zoom', Icon: Scaling },
  { value: 'light-leak', label: 'Light leak', Icon: Sun },
] as const

export function Review({ scenes, heading, example, musicChoice, onMusicChange, look, onLookChange, effect, onEffectChange, onEdit }: ReviewProps) {
  const [prepared, setPrepared] = useState<PreparedRecap>()
  const [prepareError, setPrepareError] = useState('')
  const [musicError, setMusicError] = useState('')
  const [readingMusic, setReadingMusic] = useState(false)
  const [extendingMusic, setExtendingMusic] = useState(false)
  const [auditionMusic, setAuditionMusic] = useState<MusicTrack>()
  const [libraryLoad, setLibraryLoad] = useState<{ choice: SoundtrackChoice; track?: MusicTrack; error?: string }>()
  const [previewPause, setPreviewPause] = useState(0)
  const activeMusic = useRef<AbortController | null>(null)
  const musicInput = useRef<HTMLInputElement>(null)
  const audioContext = useRef<AudioContext | null>(null)
  const background = useBackgroundExport()
  const getAudioContext = useCallback(() => audioContext.current ??= new AudioContext(), [])
  const library = musicChoice.kind === 'library' ? SOUNDTRACKS.find(({ id }) => id === musicChoice.id) : undefined
  const libraryResult = libraryLoad?.choice === musicChoice ? libraryLoad : undefined
  const loadingLibrary = Boolean(library && !libraryResult)
  const music = musicChoice.kind === 'upload' ? musicChoice.track : libraryResult?.track
  const loopMusic = Boolean(library)
  const preparingMusic = readingMusic || extendingMusic || loadingLibrary
  const musicBlocked = preparingMusic || (musicChoice.kind !== 'none' && !music)
  const soundtrack = useMemo(() => music && prepared ? soundtrackForDuration(music, prepared.duration, loopMusic) : undefined, [music, prepared, loopMusic])

  useEffect(() => {
    if (!library || !scenes.length) return
    const controller = new AbortController()
    const { src, name } = library
    async function load() {
      try {
        const response = await fetch(src, { signal: controller.signal })
        if (!response.ok) throw new Error('Soundtrack unavailable')
        const audio = await response.blob()
        const file = new File([audio], name, { type: audio.type })
        const track = await prepareMusic(file, controller.signal)
        if (!controller.signal.aborted) setLibraryLoad({ choice: musicChoice, track })
      } catch {
        if (!controller.signal.aborted) {
          setLibraryLoad({ choice: musicChoice, error: 'The soundtrack couldn’t load. Try choosing it again or pick another track.' })
        }
      }
    }
    void load()
    return () => controller.abort()
  }, [library, musicChoice, scenes.length])

  useEffect(() => {
    if (!scenes.length) return
    const controller = new AbortController()
    let instance: PreparedRecap | undefined
    void prepareRecap(scenes, controller.signal).then((result) => {
      if (controller.signal.aborted) result.dispose()
      else {
        instance = result
        setPrepared(result)
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setPrepareError(message(error, 'We couldn’t prepare this video. Try a different file.'))
    })
    return () => {
      controller.abort()
      instance?.dispose()
    }
  }, [scenes])

  useEffect(() => () => {
    activeMusic.current?.abort()
    const context = audioContext.current
    audioContext.current = null
    if (context) void context.close().catch(() => undefined)
  }, [])

  useEffect(() => {
    if (musicChoice.kind !== 'upload' || !music || !prepared || Math.min(music.sourceDuration, prepared.duration) <= music.buffer.duration + 0.01) {
      setExtendingMusic(false)
      return
    }
    const controller = new AbortController()
    setExtendingMusic(true)
    void prepareMusic(music.source, controller.signal, prepared.duration).then((track) => {
      if (!controller.signal.aborted) onMusicChange({ kind: 'upload', track })
    }).catch(() => {
      if (!controller.signal.aborted) setMusicError('The soundtrack couldn’t be extended for these memories.')
    }).finally(() => {
      if (!controller.signal.aborted) setExtendingMusic(false)
    })
    return () => controller.abort()
  }, [music, musicChoice.kind, prepared, onMusicChange])

  function changeSoundtrack(choice: SoundtrackChoice) {
    setAuditionMusic(undefined)
    setMusicError('')
    onMusicChange(choice)
  }

  function chooseMusic() {
    // Request audio playback in the click gesture, before the file picker opens.
    try {
      const context = getAudioContext()
      if (context.state !== 'running') void context.resume().catch(() => undefined)
    } catch {
      // The preview can retry from its play control.
    }
    musicInput.current?.click()
  }

  async function addMusic(source?: File) {
    if (!source || activeMusic.current || background.uploading) return
    const controller = new AbortController()
    activeMusic.current = controller
    setMusicError('')
    setReadingMusic(true)
    try {
      const track = await prepareMusic(source, controller.signal, prepared?.duration)
      if (!controller.signal.aborted) {
        setAuditionMusic(track)
        onMusicChange({ kind: 'upload', track })
      }
    } catch (error) {
      if (!controller.signal.aborted) setMusicError(message(error, 'We couldn’t open this music file.'))
    } finally {
      activeMusic.current = null
      if (!controller.signal.aborted) setReadingMusic(false)
    }
  }

  const canStart = scenes.length > 0 && !background.running && !background.uploading && !background.job
  const showBackground = scenes.length > 0 || background.running || background.uploading || background.job || background.error

  return (
    <div className={`workshop-grid workshop-enter review-grid${scenes.length ? ' review-grid--populated' : ''}`}>
      <section className="review-details" aria-labelledby="review-heading">
        <div className="workshop-overline"><span /> {example ? 'Example recap' : 'Final review'}</div>
        <h1 id="review-heading" className="workshop-heading review-heading" ref={heading} tabIndex={-1}>Your year, <em>in motion.</em></h1>
        <p className="workshop-copy">{scenes.length ? 'Play it back, choose a look, and save a video you can post to WhatsApp Status or X.' : 'Add a photo, short clip, or caption to at least one memory to make your recap.'}</p>
        {!!scenes.length && (
          <>
            <div className="look-label"><SlidersHorizontal size={17} aria-hidden="true" /> Choose a look</div>
            <div className="look-options" role="group" aria-label="Video filters">
              {LOOKS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  className={`look-button look-button--${value}`}
                  aria-pressed={look === value}
                  disabled={background.uploading}
                  onClick={() => onLookChange(value)}
                ><span className="look-swatch" aria-hidden="true" />{label}</button>
              ))}
            </div>
            <div className="look-label effect-label"><Sparkles size={17} aria-hidden="true" /> Effects</div>
            <div className="look-options" role="group" aria-label="Motion effects">
              {effects.map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  className={`look-button effect-button effect-button--${value}`}
                  aria-pressed={effect === value}
                  disabled={background.uploading}
                  onClick={() => onEffectChange(value)}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
            <div className="music-settings">
              <input
                ref={musicInput}
                type="file"
                accept="audio/*,.mp3,.m4a,.wav"
                hidden
                aria-label="Choose a music file"
                onChange={(event) => {
                  const source = event.target.files?.[0]
                  event.target.value = ''
                  void addMusic(source)
                }}
              />
              <SoundtrackPicker
                selectedId={library?.id}
                name={library?.name ?? music?.name ?? 'No music'}
                busy={preparingMusic}
                disabled={readingMusic || extendingMusic || background.uploading}
                onSelect={(id) => changeSoundtrack({ kind: 'library', id })}
                onUpload={chooseMusic}
                onNone={() => changeSoundtrack({ kind: 'none' })}
                onPreviewStart={() => setPreviewPause((request) => request + 1)}
              />
              {(musicError || libraryResult?.error) && <p className="inline-error" role="alert">{musicError || libraryResult?.error}</p>}
            </div>
          </>
        )}
        {prepareError && <p className="inline-error" role="alert">{prepareError}</p>}
        {!!showBackground && (
          <section className="background-export" aria-label="Background export">
            {background.uploading && <p role="status">Sending memories to the video export server…</p>}
            {background.running && !background.uploading && (
              <>
                <p role="status">{background.reconnecting ? 'Reconnecting to your export…' : background.job?.state === 'queued' ? 'Waiting to render…' : 'Rendering in the background…'}</p>
                <progress value={background.job?.progress} max={1} aria-label="Background export progress" />
                <p>You can switch apps. Return here for the download.</p>
                <button type="button" className="text-button" disabled={background.cancelling} onClick={() => void background.cancel()}>Cancel background export</button>
              </>
            )}
            {background.downloadUrl && (
              <>
                <p role="status">Your background export is ready.</p>
                <div className="background-export-actions">
                  <a className="button button--primary" href={background.downloadUrl} download="my-2026-recap.mp4">
                    <Download size={18} aria-hidden="true" /> Download background MP4
                  </a>
                  <button type="button" className="text-button" onClick={background.dismiss}>Dismiss</button>
                </div>
              </>
            )}
            {(background.job?.state === 'failed' || background.job?.state === 'cancelled') && (
              <>
                <p className="inline-error" role="alert">{background.job.error || 'The background export stopped.'}</p>
                <button type="button" className="text-button" onClick={background.dismiss}>Dismiss</button>
              </>
            )}
            {!!scenes.length && (
              <div className="background-export-actions">
                {canStart && (
                  <button type="button" className="button button--primary" disabled={background.available !== true || musicBlocked} onClick={() => void background.start(scenes, look, effect, music && { source: music.source, loop: loopMusic })}>
                    <Monitor size={18} aria-hidden="true" /> Export in background
                  </button>
                )}
                <button type="button" className="text-button" disabled={background.uploading} onClick={onEdit}>Edit memories</button>
              </div>
            )}
            {canStart && (
              <p role={background.available === true ? undefined : 'status'}>
                {background.available === true ? 'Sends these memories to the video export server.' :
                  background.available === false ? 'The background export host is unavailable.' : 'Checking the background export host…'}
              </p>
            )}
            {background.error && <p className="inline-error" role="alert">{background.error}</p>}
          </section>
        )}
        {!scenes.length && (
          <div className="step-actions review-actions">
            <button type="button" className="button button--primary" onClick={onEdit}>Add a memory</button>
          </div>
        )}
      </section>
      <aside className="preview-column" aria-label="Recap video preview">
        <div className="editor-preview editor-preview--review">
          <div className="preview-shell">
            {prepared ? (
              <PreviewPlayer recap={prepared} look={look} effect={effect} music={soundtrack} audition={music !== undefined && music === auditionMusic} getAudioContext={getAudioContext} loadingMusic={preparingMusic} pauseRequest={previewPause} />
            ) : (
              <div className="review-placeholder" role="status">
                {scenes.length && !prepareError ? <LoaderCircle className="spinner" aria-hidden="true" /> : <Film aria-hidden="true" />}
                {prepareError ? 'Preview unavailable' : scenes.length ? 'Preparing preview…' : 'Your preview goes here'}
              </div>
            )}
          </div>
          <span className="preview-label">Video preview <span>{prepared ? `${displaySeconds(prepared.duration)} SEC · ` : ''}9:16</span></span>
        </div>
      </aside>
    </div>
  )
}

type PreviewPlayback = { offset: number; startedAt: number; source?: AudioBufferSourceNode }

type PreviewProps = {
  recap: PreparedRecap
  look: Look
  effect: MotionEffect
  music?: AudioBuffer
  audition: boolean
  getAudioContext: () => AudioContext
  loadingMusic: boolean
  pauseRequest: number
}

const PREVIEW_FPS = 30
const PLAYHEAD_UPDATE_INTERVAL = 100

function PreviewPlayer({ recap, look, effect, music, audition, getAudioContext, loadingMusic, pauseRequest }: PreviewProps) {
  const { duration } = recap
  const canvas = useRef<HTMLCanvasElement>(null)
  const sound = useRef<AudioBufferSourceNode | null>(null)
  const playRequest = useRef(0)
  const previousPauseRequest = useRef(pauseRequest)
  const lastEffect = useRef(effect)
  const [time, setTime] = useState(0)
  const [playback, setPlayback] = useState<PreviewPlayback>()
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const playbackRef = useRef<PreviewPlayback | undefined>(undefined)
  const [error, setError] = useState('')
  const pausedTime = playback ? null : time

  const stopSound = useCallback(() => {
    playRequest.current++
    if (!sound.current) return
    sound.current.disconnect()
    sound.current.stop()
    sound.current = null
  }, [])

  const updatePlayback = useCallback((next?: PreviewPlayback) => {
    playbackRef.current = next
    setPlayback(next)
  }, [])

  const playMusic = useCallback((context: AudioContext, buffer: AudioBuffer, offset: number) => {
    stopSound()
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    const startedAt = context.currentTime
    source.start(startedAt, offset)
    sound.current = source
    updatePlayback({ offset, startedAt, source })
  }, [stopSound, updatePlayback])

  useEffect(() => {
    setTime(0)
    updatePlayback()
    setError('')

    if (music && audition) {
      try {
        const context = getAudioContext()
        if (context.state === 'running') playMusic(context, music, 0)
      } catch {
        // Leave Play with sound available if the browser needs another tap.
      }
    }
    return stopSound
  }, [audition, getAudioContext, music, playMusic, stopSound, updatePlayback])

  useEffect(() => {
    if (lastEffect.current === effect) return
    lastEffect.current = effect
    // Starting at the first frame shows transition effects even when the preview was scrubbed.
    if (!playbackRef.current) setTime(0)
  }, [effect])

  useEffect(() => {
    const surface = canvas.current
    if (!surface || !visible) return
    let cancelled = false
    let id = 0
    let lastFrame = -1
    let lastPlayheadUpdate = -Infinity

    async function paint(now: number) {
      if (document.hidden) return
      const next = playback ? previewTime(playback, duration, now / 1_000) : (pausedTime ?? 0)
      const playing = playback && next < duration
        && (!playback.source || playback.source.context.state === 'running')
      const frame = Math.floor(next * PREVIEW_FPS)
      if (playing && frame === lastFrame) {
        id = requestAnimationFrame((timestamp) => void paint(timestamp))
        return
      }
      lastFrame = frame

      try {
        await recap.render(surface!, next, look, playing ? 'playback' : 'preview', effect)
      } catch (error) {
        if (!cancelled && document.visibilityState !== 'hidden') {
          stopSound()
          setError(message(error, 'The preview couldn’t play.'))
          updatePlayback()
        }
        return
      }
      if (cancelled || document.visibilityState === 'hidden') return
      if (now - lastPlayheadUpdate >= PLAYHEAD_UPDATE_INTERVAL || next === duration) {
        setTime(next)
        lastPlayheadUpdate = now
      }
      if (playing) id = requestAnimationFrame((timestamp) => void paint(timestamp))
      else if (playback) {
        stopSound()
        setTime(next)
        updatePlayback()
      }
    }

    id = requestAnimationFrame((timestamp) => void paint(timestamp))
    return () => {
      cancelled = true
      cancelAnimationFrame(id)
    }
  }, [recap, look, effect, pausedTime, playback, stopSound, updatePlayback, duration, visible])

  useEffect(() => {
    const surface = canvas.current
    function releasePreview() {
      const current = playbackRef.current
      stopSound()
      if (current) {
        setTime(previewTime(current, duration))
        updatePlayback()
      }
      if (surface) recap.release(surface)
    }

    function onVisibilityChange() {
      const inForeground = document.visibilityState !== 'hidden'
      setVisible(inForeground)
      if (!inForeground) releasePreview()
    }

    if (previousPauseRequest.current !== pauseRequest) releasePreview()
    previousPauseRequest.current = pauseRequest
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [recap, duration, pauseRequest, stopSound, updatePlayback])

  useEffect(() => {
    const surface = canvas.current
    return () => { if (surface) recap.release(surface) }
  }, [recap])

  function pausePlayback(next: number) {
    stopSound()
    setTime(next)
    updatePlayback()
  }

  async function togglePlayback() {
    if (loadingMusic) return
    if (playback) {
      pausePlayback(previewTime(playback, duration))
      return
    }

    setError('')
    const offset = time >= duration ? 0 : time
    if (!music) {
      updatePlayback({ offset, startedAt: performance.now() / 1_000 })
      return
    }

    const request = ++playRequest.current
    try {
      const context = getAudioContext()
      if (context.state !== 'running') await context.resume()
      if (request === playRequest.current) playMusic(context, music, offset)
    } catch {
      if (request === playRequest.current) setError('Music couldn’t play. Try Play with sound again.')
    }
  }

  return (
    <div className="recap-player">
      <canvas ref={canvas} width={WIDTH / 2} height={HEIGHT / 2} aria-label="Preview of your recap video" />
      {music && !playback && !loadingMusic && (
        <button className="button button--compact preview-sound-play" type="button" onClick={() => void togglePlayback()}>
          <Volume2 size={17} aria-hidden="true" /> Play with sound
        </button>
      )}
      {error && <div className="preview-error" role="alert">{error}</div>}
      <div className="player-controls">
        <button type="button" className="player-toggle" disabled={loadingMusic} aria-label={playback ? 'Pause preview' : 'Play preview'} onClick={() => void togglePlayback()}>{playback ? <Pause size={17} fill="currentColor" aria-hidden="true" /> : <Play size={17} fill="currentColor" aria-hidden="true" />}</button>
        <input type="range" min={0} max={duration} step={1 / PREVIEW_FPS} value={time} aria-label="Video position" onChange={(event) => pausePlayback(Number(event.target.value))} />
        <span>0:{String(Math.floor(time)).padStart(2, '0')}</span>
      </div>
    </div>
  )
}

function previewTime(playback: PreviewPlayback, duration: number, now = performance.now() / 1_000) {
  const elapsed = (playback.source?.context.currentTime ?? now) - playback.startedAt
  return Math.min(duration, Math.max(0, playback.offset + elapsed))
}

function displaySeconds(duration: number) {
  return Math.round(duration * 10) / 10
}

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}
