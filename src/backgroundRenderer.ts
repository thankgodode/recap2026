import { prepareMusic, soundtrackForDuration } from './music'
import { exportRecap, prepareRecap } from './video'
import type { Look, MotionEffect, PreparedRecap, Scene } from './video'

type UploadedMedia = { kind: NonNullable<Scene['media']>['kind']; part: string }
type DemoMedia = { kind: 'image'; src: string }
type JobScene = Omit<Scene, 'media'> & { media?: UploadedMedia | DemoMedia }
type RenderJob = { scenes: JobScene[]; look: Look; effect: MotionEffect; music?: string; loopMusic?: boolean }

function showStatus(text: string) {
  const status = document.getElementById('render-status')
  if (status) status.textContent = text
}

async function renderJob() {
  const token = window.location.hash.slice(1)
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
    showStatus('Open a background export from the recap editor.')
    return
  }

  const endpoint = `/api/renderer/${token}`
  const controller = new AbortController()
  let recap: PreparedRecap | undefined
  let progressRequest: Promise<void> | undefined
  let lastProgress = -Infinity

  async function request(path: string, init: RequestInit = {}) {
    const response = await fetch(`${endpoint}${path}`, {
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      signal: controller.signal,
      ...init,
    })
    if (!response.ok) throw new Error('The export could not reach the rendering host.')
    return response
  }

  async function loadPart(part: string) {
    const data = await (await request(`/media/${encodeURIComponent(part)}`)).blob()
    return new File([data], part, { type: data.type })
  }

  async function loadScene(scene: JobScene): Promise<Scene> {
    const { media, ...text } = scene
    if (!media) return text
    if ('part' in media) return { ...text, media: { kind: media.kind, src: await loadPart(media.part) } }
    if (!/^\/demo\/[a-z0-9][a-z0-9_.-]*$/i.test(media.src)) throw new Error('The example image is unavailable.')
    return { ...text, media }
  }

  async function postStatus(path: string, status: { progress: number } | { error: string }) {
    await request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(status),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
    })
  }

  function reportProgress(progress: number) {
    const now = performance.now()
    if (progressRequest || now - lastProgress < 750) return
    lastProgress = now
    showStatus(`Rendering recap… ${Math.round(progress * 100)}%`)
    progressRequest = postStatus('/progress', { progress })
      .catch(() => undefined)
      .finally(() => { progressRequest = undefined })
  }

  try {
    const spec = await (await request('')).json() as RenderJob
    const [scenes, musicFile] = await Promise.all([
      Promise.all(spec.scenes.map(loadScene)),
      spec.music ? loadPart(spec.music) : undefined,
    ])
    recap = await prepareRecap(scenes, controller.signal)
    const track = musicFile && await prepareMusic(musicFile, controller.signal, recap.duration)

    const output = await exportRecap(recap, spec.look, {
      effect: spec.effect,
      music: track && soundtrackForDuration(track, recap.duration, spec.loopMusic),
      signal: controller.signal,
      onProgress: reportProgress,
    })
    await progressRequest
    showStatus('Saving the MP4…')
    await request('/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'video/mp4' },
      body: output,
    })
    showStatus('Your recap is ready.')
  } catch (failure) {
    const error = failure instanceof Error ? failure.message : 'The background export couldn’t be completed.'
    showStatus(error)
    await progressRequest
    await postStatus('/fail', { error }).catch(() => undefined)
  } finally {
    controller.abort()
    recap?.dispose()
  }
}

void renderJob()
