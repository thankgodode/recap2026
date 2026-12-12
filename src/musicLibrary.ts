export const SOUNDTRACKS = [
  { id: 'easy-going', name: 'Easy Going', mood: 'Warm', src: '/soundtracks/easy-going.mp3' },
  { id: 'cool-and-happy', name: 'Cool & Happy', mood: 'Upbeat', src: '/soundtracks/cool-and-happy.mp3' },
  { id: 'lofi-piano', name: 'Lo-Fi Piano', mood: 'Reflective', src: '/soundtracks/lofi-piano.mp3' },
  { id: 'cinematic-piano', name: 'Cinematic Piano', mood: 'Cinematic', src: '/soundtracks/cinematic-piano.mp3' },
] as const

export type SoundtrackId = (typeof SOUNDTRACKS)[number]['id']

export const DEFAULT_SOUNDTRACK = SOUNDTRACKS[0]
