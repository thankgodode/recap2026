const MIN_FULL_BLEED_ASPECT = (9 / 16) * 0.8
const MAX_FULL_BLEED_ASPECT = 4 / 5

export function fitWholePhoto(kind: 'image' | 'screenshot', width: number, height: number) {
  if (kind === 'screenshot') return true
  if (width <= 0 || height <= 0) return false

  const aspectRatio = width / height
  return aspectRatio < MIN_FULL_BLEED_ASPECT || aspectRatio > MAX_FULL_BLEED_ASPECT
}
