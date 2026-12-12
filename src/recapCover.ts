import type { Memory } from './memories'
import { fitWholePhoto } from './photoFraming'
import type { Look } from './video'

const width = 720
const height = 1280
const margin = 54
const textWidth = width - margin * 2
const palettes = {
  original: { light: '#ddf677', glow: '#514582', dark: '#191524' },
  warm: { light: '#ffcf9c', glow: '#814b52', dark: '#27171d' },
  mono: { light: '#e5e3da', glow: '#4e4c59', dark: '#18171d' },
} satisfies Record<Look, { light: string; glow: string; dark: string }>

type Artwork = HTMLImageElement | HTMLVideoElement
type Palette = (typeof palettes)[Look]

export async function createRecapCover(memory: Memory, chapterTitle: string, look: Look, signal: AbortSignal): Promise<File> {
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('This browser couldn’t create the cover.')
  context.imageSmoothingQuality = 'high'

  const palette = palettes[look]
  drawBackdrop(context, palette)
  if (memory.media) {
    try {
      await drawMedia(context, memory.media, look, signal)
    } catch {
      signal.throwIfAborted()
      drawBackdrop(context, palette)
    }
  }

  const title = chapterTitle.trim() || 'My 2026'
  const moment = [memory.caption.trim(), memory.starter === undefined ? memory.prompt.trim() : '']
    .find((text) => text && text !== title) ?? ''
  drawWords(context, title, moment, palette.light)

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => {
      if (value) resolve(value)
      else reject(new Error('This browser couldn’t save the cover.'))
    }, 'image/png')
  })
  signal.throwIfAborted()
  return new File([blob], 'my-2026-cover.png', { type: 'image/png' })
}

function drawBackdrop(context: CanvasRenderingContext2D, palette: Palette) {
  const wash = context.createLinearGradient(0, 0, width, height)
  wash.addColorStop(0, palette.glow)
  wash.addColorStop(0.72, palette.dark)
  wash.addColorStop(1, '#121016')
  context.fillStyle = wash
  context.fillRect(0, 0, width, height)

  const light = context.createRadialGradient(490, 398, 0, 490, 398, 415)
  light.addColorStop(0, '#cec3ff49')
  light.addColorStop(1, '#cec3ff00')
  context.fillStyle = light
  context.fillRect(0, 0, width, height)

  context.lineWidth = 1.4
  context.strokeStyle = '#f4efec34'
  for (const radius of [175, 236, 333]) {
    context.beginPath()
    context.arc(550, 380, radius, 0, 2 * Math.PI)
    context.stroke()
  }
}

async function drawMedia(context: CanvasRenderingContext2D, media: NonNullable<Memory['media']>, look: Look, signal: AbortSignal) {
  const source = media.src
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  const artwork = media.kind === 'video' ? document.createElement('video') : new Image()
  artwork.crossOrigin = 'anonymous'
  if (artwork instanceof HTMLVideoElement) {
    artwork.preload = 'auto'
    artwork.muted = true
    artwork.playsInline = true
  }

  try {
    await loadArtwork(artwork, url, signal)
    context.save()
    try {
      if (media.kind !== 'video' && artwork instanceof HTMLImageElement &&
          fitWholePhoto(media.kind, artwork.naturalWidth, artwork.naturalHeight)) {
        context.filter = 'blur(24px)'
        fitArtwork(context, artwork, -44, -44, width + 88, height + 88, false)
        context.filter = 'none'
        context.fillStyle = '#1210168a'
        context.fillRect(0, 0, width, height)
        context.shadowBlur = 28
        context.shadowColor = '#121016ac'
        fitArtwork(context, artwork, margin, 155, textWidth, 625, true)
        context.shadowBlur = 0
      } else {
        fitArtwork(context, artwork, 0, 0, width, height, false)
      }

      if (look !== 'original') {
        context.fillStyle = look === 'mono' ? '#888' : '#e478302c'
        context.globalCompositeOperation = look === 'mono' ? 'saturation' : 'source-over'
        context.fillRect(0, 0, width, height)
      }
    } finally {
      context.restore()
    }

    const shade = context.createLinearGradient(0, 0, 0, height)
    shade.addColorStop(0, '#121016c7')
    shade.addColorStop(0.18, '#1210161a')
    shade.addColorStop(0.49, '#12101600')
    shade.addColorStop(0.74, '#1210168c')
    shade.addColorStop(1, '#121016fa')
    context.fillStyle = shade
    context.fillRect(0, 0, width, height)
  } finally {
    artwork.removeAttribute('src')
    if (artwork instanceof HTMLVideoElement) artwork.load()
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
}

function loadArtwork(artwork: Artwork, url: string, signal: AbortSignal) {
  const readyEvent = artwork instanceof HTMLVideoElement ? 'loadeddata' : 'load'
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = window.setTimeout(fail, 5000)
    function cleanup() {
      window.clearTimeout(timer)
      artwork.removeEventListener(readyEvent, ready)
      artwork.removeEventListener('error', fail)
      signal.removeEventListener('abort', stop)
    }
    function ready() {
      cleanup()
      resolve()
    }
    function fail() {
      cleanup()
      reject(new Error('This memory couldn’t be opened.'))
    }
    function stop() {
      cleanup()
      reject(signal.reason)
    }
    artwork.addEventListener(readyEvent, ready, { once: true })
    artwork.addEventListener('error', fail, { once: true })
    signal.addEventListener('abort', stop, { once: true })
    artwork.src = url
  })
}

