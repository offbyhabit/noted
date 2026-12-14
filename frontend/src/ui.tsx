import { useEffect, useRef, type ReactNode } from 'react'
import { MoreHorizontal, X, type LucideIcon } from 'lucide-react'

export function Logo({ href = '/' }: { href?: string }) {
  return <a className="wordmark" href={href} aria-label="noted home"><img src="/icon.svg" width="32" height="32" alt="" /><span>noted<span className="wordmark-dot">.</span></span></a>
}
export function Modal({ title, close, children, className = '' }: { title: string; close: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])
  return <dialog className={'dialog ' + className} ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className="dialog-inner"><header><h2>{title}</h2><button className="icon-btn" type="button" aria-label="Close dialog" onClick={close}><X size={20} /></button></header>{children}</div>
  </dialog>
}
export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return <div className="empty"><div className="soft-icon"><Icon size={23} /></div><h2>{title}</h2>{children}</div>
}
export function nameInitial(name: string) { return name.trim().slice(0, 1).toLocaleUpperCase() }

export function ContextMenu({ label, icon: Icon = MoreHorizontal, className = '', trigger, children }: {
  label: string; icon?: LucideIcon; className?: string; trigger?: ReactNode; children: ReactNode
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const menu = ref.current
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) menu.open = false
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])
  return <details ref={ref} className={'popup ' + className} onBlur={event => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !event.currentTarget.open) return
    event.stopPropagation()
    event.currentTarget.open = false
    event.currentTarget.querySelector('summary')?.focus()
  }}>
    <summary className={trigger ? 'account-trigger' : 'icon-btn'} title={label} aria-label={label}>{trigger ?? <Icon size={17} />}</summary>
    <div className="popup-panel" onClick={event => {
      if (event.target instanceof Element && event.target.closest('button')) {
        if (ref.current) ref.current.open = false
        ref.current?.querySelector('summary')?.focus()
      }
    }}>{children}</div>
  </details>
}
