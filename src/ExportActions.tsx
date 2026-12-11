import { useEffect, useState } from 'react'
import { Download, LoaderCircle, Share2 } from 'lucide-react'

export const recapFilename = 'my-2026-recap.mp4'

type ExportActionsProps = {
  href: string
  file?: File
  downloadLabel?: string
}

export function ExportActions({ href, file, downloadLabel = 'Download MP4' }: ExportActionsProps) {
  const [remote, setRemote] = useState<{ href: string; file?: File }>()
  const [showHelp, setShowHelp] = useState(false)
  const [sharing, setSharing] = useState(false)
  const supportsShare = window.isSecureContext &&
    typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
  const shareFile = file ?? (remote?.href === href ? remote.file : undefined)
  const preparing = supportsShare && !file && remote?.href !== href
  const shareData = shareFile ? { files: [shareFile] } : undefined
  const canShare = supportsShare && shareData && navigator.canShare(shareData)

  useEffect(() => {
    if (file || !supportsShare) return
    const controller = new AbortController()

    // Load the video before the tap so the phone still recognizes the share gesture.
    void fetch(href, { signal: controller.signal, cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error('Export unavailable')
      const blob = await response.blob()
      if (!blob.size || blob.type !== 'video/mp4') throw new Error('Export unavailable')
      if (!controller.signal.aborted) setRemote({ href, file: new File([blob], recapFilename, { type: 'video/mp4' }) })
    }).catch(() => {
      if (!controller.signal.aborted) setRemote({ href })
    })

    return () => controller.abort()
  }, [file, href, supportsShare])

  async function share() {
    if (!canShare || !shareData) {
      setShowHelp(true)
      return
    }

    setSharing(true)
    try {
      await navigator.share(shareData)
    } catch {
      setShowHelp(true)
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="export-result">
      <div className="export-result-actions">
        <button type="button" className={`button ${canShare ? 'button--primary' : 'button--secondary'}`} disabled={preparing || sharing} onClick={() => void share()}>
          {preparing ? <LoaderCircle className="spinner" size={17} aria-hidden="true" /> : <Share2 size={17} aria-hidden="true" />}
          {preparing ? 'Preparing to share…' : 'Share video'}
        </button>
        <a className={`button ${canShare ? 'button--secondary' : 'button--primary'}`} href={href} download={recapFilename}>
          <Download size={18} aria-hidden="true" /> {downloadLabel}
        </a>
      </div>
      {showHelp ? (
        <p className="share-help" role="status">Download the video, then add it from WhatsApp’s Updates tab or attach it to a post in X.</p>
      ) : canShare ? (
        <p className="share-help">Choose WhatsApp or X in your share menu. In WhatsApp, choose My status if it appears.</p>
      ) : null}
    </div>
  )
}
