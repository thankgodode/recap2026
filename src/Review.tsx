import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Blend, Film, LoaderCircle, Monitor, Pause, Play, Scaling, SlidersHorizontal, Sparkles, Sun, Volume2 } from 'lucide-react'
import { useBackgroundExport } from './backgroundExport'
import { ExportActions, recapFilename } from './ExportActions'
import { LOOKS } from './memories'
import { prepareMusic, soundtrackForDuration } from './music'
import type { MusicTrack, SoundtrackChoice } from './music'
import { SOUNDTRACKS } from './musicLibrary'
import { SoundtrackPicker } from './SoundtrackPicker'
import { HEIGHT, WIDTH, exportRecap, prepareRecap } from './video'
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
  { value: 'fade', label: 'Soft fade', Icon: Blend },
  { value: 'zoom', label: 'Slow zoom', Icon: Scaling },
  { value: 'light-leak', label: 'Light leak', Icon: Sun },
] as const

const exportMessages = {
  working: 'Creating MP4…',
  paused: 'Export paused. Return to this tab to continue.',
  recovering: 'Recovering your export…',
}

export function Review({ scenes, heading, example, musicChoice, onMusicChange, look, onLookChange, effect, onEffectChange, onEdit }: ReviewProps) {
  const [prepared, setPrepared] = useState<PreparedRecap>()
  const [prepareError, setPrepareError] = useState('')
  const [actionError, setActionError] = useState('')
  const [progress, setProgress] = useState<number>()
  const [exportStage, setExportStage] = useState<keyof typeof exportMessages>('working')
  const [file, setFile] = useState<File>()
  const [downloadUrl, setDownloadUrl] = useState('')
  const [musicError, setMusicError] = useState('')
  const [readingMusic, setReadingMusic] = useState(false)
  const [extendingMusic, setExtendingMusic] = useState(false)
  const [auditionMusic, setAuditionMusic] = useState<MusicTrack>()
  const [libraryLoad, setLibraryLoad] = useState<{ choice: SoundtrackChoice; track?: MusicTrack; error?: string }>()
  const [previewPause, setPreviewPause] = useState(0)
  const activeExport = useRef<AbortController | null>(null)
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
  const musicBlocked = preparingMusic || Boolean(libraryResult?.error)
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
      activeExport.current?.abort()
      activeExport.current = null
      instance?.dispose()
    }
  }, [scenes])

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setDownloadUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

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

  function clearExport() {
    setFile(undefined)
    setDownloadUrl('')
    setActionError('')
  }

  function changeSoundtrack(choice: SoundtrackChoice) {
    setAuditionMusic(undefined)
    setMusicError('')
    onMusicChange(choice)
    clearExport()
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
    if (!source || activeMusic.current || activeExport.current) return
    const controller = new AbortController()
    activeMusic.current = controller
    setMusicError('')
    setReadingMusic(true)
    try {
      const track = await prepareMusic(source, controller.signal, prepared?.duration)
      if (!controller.signal.aborted) {
        setAuditionMusic(track)
        onMusicChange({ kind: 'upload', track })
        clearExport()
      }
    } catch (error) {
      if (!controller.signal.aborted) setMusicError(message(error, 'We couldn’t open this music file.'))
    } finally {
      activeMusic.current = null
      if (!controller.signal.aborted) setReadingMusic(false)
    }
  }

  async function renderVideo() {
    if (!prepared || activeExport.current || musicBlocked || background.uploading) return
    const controller = new AbortController()
    activeExport.current = controller
    setActionError('')
    setExportStage('working')
    setProgress(0)
    try {
      const result = await exportRecap(prepared, look, {
        signal: controller.signal,
        music: soundtrack,
        effect,
        onStage: (stage) => { if (!controller.signal.aborted) setExportStage(stage) },
        onProgress: (amount) => { if (!controller.signal.aborted) setProgress(amount) },
      })
      if (!controller.signal.aborted) setFile(new File([result], recapFilename, { type: 'video/mp4' }))
    } catch (error) {
      if (!controller.signal.aborted) setActionError(message(error, 'Export failed. Try again.'))
    } finally {
      if (activeExport.current === controller) {
        activeExport.current = null
        setProgress(undefined)
      }
    }
  }

  const exporting = progress !== undefined
  const exportButtonLabel = exportStage === 'paused' ? 'Export paused' : 'Exporting…'
  const hasDownload = file && downloadUrl && !readingMusic
  const showBackground = (background.available && scenes.length > 0) ||
    background.running || background.uploading || background.job || background.error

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
                  disabled={exporting}
                  onClick={() => {
                    if (value === look) return
                    onLookChange(value)
                    clearExport()
                  }}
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
                  disabled={exporting}
                  onClick={() => {
                    if (value === effect) return
                    onEffectChange(value)
                    clearExport()
                  }}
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
                disabled={exporting || readingMusic || extendingMusic || background.uploading}
                onSelect={(id) => changeSoundtrack({ kind: 'library', id })}
                onUpload={chooseMusic}
                onNone={() => changeSoundtrack({ kind: 'none' })}
                onPreviewStart={() => setPreviewPause((request) => request + 1)}
              />
              {(musicError || libraryResult?.error) && <p className="inline-error" role="alert">{musicError || libraryResult?.error}</p>}
            </div>
          </>
        )}
        {(prepareError || actionError) && <p className="inline-error" role="alert">{prepareError || actionError}</p>}
        {exporting && (
          <div className="export-progress">
            <progress value={progress} max={1} aria-label="MP4 export progress" />
            <span><span role="status">{exportMessages[exportStage]}</span> {Math.round(progress * 100)}%</span>
          </div>
        )}
        {hasDownload && <div className="device-export-result"><ExportActions key={downloadUrl} href={downloadUrl} file={file} /></div>}
        <div className="step-actions review-actions">
          {!hasDownload && scenes.length > 0 && (
            <button type="button" className="button button--primary" disabled={!prepared || exporting || musicBlocked || background.uploading} onClick={() => void renderVideo()}>
              {exporting ? <LoaderCircle className="spinner" size={17} aria-hidden="true" /> : <Film size={18} aria-hidden="true" />}
              {exporting ? exportButtonLabel : 'Export MP4'}
            </button>
          )}
          {exporting ? (
            <button type="button" className="text-button" onClick={() => activeExport.current?.abort()}>Cancel export</button>
          ) : (
            <button type="button" className={scenes.length ? 'text-button' : 'button button--primary'} disabled={background.uploading} onClick={onEdit}>{scenes.length ? 'Edit memories' : 'Add a memory'}</button>
          )}
        </div>
        {!!showBackground && (
          <section className="background-export" aria-label="Background export">
            {background.uploading && <p role="status">Sending memories to the hosting computer…</p>}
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
                  <ExportActions key={background.downloadUrl} href={background.downloadUrl} downloadLabel="Download background MP4" />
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
            {background.available && !!scenes.length && !background.running && !background.uploading && !background.job && (
              <>
                <button type="button" className="button button--secondary" disabled={!prepared || exporting || musicBlocked} onClick={() => void background.start(scenes, look, effect, music && { source: music.source, loop: loopMusic })}>
                  <Monitor size={18} aria-hidden="true" /> Export in background
                </button>
                <p>Sends these memories to the computer hosting the app.</p>
              </>
            )}
            {background.error && <p className="inline-error" role="alert">{background.error}</p>}
          </section>
        )}
      </section>
      <aside className="preview-column" aria-label="Recap video preview">
        <div className="editor-preview editor-preview--review">
          <div className="preview-shell">
            {prepared ? (
              <PreviewPlayer recap={prepared} look={look} effect={effect} music={soundtrack} audition={music !== undefined && music === auditionMusic} getAudioContext={getAudioContext} exporting={exporting} loadingMusic={preparingMusic} pauseRequest={previewPause} />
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
  exporting: boolean
  loadingMusic: boolean
  pauseRequest: number
}

const PREVIEW_FPS = 30
const PLAYHEAD_UPDATE_INTERVAL = 100

function PreviewPlayer({ recap, look, effect, music, audition, getAudioContext, exporting, loadingMusic, pauseRequest }: PreviewProps) {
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
    if (!surface || exporting || !visible) return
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
  }, [recap, look, effect, pausedTime, playback, stopSound, updatePlayback, duration, exporting, visible])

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

    if (exporting || previousPauseRequest.current !== pauseRequest) releasePreview()
    previousPauseRequest.current = pauseRequest
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [recap, duration, exporting, pauseRequest, stopSound, updatePlayback])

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
    if (exporting || loadingMusic) return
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
      {music && !playback && !exporting && !loadingMusic && (
        <button className="button button--compact preview-sound-play" type="button" onClick={() => void togglePlayback()}>
          <Volume2 size={17} aria-hidden="true" /> Play with sound
        </button>
      )}
      {error && <div className="preview-error" role="alert">{error}</div>}
      <div className="player-controls">
        <button type="button" className="player-toggle" disabled={exporting || loadingMusic} aria-label={playback ? 'Pause preview' : 'Play preview'} onClick={() => void togglePlayback()}>{playback ? <Pause size={17} fill="currentColor" aria-hidden="true" /> : <Play size={17} fill="currentColor" aria-hidden="true" />}</button>
        <input type="range" min={0} max={duration} step={1 / PREVIEW_FPS} value={time} disabled={exporting} aria-label="Video position" onChange={(event) => pausePlayback(Number(event.target.value))} />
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
