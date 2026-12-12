import { useState } from 'react'
import { fitWholePhoto } from './photoFraming'

type FramedPhotoProps = {
  src: string
  kind: 'image' | 'screenshot'
  onError?: () => void
}

export function FramedPhoto({ src, kind, onError }: FramedPhotoProps) {
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [failed, setFailed] = useState(false)
  const wholePhoto = fitWholePhoto(kind, size?.width ?? 0, size?.height ?? 0)

  if (failed) return null

  return (
    <div className={`framed-photo${wholePhoto ? ' framed-photo--whole' : ''}`}>
      {wholePhoto && <img className="framed-photo-backdrop" src={src} alt="" aria-hidden="true" />}
      <img
        className="framed-photo-image"
        src={src}
        alt=""
        style={size ? undefined : { visibility: 'hidden' }}
        onLoad={({ currentTarget }) => setSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
        onError={() => {
          setFailed(true)
          onError?.()
        }}
      />
    </div>
  )
}
