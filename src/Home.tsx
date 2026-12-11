import { Clapperboard, Film, Images, LockKeyhole, Play, Share2 } from 'lucide-react'
import './home.css'

type HomeProps = {
  onStart: () => void
  onDemo: () => void
}

const stages = [
  { Icon: Images, label: 'Pick your moments', description: 'Photos, screenshots, or a short clip.' },
  { Icon: Clapperboard, label: 'Make it yours', description: 'Answer prompts, add captions, pick a look.' },
  { Icon: Share2, label: 'Share the video', description: 'Save a vertical MP4 for Status, Stories, or X.' },
]

export function Home({ onStart, onDemo }: HomeProps) {
  return (
    <main className="recap-home">
      <section className="recap-hero" aria-labelledby="recap-hero-title">
        <div className="recap-hero-copy">
          <p className="recap-hero-label">2026 year in review</p>
          <h1 id="recap-hero-title">
            A year worth <em>remembering.</em>
          </h1>
          <p className="recap-hero-description">
            Turn the photos, screenshots, and clips that defined your 2026 into a vertical video you can keep or share.
          </p>

          <div className="recap-hero-actions">
            <button type="button" className="recap-home-start" onClick={onStart}>Start my recap</button>
            <button type="button" className="recap-home-example" onClick={onDemo}>
              <Play size={15} aria-hidden="true" /> Try an example
            </button>
          </div>
          <p className="recap-home-privacy">
            <LockKeyhole size={14} aria-hidden="true" /> Edit your memories on your device.
          </p>
        </div>

        <div className="recap-collage">
          <div className="recap-collage-glow" aria-hidden="true" />

          <div className="recap-print recap-print-left" aria-hidden="true">
            <img src="/demo/kitchen-coffee.webp" alt="" />
            <span>Slow mornings</span>
          </div>
          <div className="recap-print recap-print-right" aria-hidden="true">
            <img src="/demo/friends-table.webp" alt="" />
            <span>Good company</span>
          </div>

          <button type="button" className="recap-cover" onClick={onDemo} aria-label="Open the example recap">
            <img src="/demo/dusk-drive.webp" alt="" fetchPriority="high" />
            <span className="recap-cover-shade" aria-hidden="true" />
            <span className="recap-cover-top" aria-hidden="true">
              <span>MY YEAR IN</span>
              <span><Film size={13} /> 00:15</span>
            </span>
            <span className="recap-cover-year" aria-hidden="true">2026</span>
            <span className="recap-cover-play" aria-hidden="true"><Play size={20} fill="currentColor" /></span>
            <span className="recap-cover-caption" aria-hidden="true">Taking the long way home.</span>
            <span className="recap-cover-progress" aria-hidden="true"><i /><i /><i /></span>
          </button>
        </div>
      </section>

      <ul className="recap-home-stages" aria-label="How to make a recap">
        {stages.map(({ Icon, label, description }) => (
          <li key={label}>
            <span className="recap-home-stage-icon"><Icon size={20} strokeWidth={1.55} aria-hidden="true" /></span>
            <div><strong>{label}</strong><p>{description}</p></div>
          </li>
        ))}
      </ul>
    </main>
  )
}
