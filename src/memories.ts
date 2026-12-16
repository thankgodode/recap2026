import { useEffect, useState } from 'react'
import { DEFAULT_MEMORY_HEADING } from './video'
import type { Scene } from './video'

export type Memory = Scene & { id: string; starter?: number; story?: (typeof MEMORY_IDEAS)[number]['id'] }

export const PROMPTS = [
  [
    { title: 'Show a moment you’re proud of.', hint: 'A screenshot of good news, something you finished, or the moment a plan became real.' },
    { title: 'What deserves a little more credit?', hint: 'Find a photo of a quiet win you want to remember.' },
    { title: 'Show something January-you wouldn’t expect.', hint: 'Find a photo or screenshot of something new you tried.' },
  ],
  [
    { title: 'Show what got you through the year.', hint: 'A person, a familiar place, or a little ritual you kept coming back to.' },
    { title: 'When did you feel most like yourself?', hint: 'Choose a photo or clip that brings that feeling back.' },
    { title: 'What felt like home in 2026?', hint: 'Show a place or an ordinary moment you felt at ease.' },
  ],
  [
    { title: 'Show a moment you’d replay.', hint: 'Find a clip of everyone laughing, a blurry selfie, or a day you wanted to last.' },
    { title: 'What tiny obsession made your year?', hint: 'Find the photo or screenshot that could only be from your 2026.' },
    { title: 'What looked ordinary at the time?', hint: 'Find a picture that means a little more to you now.' },
  ],
]

export const LOOKS = [
  { value: 'original', label: 'Original' },
  { value: 'warm', label: 'Warm' },
  { value: 'mono', label: 'B&W' },
] as const

export const MEMORY_IDEAS = [
  { id: 'chapter', title: 'Give 2026 a chapter title', hint: 'If 2026 were a chapter in your life, what would you call it?', captionPlaceholder: 'Set the scene in a line.' },
  { id: 'win', title: 'A quiet win', hint: 'What took courage this year, even if nobody else noticed?', captionPlaceholder: 'I’m proud that I…' },
  { id: 'screenshot', title: 'A screenshot with a story behind it', hint: 'Find a message, milestone, or little joke you still think about. What made it worth keeping?', captionPlaceholder: 'I kept this because…' },
  { id: 'note', title: 'A note to 2027', hint: 'Write one thing you want your future self to carry into the new year.', captionPlaceholder: 'Dear 2027 me…' },
] as const

const examples = [
  { src: '/demo/dusk-drive.webp', caption: 'Took the long way home.' },
  { src: '/demo/kitchen-coffee.webp', caption: 'Sunday mornings carried me.' },
  { src: '/demo/friends-table.webp', caption: 'One more evening like this.' },
]

export function initialMemories(example: boolean): Memory[] {
  return PROMPTS.map((choices, index) => ({
    id: `starter-${index}`,
    starter: index,
    prompt: choices[0].title,
    caption: example ? examples[index].caption : '',
    media: example ? { kind: 'image', src: examples[index].src } : undefined,
  }))
}

export function memoryHasContent(memory: Memory) {
  return Boolean(memory.media || memory.caption.trim() || (memory.starter === undefined && memory.prompt.trim()))
}

export function memoryIdea(memory: Memory) {
  return MEMORY_IDEAS.find((idea) => memory.story ? idea.id === memory.story : idea.title === memory.prompt)
}

export function memoryHeading(memory: Memory) {
  return memory.prompt.trim() || memoryIdea(memory)?.title || DEFAULT_MEMORY_HEADING
}

export function applyStoryTemplate(memories: Memory[]): Memory[] {
  if (memories.some((memory) => memory.story)) return memories

  const story = MEMORY_IDEAS.map(({ id }) => ({ id: `story-${id}`, story: id, prompt: '', caption: '' }))
  const existing = memories.filter((memory) => memory.starter === undefined || memoryHasContent(memory))
  return [...story.slice(0, -1), ...existing, ...story.slice(-1)]
}

export function useMemoryMediaUrl(source?: File | string) {
  const [local, setLocal] = useState<{ file: File; url: string }>()
  useEffect(() => {
    if (!(source instanceof File)) return
    const url = URL.createObjectURL(source)
    setLocal({ file: source, url })
    return () => URL.revokeObjectURL(url)
  }, [source])
  if (typeof source === 'string') return source
  return local && local.file === source ? local.url : undefined
}
