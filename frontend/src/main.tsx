import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, ArrowRight, Eye, EyeOff } from 'lucide-react'
import '@fontsource-variable/inter'
import './styles.css'
import './workspace.css'
import './public.css'
import './sharing.css'
import { api, ApiError } from './api'
import { Logo } from './ui'
import type { User } from './model'

const Landing = lazy(() => import('./Landing').then(module => ({ default: module.Landing })))
const AuthPreview = lazy(() => import('./AuthPreview').then(module => ({ default: module.AuthPreview })))
const Workspace = lazy(() => import('./Workspace').then(module => ({ default: module.Workspace })))
const SharedNote = lazy(() => import('./SharedNote').then(module => ({ default: module.SharedNote })))
function App() {
  const route = location.pathname
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [registration, setRegistration] = useState(false)
  const [graphsEnabled, setGraphsEnabled] = useState(false)
  const [error, setError] = useState('')
  const broadcast = useCallback(() => {
    const channel = new BroadcastChannel('noted-auth')
    channel.postMessage('refresh')
    channel.close()
  }, [])
  const leave = useCallback(() => { broadcast(); location.replace('/login') }, [broadcast])
  const expired = useCallback(() => { location.replace('/login?expired=1') }, [])
  useEffect(() => {
    const controller = new AbortController()
    const channel = new BroadcastChannel('noted-auth')
    async function refresh() {
      try { setUser(await api<User | null>('/auth/session', { signal: controller.signal })); setError('') }
      catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof ApiError && err.status === 401) setUser(null)
        else setError('Could not reach your server. Reconnect to open your workspace.')
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }
    void refresh()
    void api<{ registration: boolean; knowledgeGraphs?: boolean }>('/auth/config', { signal: controller.signal }).then(value => { setRegistration(value.registration); setGraphsEnabled(value.knowledgeGraphs === true) }).catch(() => {})
    channel.onmessage = () => { void refresh() }
    return () => { controller.abort(); channel.close() }
  }, [])
  if (route === '/app') {
    if (loading) return <Loading />
    if (!user && error) return <div className="launch-state"><Logo /><p>{error}</p><button className="btn primary" onClick={() => location.reload()}>Try again</button></div>
    if (!user) { location.replace('/login'); return <Loading /> }
    return <Suspense fallback={<Loading />}><Workspace key={user.id} graphsEnabled={graphsEnabled} user={user} update={setUser} leave={leave} expired={expired} /></Suspense>
  }
  if (route === '/login' || route === '/register') {
    return <AuthForm registering={route === '/register'} registration={registration} current={user} onAuth={broadcast} />
  }
  return <Suspense fallback={<Loading />}><Landing user={user} registration={registration} /></Suspense>
}
function Loading() { return <div className="launch-state"><Logo /><p role="status">Opening noted…</p></div> }
function AuthForm({ registering, registration, current, onAuth }: { registering: boolean; registration: boolean; current: User | null; onAuth: () => void }) {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(new URLSearchParams(location.search).has('expired') ? 'Your session ended. Sign in to continue syncing.' : '')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true); setError('')
    try {
      await api('/auth/' + (registering ? 'register' : 'login'), { body, method: 'POST' })
      onAuth(); location.assign('/app')
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not connect to the server.') }
    finally { setBusy(false) }
  }
  return <main className="auth-page"><div className="auth-form-side"><header><Logo /><a href="/" className="text-link"><ArrowLeft size={15} /> Home</a></header>
    <div className="auth-form"><h1>{registering ? 'Create an account' : 'Sign in to noted'}</h1><p>{registering ? 'Create a workspace on this server.' : 'Enter your email and password to open your workspace.'}</p>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {current && <a className="btn subtle" href="/app">Continue as {current.name}<ArrowRight size={16} /></a>}
      <form onSubmit={submit}>
        {registering && <label>Display name<input name="name" autoComplete="name" required maxLength={100} /></label>}
        <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        <label>Password<span className="password-input"><input name="password" required type={show ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 12 : undefined} maxLength={128} /><button type="button" className="icon-btn" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
        {registering && <small className="muted">Use at least 12 characters.</small>}
        <button className="btn primary" disabled={busy}>{busy ? 'One moment…' : registering ? 'Create account' : 'Sign in'}<ArrowRight size={17} /></button>
      </form>
      {(registering || registration) && <p className="auth-switch">{registering ? 'Already have an account? ' : 'New to noted? '}<a href={registering ? '/login' : '/register'}>{registering ? 'Sign in' : 'Create an account'}</a></p>}
    </div></div>
    <Suspense fallback={<div className="theme auth-art" data-scheme="dark" aria-hidden="true" />}><AuthPreview /></Suspense>
  </main>
}
const share = /^\/share\/([^/]+)\/?$/.exec(location.pathname)
if (!share && 'serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})
createRoot(document.getElementById('root')!).render(share ? <Suspense fallback={<Loading />}><SharedNote token={share[1]} /></Suspense> : <App />)
