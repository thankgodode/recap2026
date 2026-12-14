import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Look, MotionEffect, Scene } from './video'

type JobState = 'queued' | 'rendering' | 'ready' | 'failed' | 'cancelled'
type Job = { id: string; state: JobState; progress: number; error?: string }

const configuredOrigin = (import.meta.env.VITE_EXPORT_API_ORIGIN as string | undefined)?.trim()
const exportOrigin = configuredOrigin ? new URL(configuredOrigin).origin : ''
const endpoint = `${exportOrigin}/api/exports`
const storageKey = exportOrigin ? `recap-background-export@${exportOrigin}` : 'recap-background-export'
const jobChangeEvent = 'recap-background-export-change'

function savedJobId() {
  try {
    const id = localStorage.getItem(storageKey)
    return id && /^[a-f0-9]{48}$/.test(id) ? id : undefined
  }
  catch { return undefined }
}

function rememberJob(id?: string) {
  try {
    if (id) localStorage.setItem(storageKey, id)
    else localStorage.removeItem(storageKey)
    window.dispatchEvent(new Event(jobChangeEvent))
  } catch {
    // The job can still be followed during the current visit.
  }
}

function subscribeToSavedExport(notify: () => void) {
  window.addEventListener(jobChangeEvent, notify)
  window.addEventListener('storage', notify)
  return () => {
    window.removeEventListener(jobChangeEvent, notify)
    window.removeEventListener('storage', notify)
  }
}

export function useSavedBackgroundExport() {
  return useSyncExternalStore(subscribeToSavedExport, savedJobId)
}

type SoundtrackUpload = { source: File; loop: boolean }

function exportForm(scenes: Scene[], look: Look, effect: MotionEffect, music?: SoundtrackUpload) {
  const form = new FormData()
  const memories = scenes.map(({ media, prompt, caption }, index) => {
    if (!media) return { prompt, caption }
    if (typeof media.src === 'string') return { prompt, caption, media: { kind: media.kind, src: media.src } }
    const part = `memory-${index}`
    form.append(part, media.src)
    return { prompt, caption, media: { kind: media.kind, part } }
  })
  if (music) form.append('soundtrack', music.source)
  form.append('spec', JSON.stringify({ scenes: memories, look, effect, music: music ? 'soundtrack' : undefined, loopMusic: music?.loop }))
  return form
}

export function useBackgroundExport() {
  const [available, setAvailable] = useState<boolean>()
  const [id, setId] = useState(savedJobId)
  const [job, setJob] = useState<Job>()
  const [uploading, setUploading] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [error, setError] = useState('')
  const upload = useRef<AbortController | null>(null)
  const tracking = useRef(id)

  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint, { signal: controller.signal, cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((status) => {
        if (!controller.signal.aborted) setAvailable(status?.available === true)
      })
      .catch(() => {
        if (!controller.signal.aborted) setAvailable(false)
      })
    return () => {
      controller.abort()
      upload.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let pending = false
    let finished = false

    async function update() {
      if (pending || finished || document.hidden || controller.signal.aborted) return
      pending = true
      clearTimeout(timer)
      try {
        const response = await fetch(`${endpoint}/${id}`, { signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted || tracking.current !== id) return
        if (response.status === 404 || response.status === 410) {
          finished = true
          tracking.current = undefined
          rememberJob()
          setId(undefined)
          setJob(undefined)
          setError('This background export expired. Start a new export to download it.')
          return
        }
        if (!response.ok) throw new Error('Could not check the export.')
        const result: Job = await response.json()
        if (controller.signal.aborted || tracking.current !== id) return
        setJob(result)
        setReconnecting(false)
        finished = result.state !== 'queued' && result.state !== 'rendering'
      } catch {
        if (!controller.signal.aborted && tracking.current === id) setReconnecting(true)
      } finally {
        pending = false
        if (!finished && !controller.signal.aborted && tracking.current === id) timer = setTimeout(() => void update(), 1_500)
      }
    }

    const refresh = () => { void update() }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [id])

  async function start(scenes: Scene[], look: Look, effect: MotionEffect, music?: SoundtrackUpload) {
    if (!available || upload.current || tracking.current) return
    const controller = new AbortController()
    upload.current = controller
    setUploading(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        body: exportForm(scenes, look, effect, music),
        signal: controller.signal,
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Background export couldn’t start.')
      if (controller.signal.aborted) return
      tracking.current = result.id
      rememberJob(result.id)
      setJob(result)
      setId(result.id)
      setReconnecting(false)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Background export couldn’t start.')
    } finally {
      upload.current = null
      if (!controller.signal.aborted) setUploading(false)
    }
  }

  function dismiss() {
    tracking.current = undefined
    rememberJob()
    setId(undefined)
    setJob(undefined)
    setError('')
    setReconnecting(false)
  }

  async function cancel() {
    if (!id || cancelling) return
    setCancelling(true)
    setError('')
    try {
      const response = await fetch(`${endpoint}/${id}`, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) throw new Error('Couldn’t cancel the export. Try again.')
      dismiss()
    } catch {
      setError('Couldn’t cancel the export. Try again.')
    } finally {
      setCancelling(false)
    }
  }

  const running = Boolean(id && (!job || job.state === 'queued' || job.state === 'rendering'))
  return {
    available, job, running, uploading, cancelling, reconnecting, error, start, cancel, dismiss,
    downloadUrl: id && job?.state === 'ready' ? `${endpoint}/${id}/download` : undefined,
  }
}
