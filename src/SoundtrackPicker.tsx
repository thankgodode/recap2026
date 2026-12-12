import { useEffect, useId, useRef, useState } from 'react'
import { Check, Music2, Pause, Play, Upload, VolumeX, X } from 'lucide-react'
import { SOUNDTRACKS } from './musicLibrary'
import type { SoundtrackId } from './musicLibrary'
import './soundtrack-picker.css'

type SoundtrackPickerProps = {
  selectedId?: SoundtrackId
  name: string
  busy: boolean
  disabled: boolean
  onSelect: (id: SoundtrackId) => void
  onUpload: () => void
  onNone: () => void
  onPreviewStart?: () => void
}

const SAMPLE_SECONDS = 8

function releaseAudio(audio: HTMLAudioElement | null) {
  if (!audio?.hasAttribute('src')) return
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
}

export function SoundtrackPicker({ selectedId, name, busy, disabled, onSelect, onUpload, onNone, onPreviewStart }: SoundtrackPickerProps) {
  const headingId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const player = useRef<HTMLAudioElement>(null)
  const playRequest = useRef(0)
  const [previewId, setPreviewId] = useState<SoundtrackId>()
  const [previewFailed, setPreviewFailed] = useState(false)

  useEffect(() => {
    const audio = player.current
    return () => {
      playRequest.current++
      releaseAudio(audio)
    }
  }, [])

  useEffect(() => {
    if (disabled && dialog.current?.open) dialog.current.close()
  }, [disabled])

  function stopPreview() {
    playRequest.current++
    releaseAudio(player.current)
    setPreviewId(undefined)
  }

  function previewTrack(track: (typeof SOUNDTRACKS)[number]) {
    const audio = player.current
    if (!audio) return
    setPreviewFailed(false)
    const request = ++playRequest.current

    if (previewId === track.id) {
      audio.pause()
      setPreviewId(undefined)
      return
    }

    onPreviewStart?.()
    if (audio.getAttribute('src') !== track.src) audio.src = track.src
    setPreviewId(track.id)
    void audio.play().catch(() => {
      if (request !== playRequest.current) return
      stopPreview()
      setPreviewFailed(true)
    })
  }

  function closePicker() {
    stopPreview()
    dialog.current?.close()
  }

  function choose(action: () => void) {
    closePicker()
    action()
  }

  return (
    <>
      <div className="soundtrack-summary">
        <span className="soundtrack-summary-icon"><Music2 size={18} aria-hidden="true" /></span>
        <div className="soundtrack-current">
          <span>Soundtrack</span>
          <strong title={name}>{name}</strong>
        </div>
        <button
          type="button"
          className="text-button soundtrack-browse"
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => {
            setPreviewFailed(false)
            dialog.current?.showModal()
          }}
        >Browse soundtracks</button>
      </div>
      {busy && <p className="soundtrack-status" role="status">Opening soundtrack…</p>}

      <dialog
        ref={dialog}
        className="soundtrack-dialog"
        aria-labelledby={headingId}
        onClose={() => { if (!dialog.current?.open) stopPreview() }}
        onClick={(event) => { if (event.target === event.currentTarget) closePicker() }}
      >
        <div className="soundtrack-panel">
          <header className="soundtrack-heading">
            <h2 id={headingId}>Soundtracks</h2>
            <button type="button" className="icon-button" aria-label="Close soundtracks" onClick={closePicker}><X size={19} aria-hidden="true" /></button>
          </header>
          <audio
            ref={player}
            preload="none"
            onEnded={stopPreview}
            onError={(event) => {
              if (!event.currentTarget.hasAttribute('src')) return
              stopPreview()
              setPreviewFailed(true)
            }}
            onTimeUpdate={(event) => { if (event.currentTarget.currentTime >= SAMPLE_SECONDS) stopPreview() }}
          />
          <ul className="soundtrack-list">
            {SOUNDTRACKS.map((track) => {
              const previewing = previewId === track.id
              const selected = selectedId === track.id
              return (
                <li key={track.id} className="soundtrack-option" data-selected={selected}>
                  <button
                    type="button"
                    className="icon-button soundtrack-preview"
                    aria-label={`${previewing ? 'Pause' : 'Play'} ${track.name} preview`}
                    onClick={() => previewTrack(track)}
                  >{previewing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}</button>
                  <div className="soundtrack-option-info">
                    <strong>{track.name}</strong>
                    <span>{track.mood}</span>
                  </div>
                  <button
                    type="button"
                    className="text-button soundtrack-use"
                    aria-label={selected ? `${track.name}, selected` : `Use ${track.name}`}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => choose(() => onSelect(track.id))}
                  >{selected ? <Check size={18} aria-hidden="true" /> : 'Use'}</button>
                </li>
              )
            })}
          </ul>
          {previewFailed && <p className="inline-error" role="alert">This preview couldn’t play. Try another track.</p>}
          <div className="soundtrack-options">
            <button type="button" className="button button--compact button--secondary" onClick={() => choose(onUpload)}><Upload size={16} aria-hidden="true" /> Upload your own</button>
            <button type="button" className="text-button" onClick={() => choose(onNone)}><VolumeX size={16} aria-hidden="true" /> No music</button>
          </div>
        </div>
      </dialog>
    </>
  )
}
