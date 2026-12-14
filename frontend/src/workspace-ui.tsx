import { useRef, useState, type ButtonHTMLAttributes } from 'react'
import { Cloud, CloudCheck, CloudOff, FileText, Star, WifiOff, type LucideIcon } from 'lucide-react'
import { defaultPaneLayout } from './device-preferences'
import type { Live } from './model'
import type { SyncStatus } from './sync'

type Tone = 'neutral' | 'blue' | 'amber' | 'lavender' | 'green' | 'teal' | 'red' | 'slate'
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>

export function NavigationItem({ icon: Icon, tone = 'neutral', selected, children, ...props }: ButtonProps & {
  icon: LucideIcon; tone?: Tone; selected: boolean; children: string
}) {
  return <button type="button" className={'sidebar-nav-btn' + (selected ? ' selected' : '')} title={children} aria-label={children} aria-current={selected ? 'page' : undefined} {...props}>
    <span className="nav-icon" data-tone={tone}><Icon size={18} /></span><span className="nav-label">{children}</span>
  </button>
}

const noteDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
export function NoteRow({ note, selected, category, tag, compact = false, ...props }: ButtonProps & { note: Live<'notes'>; selected: boolean; category?: string; tag?: string; compact?: boolean }) {
  const title = note.data.title || 'Untitled note'
  const description = compact ? '' : (note.data.body.slice(0, 260).split('\n').find(line => line.trim())?.replace(/^#+\s*/, '') || 'Empty note')
  return <button type="button" className={'note-row' + (selected ? ' selected' : '') + (compact ? ' note-row-compact' : '')} title={title} aria-current={selected ? 'true' : undefined} {...props}>
    <span className="note-row-icon" aria-hidden="true"><FileText size={16} /></span>
    <span className="note-row-content">
      <span className="note-row-title"><strong>{title}</strong>{note.data.favorite && <Star className="favorite-mark" aria-label="Favorite" size={11} />}</span>
      {description && <small>{description}</small>}
      <span className="note-row-meta">
        {(category || tag) && <span className="note-row-classification">{category}{category && tag && <span aria-hidden="true"> · </span>}{tag}</span>}
        {note.updatedAt > 0 && <time dateTime={new Date(note.updatedAt).toISOString()}>{noteDate.format(note.updatedAt)}</time>}
      </span>
    </span>
  </button>
}

export function SyncIndicator({ status, issues = 0, onClick }: { status: SyncStatus; issues?: number; onClick?: () => void }) {
  const Icon = status === 'Synced' ? CloudCheck : status === 'Offline' ? WifiOff : status === 'Synchronization failed' ? CloudOff : Cloud
  const content = <><Icon size={15} aria-hidden="true" /><span aria-live="polite">{status}</span>{issues > 0 && <strong>{issues}</strong>}</>
  return onClick
    ? <button type="button" className="sync-indicator" data-sync={status} title={issues ? 'Review synchronization issues' : status} onClick={onClick}>{content}</button>
    : <div className="sync-indicator-view" data-sync={status}>{content}</div>
}

export function PaneResizer({ label, controls, value, min, max, resize }: {
  label: string; controls: string; value: number; min: number; max: number; resize: (value: number) => void
}) {
  const start = useRef<{ x: number; width: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const update = (width: number) => resize(Math.round(Math.min(max, Math.max(min, width))))
  return <div className="pane-resizer" role="separator" aria-orientation="vertical" aria-label={label}
    aria-controls={controls} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} tabIndex={0} data-dragging={dragging}
    onPointerDown={event => {
      if (event.button !== 0) return
      start.current = { x: event.clientX, width: event.currentTarget.parentElement?.getBoundingClientRect().width ?? value }
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragging(true)
    }}
    onPointerMove={event => { if (start.current) update(start.current.width + event.clientX - start.current.x) }}
    onLostPointerCapture={() => { start.current = null; setDragging(false) }}
    onDoubleClick={() => update(controls === 'workspace-navigation' ? defaultPaneLayout.navigationWidth : defaultPaneLayout.explorerWidth)}
    onKeyDown={event => {
      const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (!direction && event.key !== 'Home' && event.key !== 'End') return
      event.preventDefault()
      update(event.key === 'Home' ? min : event.key === 'End' ? max : value + direction! * (event.shiftKey ? 32 : 8))
    }}
  />
}
