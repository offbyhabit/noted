import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Copy, Link2, Radio } from 'lucide-react'
import { api, ApiError } from './api'
import { Modal } from './ui'

type Visibility = { mode: 'full' | 'title'; showUpdated: boolean }
type ShareStatus = Visibility & {
  enabled: boolean
  url?: string
  totalViews: number
  recentViews: number
  lastViewedAt?: number
  live: number
}

export function ShareDialog({ id, title, account, close }: { id: string; title: string; account: string; close: () => void }) {
  const path = '/notes/' + id + '/share'
  const [status, setStatus] = useState<ShareStatus | null>(null)
  const [draft, setDraft] = useState<Visibility | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [message, setMessage] = useState('')
  const [confirm, setConfirm] = useState<'replace' | 'disable' | null>(null)
  const [refresh, setRefresh] = useState(0)
  const link = useRef<HTMLInputElement>(null)
  const visibility = draft ?? (status ? { mode: status.mode, showUpdated: status.showUpdated } : null)
  const dirty = Boolean(draft && status && (draft.mode !== status.mode || draft.showUpdated !== status.showUpdated))

  useEffect(() => {
    if (pending) return
    const controller = new AbortController()
    let timer: number
    async function poll() {
      try {
        const current = await api<ShareStatus>(path, { account, signal: controller.signal })
        if (!controller.signal.aborted) {
          setStatus(current)
          setStale(false)
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          if (err instanceof ApiError && (err.status === 404 || err.status === 401)) {
            setStatus(null)
            setError(err.status === 404 ? 'This note is unavailable on the server.' : 'Sign in again to manage this link.')
            return
          }
          setStale(true)
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 3000)
    }
    void poll()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [path, account, pending, refresh])

  async function update(action: 'save' | 'replace' | 'disable') {
    if (!visibility) return
    setPending(true)
    setMessage('')
    setError('')
    try {
      const result = await api<ShareStatus>(path, {
        account,
        method: action === 'disable' ? 'DELETE' : 'PUT',
        body: action === 'disable' ? undefined : { ...visibility, regenerate: action === 'replace' },
      })
      setStatus(result)
      setDraft(null)
      setConfirm(null)
      setMessage(action === 'disable' ? 'Public link revoked.' : action === 'replace' ? 'New link created.' : 'Sharing settings saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update sharing.')
    } finally { setPending(false) }
  }

  async function copy() {
    if (!status?.url) return
    try {
      await navigator.clipboard.writeText(status.url)
      setMessage('Link copied.')
    } catch {
      link.current?.focus()
      link.current?.select()
      setMessage('Link selected. Copy it with your keyboard.')
    }
  }

  return <Modal title="Share note" close={close} className="share-dialog">
    <p className="share-dialog-note"><Link2 size={16} /><strong>{title}</strong></p>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!status || !visibility ? <div className="share-loading">
      {!error && <p>{stale ? 'The server is unavailable.' : 'Checking sharing settings…'}</p>}
      {(error || stale) && <button className="btn subtle small" onClick={() => { setError(''); setRefresh(value => value + 1) }}>Try again</button>}
    </div> : <>
      <p className="muted">Anyone with the link can read the fields you choose. Changes you save to this note are reflected in the shared version.</p>
      {status.url && <div className="share-link-row">
        <input ref={link} aria-label="Public link" value={status.url} readOnly />
        <button type="button" className="btn subtle small" onClick={() => void copy()}><Copy size={15} /> Copy</button>
        <a className="icon-btn" href={status.url} target="_blank" rel="noopener noreferrer" aria-label="Open public link" title="Open public link"><ArrowUpRight size={17} /></a>
      </div>}
      <fieldset className="share-visibility" disabled={pending}>
        <legend>What visitors can see</legend>
        <label><select aria-label="Shared content" value={visibility.mode} onChange={event => setDraft({ ...visibility, mode: event.target.value === 'title' ? 'title' : 'full' })}>
          <option value="full">Title and note body</option><option value="title">Title only</option>
        </select></label>
        <label className="share-check"><input type="checkbox" checked={visibility.showUpdated} onChange={event => setDraft({ ...visibility, showUpdated: event.target.checked })} /> Show last edited date</label>
      </fieldset>
      {(status.enabled || status.totalViews > 0) && <section className="share-analytics" aria-label="Share analytics">
        <dl><div><dt><Radio size={14} /> Live</dt><dd>{status.enabled && stale ? '—' : status.live.toLocaleString()}</dd></div>
          <div><dt>Last 7 days</dt><dd>{status.recentViews.toLocaleString()}</dd></div>
          <div><dt>Total views</dt><dd>{status.totalViews.toLocaleString()}</dd></div></dl>
        {status.lastViewedAt && <p>Last viewed {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(status.lastViewedAt)}</p>}
      </section>}
      {confirm ? <div className="share-confirm">
        <p>{confirm === 'replace' ? 'Anyone using the current link will lose access. Create a replacement?' : 'Anyone using this link will lose access. Turn off sharing?'}</p>
        <div className="dialog-actions"><button className="btn subtle" disabled={pending} onClick={() => setConfirm(null)}>Cancel</button>
          <button className="btn danger" disabled={pending} onClick={() => void update(confirm)}>{confirm === 'replace' ? 'Replace link' : 'Revoke link'}</button></div>
      </div> : <div className="dialog-actions share-actions">
        {status.enabled && <><button className="btn subtle small" disabled={pending} onClick={() => setConfirm('replace')}>Regenerate link</button>
          <button className="btn subtle small danger-text" disabled={pending} onClick={() => setConfirm('disable')}>Turn off sharing</button></>}
        {(!status.enabled || dirty) && <button className="btn primary" disabled={pending} onClick={() => void update('save')}>{status.enabled ? 'Save visibility' : 'Create public link'}</button>}
      </div>}
      {message && <p className="share-message" role="status">{message}</p>}
    </>}
  </Modal>
}