function fitArtwork(context: CanvasRenderingContext2D, artwork: Artwork, x: number, y: number, w: number, h: number, contain: boolean) {
  const video = artwork instanceof HTMLVideoElement
  const sourceWidth = video ? artwork.videoWidth : artwork.naturalWidth
  const sourceHeight = video ? artwork.videoHeight : artwork.naturalHeight
  if (!sourceWidth || !sourceHeight) throw new Error('This memory has no image data.')
  const fitted = contain ? Math.min(w / sourceWidth, h / sourceHeight) : Math.max(w / sourceWidth, h / sourceHeight)
  const imageWidth = sourceWidth * fitted
  const imageHeight = sourceHeight * fitted
  context.drawImage(artwork, x + (w - imageWidth) / 2, y + (h - imageHeight) / 2, imageWidth, imageHeight)
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined

function characters(text: string) {
  return graphemes ? Array.from(graphemes.segment(text), ({ segment }) => segment) : Array.from(text)
}

function wrap(context: CanvasRenderingContext2D, text: string) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/u)) {
    const joined = line ? `${line} ${word}` : word
    if (context.measureText(joined).width <= textWidth) {
      line = joined
      continue
    }
    if (line) lines.push(line)
    line = ''
    for (const character of characters(word)) {
      if (line && context.measureText(line + character).width > textWidth) {
        lines.push(line)
        line = ''
      }
      line += character
    }
  }
  if (line) lines.push(line)
  return lines
}

function fitWords(context: CanvasRenderingContext2D, text: string, preferredSize: number, family: string, rows: number) {
  for (let size = preferredSize; size >= 28; size -= 2) {
    const font = `${size}px ${family}`
    context.font = font
    const wrapped = wrap(context, text)
    if (wrapped.length <= rows) return { font, lines: wrapped, spacing: Math.ceil(size * 1.1) }
  }
  const font = `28px ${family}`
  context.font = font
  const lines = wrap(context, text).slice(0, rows)
  const tail = characters(lines[rows - 1])
  while (tail.length && context.measureText(`${tail.join('')}…`).width > textWidth) tail.pop()
  lines[rows - 1] = `${tail.join('')}…`
  return { font, lines, spacing: 31 }
}

function drawWords(context: CanvasRenderingContext2D, title: string, moment: string, accent: string) {
  context.textBaseline = 'top'
  context.fillStyle = accent
  context.fillRect(margin, 65, 30, 3)
  context.font = '650 27px system-ui, sans-serif'
  context.fillText('RECAP 2026', margin + 44, 52)

  const main = fitWords(context, title, 86, 'Georgia, "Times New Roman", serif', 3)
  const note = moment ? fitWords(context, moment, 38, 'system-ui, sans-serif', 3) : undefined
  let top = height - 67 - main.lines.length * main.spacing
  if (note) top -= 18 + note.lines.length * note.spacing

  context.fillStyle = '#f4efec'
  context.font = main.font
  for (const line of main.lines) {
    context.fillText(line, margin, top)
    top += main.spacing
  }
  if (note) {
    top += 18
    context.fillStyle = '#ede7f1'
    context.font = note.font
    for (const line of note.lines) {
      context.fillText(line, margin, top)
      top += note.spacing
    }
  }
}
