import type { RefObject } from 'react'
import { ArrowDown, ArrowUp, BookImage, Camera, Check, Film, Plus, Sparkles, Trash2 } from 'lucide-react'
import { MEMORY_IDEAS, memoryHasContent, memoryIdea, useMemoryMediaUrl } from './memories'
import type { Memory } from './memories'
import './memories.css'

type MemoriesBoardProps = {
  memories: Memory[]
  heading: RefObject<HTMLHeadingElement | null>
  readyCount: number
  onPreview: () => void
  onAdd: (title?: string) => void
  onApplyStory: () => void
  onEdit: (index: number) => void
  onMove: (index: number, direction: -1 | 1) => void
  onRemove: (index: number) => void
}

const mediaLabels = { image: 'Photo memory', screenshot: 'Screenshot', video: 'Video clip' }

export function MemoriesBoard({ memories, heading, readyCount, onPreview, onAdd, onApplyStory, onEdit, onMove, onRemove }: MemoriesBoardProps) {
  const storyApplied = memories.some((memory) => memory.story)

  return (
    <section className="memories-board workshop-enter" aria-labelledby="memories-heading">
      <header className="memories-heading">
        <div>
          <div className="workshop-overline"><span /> Your 2026 recap</div>
          <h1 id="memories-heading" className="workshop-heading" ref={heading} tabIndex={-1}>Your memories.</h1>
          <p className="workshop-copy">Tell your year in the order you want. Start with a prompt or make a memory of your own.</p>
        </div>
        <button type="button" className="button button--primary" disabled={!readyCount} onClick={onPreview}>
          <Film size={18} aria-hidden="true" /> Create preview
        </button>
      </header>

      <section className="memory-story" aria-labelledby="memory-story-heading">
        <div>
          <h2 id="memory-story-heading"><Sparkles size={19} aria-hidden="true" /> My year in four memories</h2>
          <p>Open with a chapter title, share a quiet win and a screenshot with a story, then leave a note for 2027.</p>
        </div>
        <button type="button" className="button button--secondary button--compact" disabled={storyApplied} onClick={onApplyStory}>
          {storyApplied ? <Check size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
          {storyApplied ? 'Story prompts added' : 'Use this story'}
        </button>
      </section>

      <div className="memories-layout">
        <div className="memories-lineup">
          <div className="memories-list-heading">
            <div>
              <h2>Memory lineup</h2>
              <p aria-live="polite">{readyCount} {readyCount === 1 ? 'memory' : 'memories'} ready for your recap</p>
            </div>
            <button type="button" className="button button--secondary button--compact" onClick={() => onAdd()}>
              <Plus size={17} aria-hidden="true" /> Add custom memory
            </button>
          </div>

          <ol className="memories-list">
            {memories.map((memory, index) => {
              const title = memory.prompt.trim() || memoryIdea(memory)?.title || memory.caption.trim() || 'Untitled memory'
              const mediaLabel = memory.media && mediaLabels[memory.media.kind]
              const detail = memory.caption.trim() || mediaLabel || (memoryHasContent(memory) ? 'Text memory' : 'Add a title, caption, or media')
              return (
                <li className="memories-list-item" key={memory.id}>
                  <button type="button" className="memory-item-edit" onClick={() => onEdit(index)} aria-label={`Edit memory ${index + 1}, ${title}`}>
                    <span className="memory-list-order" aria-hidden="true">{index + 1}</span>
                    <MemoryThumbnail memory={memory} />
                    <span className="memory-item-copy">
                      <strong>{title}</strong>
                      <span>{detail}</span>
                    </span>
                  </button>
                  <div className="memory-item-actions">
                    <button type="button" className="icon-button" title="Move earlier" aria-label={`Move memory ${index + 1} earlier`} disabled={!index} onClick={() => onMove(index, -1)}>
                      <ArrowUp size={17} aria-hidden="true" />
                    </button>
                    <button type="button" className="icon-button" title="Move later" aria-label={`Move memory ${index + 1} later`} disabled={index === memories.length - 1} onClick={() => onMove(index, 1)}>
                      <ArrowDown size={17} aria-hidden="true" />
                    </button>
                    {memory.starter === undefined && (
                      <button type="button" className="icon-button memory-item-remove" title="Remove memory" aria-label={`Remove memory ${index + 1}`} onClick={() => onRemove(index)}>
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
        </div>

        <aside className="memory-ideas" aria-labelledby="memory-ideas-heading">
          <h2 id="memory-ideas-heading"><Sparkles size={19} aria-hidden="true" /> Memory ideas</h2>
          <p>Pick a thought to start a new memory.</p>
          <ul>
            {MEMORY_IDEAS.map(({ title }) => (
              <li key={title}>
                <button type="button" onClick={() => onAdd(title)}>
                  {title} <Plus size={17} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  )
}

function MemoryThumbnail({ memory }: { memory: Memory }) {
  const url = useMemoryMediaUrl(memory.media?.src)
  const kind = memory.media?.kind

  return (
    <span className={`memory-thumb${kind === 'screenshot' ? ' memory-thumb--screenshot' : ''}`} aria-hidden="true">
      {url && (kind === 'video'
        ? <video src={url} muted playsInline preload="metadata" />
        : <img src={url} alt="" loading="lazy" />)}
      {!url && (memory.starter === undefined ? <BookImage size={19} /> : <Camera size={18} />)}
    </span>
  )
}
