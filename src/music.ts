import type { SoundtrackId } from './musicLibrary'

const SAMPLE_RATE = 48_000
const CHANNELS = 2
const MAX_MUSIC_SIZE = 30 * 1024 * 1024
const INITIAL_MUSIC_DURATION = 40

export type MusicTrack = {
  name: string
  buffer: AudioBuffer
  source: File
  sourceDuration: number
}

export type SoundtrackChoice =
  | { kind: 'library'; id: SoundtrackId }
  | { kind: 'upload'; track: MusicTrack }
  | { kind: 'none' }

export async function prepareMusic(file: File, signal: AbortSignal, duration = INITIAL_MUSIC_DURATION): Promise<MusicTrack> {
  if (file.size > MAX_MUSIC_SIZE) throw new Error('Choose a music file under 30 MB.')

  try {
    const decoder = new OfflineAudioContext(CHANNELS, 1, SAMPLE_RATE)
    const bytes = await file.arrayBuffer()
    signal.throwIfAborted()
    const decoded = await decoder.decodeAudioData(bytes)
    signal.throwIfAborted()

    const length = Math.min(decoded.length, Math.ceil(SAMPLE_RATE * Math.max(INITIAL_MUSIC_DURATION, duration)))
    const context = new OfflineAudioContext(CHANNELS, length, SAMPLE_RATE)
    const source = context.createBufferSource()
    source.buffer = decoded
    source.connect(context.destination)
    source.start()

    const buffer = await context.startRendering()
    signal.throwIfAborted()
    return { name: file.name, buffer, source: file, sourceDuration: decoded.duration }
  } catch {
    signal.throwIfAborted()
    throw new Error('This music file couldn’t open. Try an MP3, M4A, or WAV.')
  }
}

export function soundtrackForDuration(track: MusicTrack, duration: number, loop = false) {
  const { sampleRate, numberOfChannels } = track.buffer
  const length = Math.round(duration * sampleRate)
  const audibleLength = loop ? length : Math.min(length, track.buffer.length)
  const fadeLength = Math.min(audibleLength, Math.round(0.4 * sampleRate))
  const fadeSpan = Math.max(1, fadeLength - 1)
  const result = new AudioBuffer({ sampleRate, numberOfChannels, length })

  for (let channel = 0; channel < numberOfChannels; channel++) {
    const output = result.getChannelData(channel)
    const samples = track.buffer.getChannelData(channel)
    for (let offset = 0; offset < audibleLength; offset += samples.length) {
      output.set(samples.subarray(0, audibleLength - offset), offset)
    }
    for (let sample = 0; sample < fadeLength; sample++) {
      output[audibleLength - sample - 1] *= sample / fadeSpan
    }
  }
  return result
}
