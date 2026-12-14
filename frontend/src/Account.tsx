import { useEffect, useState, type FormEvent } from 'react'
import { Download, LogOut, ShieldCheck, Trash2 } from 'lucide-react'
import { api } from './api'
import { download, type User } from './model'
import { Modal } from './ui'

interface Session { id: string; label: string; createdAt: number; expiresAt: number; current: boolean }
export function Account({ user, update, leave, pending, localExport, clearLocal }: {
  user: User; update: (user: User) => void; leave: () => void; pending: number; localExport: () => Promise<unknown>; clearLocal: () => Promise<void>
}) {
  const [sessions, setSessions] = useState<Session[]>([])
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<'delete' | 'all' | 'current' | null>(null)
  const account = user.id
  async function reload() { setSessions(await api<Session[]>('/sessions', { account })) }
  useEffect(() => {
    const controller = new AbortController()
    api<Session[]>('/sessions', { account, signal: controller.signal }).then(setSessions).catch(error => { if (!controller.signal.aborted) setFailure(error.message) })
    return () => controller.abort()
  }, [account])
  async function task(operation: () => Promise<void>) {
    setMessage(''); setFailure(''); setBusy(true)
    try { await operation() } catch (error) { setFailure(error instanceof Error ? error.message : 'The request failed.') } finally { setBusy(false) }
  }
  function profile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name')
    void task(async () => { update(await api<User>('/account', { method: 'PATCH', body: { name }, account })); setMessage('Profile updated.') })
  }
  function password(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = Object.fromEntries(new FormData(form))
    void task(async () => {
      await api('/account/password', { account, method: 'POST', body: fields })
      form.reset(); await reload(); setMessage('Password updated and other sessions revoked.')
    })
  }
  function destroy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    void task(async () => { await api('/account', { method: 'DELETE', body: { password }, account }); try { await clearLocal() } finally { leave() } })
  }
  function revoke(id?: string) {
    void task(async () => {
      await api('/sessions' + (id ? '/' + id : ''), { method: 'DELETE', account })
      if (!id || sessions.some(item => item.id === id && item.current)) leave()
      else { await reload(); setMessage('Session revoked.') }
    })
  }
  return <div className="account-settings">
    {failure && <p className="inline-error" role="alert">{failure}</p>}{message && <p className="inline-success" role="status">{message}</p>}
    <section><h2>Profile</h2><form onSubmit={profile}><label>Display name<input name="name" required maxLength={100} defaultValue={user.name} /></label><label>Email address<input value={user.email} readOnly /></label><button className="btn primary" disabled={busy}>Save profile</button></form></section>
    <section><h2>Password</h2><form onSubmit={password}><label>Current password<input type="password" name="current" autoComplete="current-password" required maxLength={128} /></label><label>New password<input type="password" name="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label><button className="btn primary" disabled={busy}>Change password</button></form></section>
    <section><h2>Active sessions</h2>
      {sessions.length === 0 ? <p className="muted">No sessions to display.</p> : <ul className="sessions-list">{sessions.map(item => <li key={item.id}><div className="soft-icon"><ShieldCheck size={17} /></div><div><strong>{item.current ? 'This browser' : /Mobile|iPhone|Android/i.test(item.label) ? 'Mobile browser' : 'Web browser'}</strong><small title={item.label}>Signed in {new Date(item.createdAt).toLocaleString()}</small></div><button className="btn subtle small" onClick={() => item.current && pending ? setConfirmation('current') : revoke(item.id)} disabled={busy}>Revoke</button></li>)}</ul>}
      <button className="btn subtle" onClick={() => setConfirmation('all')}><LogOut size={16} /> Revoke all sessions</button>
    </section>
    <section><h2>Your data</h2><p className="muted">Download your notes, revisions, notebooks, tags, mind maps, profile, and appearance preferences in JSON.</p>
      <div className="settings-actions"><button className="btn subtle" disabled={busy} onClick={() => void task(async () => download('noted-account.json', JSON.stringify(await api('/account/export', { account }), null, 2), 'application/json'))}><Download size={16} /> Export account data</button>
        <button className="btn subtle" onClick={() => void task(async () => download('noted-local-changes.json', JSON.stringify(await localExport(), null, 2), 'application/json'))}><Download size={16} /> Export local cache</button></div>
    </section>
    <section><h2>Delete account</h2><p className="muted">Permanently delete this account and its data from the server.</p><button className="btn danger" onClick={() => setConfirmation('delete')}><Trash2 size={16} /> Delete account</button></section>
    {confirmation === 'current' && <Modal title="Revoke this session?" close={() => setConfirmation(null)}><p>Pending changes stay in this browser until you sign in again.</p>{failure && <p role="alert" className="inline-error">{failure}</p>}<div className="dialog-actions"><button className="btn subtle" onClick={() => setConfirmation(null)}>Cancel</button><button className="btn danger" disabled={busy} onClick={() => revoke(sessions.find(item => item.current)?.id)}>Revoke this session</button></div></Modal>}
    {confirmation === 'all' && <Modal title="Revoke every session?" close={() => setConfirmation(null)}><p>This will sign you out on every device. {pending > 0 && 'Pending changes stay in this browser until you sign in again.'}</p>{failure && <p role="alert" className="inline-error">{failure}</p>}<div className="dialog-actions"><button className="btn subtle" onClick={() => setConfirmation(null)}>Cancel</button><button className="btn danger" disabled={busy} onClick={() => revoke()}>Revoke sessions</button></div></Modal>}
    {confirmation === 'delete' && <Modal title="Delete your account?" close={() => setConfirmation(null)}><p>This deletes your notes, notebooks, mind maps, settings, and sessions. Export any pending changes you want to keep first.</p>{failure && <p role="alert" className="inline-error">{failure}</p>}<form onSubmit={destroy}><label>Current password<input name="password" type="password" autoComplete="current-password" required /></label><div className="dialog-actions"><button type="button" className="btn subtle" onClick={() => setConfirmation(null)}>Cancel</button><button className="btn danger" disabled={busy}>Delete permanently</button></div></form></Modal>}
  </div>
}
