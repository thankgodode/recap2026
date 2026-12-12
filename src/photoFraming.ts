const FRAME_ASPECT_RATIO = 9 / 16
const MIN_VISIBLE_FRACTION = 0.8

export function fitWholePhoto(kind: 'image' | 'screenshot', width: number, height: number) {
  if (kind === 'screenshot') return true
  if (width <= 0 || height <= 0) return false

  const aspectRatio = width / height
  const visibleFraction = Math.min(aspectRatio / FRAME_ASPECT_RATIO, FRAME_ASPECT_RATIO / aspectRatio)
  return visibleFraction < MIN_VISIBLE_FRACTION
}
