import { useEffect, useState, type FormEvent } from 'react'
import { ClipboardCopy, FileCode2, KeyRound, Plus, RefreshCw } from 'lucide-react'
import { api } from './api'
import { defaultSelection, errorText, type Options, type Scope, type Selection } from './ai-client'
import { ScopeControls } from './AIControls'
import { Empty, Modal } from './ui'
import './ai-workspace.css'
import './token-settings.css'

type Token = { id: string; name: string; scopes: string[]; grants: Scope; createdAt: number; expiresAt: number; revokedAt?: number; lastUsedAt?: number }
type Issued = Token & { secret: string }
const path = '/account/api-tokens'
const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

export function TokenSettings({ account, options, canChat }: { account: string; options: Options; canChat: boolean }) {
  const [list, setList] = useState<Token[]>([])
  const [editing, setEditing] = useState(false)
  const [issued, setIssued] = useState<Issued | null>(null)
  const [revoke, setRevoke] = useState<Token | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void api<Token[]>(path, { account, signal: controller.signal }).then(items => { if (!controller.signal.aborted) setList(items) })
      .catch(issue => { if (!controller.signal.aborted) setError(errorText(issue)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [account])

  async function create(name: string, expiresDays: number, scopes: string[], grants: Scope) {
    setBusy(true); setError('')
    try {
      const generated = await api<Issued>(path, { method: 'POST', account, body: { name, expiresDays, scopes, grants } })
      const { secret, ...metadata } = generated
      setList(current => [metadata, ...current]); setEditing(false); setIssued({ ...metadata, secret }); setCopied(false)
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }
  async function revokeToken() {
    if (!revoke) return
    setBusy(true); setError('')
    try {
      await api(path + '/' + revoke.id, { method: 'DELETE', account })
      setRevoke(null)
      setList(await api<Token[]>(path, { account }))
    } catch (issue) { setError(errorText(issue)) }
    finally { setBusy(false) }
  }
  async function copyToken(secret: string) {
    try { await navigator.clipboard.writeText(secret); setCopied(true) }
    catch { setError('Select and copy the token manually.') }
  }
  async function refresh() {
    setLoading(true); setError('')
    try { setList(await api<Token[]>(path, { account })) }
    catch (issue) { setError(errorText(issue)) }
    finally { setLoading(false) }
  }

  return <section className="token-settings" aria-label="API tokens">
    <header><div><h2>API tokens</h2><p className="muted">Grant another app access to selected knowledge sources.</p></div>
      <div className="token-toolbar"><button type="button" className="icon-btn" aria-label="Refresh tokens" title="Refresh tokens" disabled={loading || busy} onClick={() => void refresh()}><RefreshCw size={16} /></button>
        <button type="button" className="btn primary small" onClick={() => { setEditing(true); setError('') }}> <Plus size={16} /> Create token</button></div></header>
    <a href="/api/v1/openapi.yaml" className="token-doc-link"><FileCode2 size={15} /> API specification</a>
    {error && !editing && !revoke && <p className="inline-error" role="alert">{error}</p>}
    {loading ? <p className="muted" role="status">Loading tokens…</p> : list.length ? <ul className="token-list">{list.map(token => <TokenRow key={token.id} token={token} options={options}
      onRevoke={() => { setRevoke(token); setError('') }} />)}</ul> : <Empty icon={KeyRound} title="No API tokens" />}
    {editing && <TokenForm options={options} canChat={canChat} busy={busy} error={error} close={() => { if (!busy) setEditing(false) }} save={create} />}
    {issued && <Modal title="Copy your API token" close={() => setIssued(null)}>
      <p>The token is shown once. Save it somewhere private before closing.</p>
      <label>API token<input type="text" autoComplete="off" spellCheck={false} readOnly value={issued.secret} onFocus={event => event.currentTarget.select()} /></label>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="btn subtle" onClick={() => setIssued(null)} type="button">Done</button>
        <button type="button" className="btn primary" onClick={() => void copyToken(issued.secret)}>
          <ClipboardCopy size={16} />{copied ? 'Copied' : 'Copy token'}</button></div>
    </Modal>}
    {revoke && <Modal title="Revoke API token?" close={() => { if (!busy) setRevoke(null) }}>
      <p>Revoke “{revoke.name}”? Apps using this token will lose access.</p>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="btn subtle" disabled={busy} onClick={() => setRevoke(null)}>Cancel</button>
        <button type="button" className="btn danger" disabled={busy} onClick={() => void revokeToken()}>Revoke token</button></div>
    </Modal>}
  </section>
}

function TokenRow({ token, options, onRevoke }: { token: Token; options: Options; onRevoke: () => void }) {
  const inactive = !!token.revokedAt || token.expiresAt <= Date.now()
  const names = [
    ...(token.grants.graphIds ?? []).map(id => options.graphs.find(item => item.id === id)?.data.title),
    ...(token.grants.folderIds ?? []).map(id => options.folders.find(item => item.id === id)?.data.name),
    ...(token.grants.noteIds ?? []).map(id => options.notes.find(item => item.id === id)?.data.title),
  ].filter(Boolean)
  return <li><div className="token-icon soft-icon"><KeyRound size={17} /></div><div className="token-meta"><strong>{token.name}</strong>
    <span>{token.scopes.map(scope => scope === 'knowledge:read' ? 'Read knowledge' : 'Local AI').join(' · ')}</span>
    {names.length > 0 && <span title={names.join(', ')}>{names.join(', ')}</span>}
    <small>{token.revokedAt ? `Revoked ${date(token.revokedAt)}` : inactive ? `Expired ${date(token.expiresAt)}` : `Expires ${date(token.expiresAt)}`} · {token.lastUsedAt ? `Used ${date(token.lastUsedAt)}` : 'Never used'}</small>
  </div>{!inactive && <button className="btn subtle small" type="button" onClick={onRevoke} aria-label={'Revoke ' + token.name}>Revoke</button>}</li>
}

function TokenForm({ options, canChat, busy, error, close, save }: {
  options: Options; canChat: boolean; busy: boolean; error: string; close: () => void;
  save: (name: string, expires: number, scopes: string[], grants: Scope) => Promise<void>;
}) {
  const [selection, setSelection] = useState<Selection>(defaultSelection)
  const [read, setRead] = useState(true)
  const [chat, setChat] = useState(false)
  const scope = selection.scope
  const anyGrant = (scope.graphIds?.length || 0) + (scope.folderIds?.length || 0) + (scope.noteIds?.length || 0) > 0
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const scopes = [...(read ? ['knowledge:read'] : []), ...(chat ? ['ai:chat'] : [])]
    void save(String(data.get('name')), Number(data.get('expires')), scopes, read ? scope : {})
  }
  return <Modal title="Create API token" close={close} className="token-create-dialog"><form className="token-form" onSubmit={submit}>
    <div className="token-form-fields"><label>Token name<input name="name" required maxLength={100} autoFocus /></label>
      <label>Expires after<select name="expires" defaultValue="30"><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option></select></label></div>
    <fieldset><legend>Permissions</legend>
      <label><input type="checkbox" checked={read} onChange={event => setRead(event.target.checked)} /> Read selected knowledge</label>
      {canChat && <label><input type="checkbox" checked={chat} onChange={event => setChat(event.target.checked)} /> Run local AI</label>}
    </fieldset>
    {read && <><p className="muted">Graphs include linked notes. Notebooks include their subfolders.</p>
      <ScopeControls options={options} selection={selection} onChange={setSelection} disabled={busy} grants /></>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button className="btn subtle" type="button" disabled={busy} onClick={close}>Cancel</button>
      <button className="btn primary" disabled={busy || (!read && !chat) || (read && !anyGrant)}>{busy ? 'Creating…' : 'Create token'}</button></div>
  </form></Modal>
}
