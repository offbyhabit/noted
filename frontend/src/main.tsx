import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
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
  const [recovery, setRecovery] = useState<boolean | null>(null)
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
    void api<{ registration: boolean; knowledgeGraphs?: boolean; passwordRecovery?: boolean }>('/auth/config', { signal: controller.signal }).then(value => {
      setRegistration(value.registration); setGraphsEnabled(value.knowledgeGraphs === true); setRecovery(value.passwordRecovery === true)
    }).catch(() => { if (!controller.signal.aborted) setRecovery(false) })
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
    return <AuthForm registering={route === '/register'} registration={registration} recovery={recovery === true} current={user} onAuth={broadcast} />
  }
  if (route === '/reset-password') return <PasswordReset available={recovery} onReset={broadcast} />
  return <Suspense fallback={<Loading />}><Landing user={user} registration={registration} /></Suspense>
}
function Loading() { return <div className="launch-state"><Logo /><p role="status">Opening noted…</p></div> }
function AuthLayout({ children }: { children: ReactNode }) {
  return <main className="auth-page"><div className="auth-form-side"><header><Logo /><a href="/" className="text-link"><ArrowLeft size={15} /> Home</a></header>
    <div className="auth-form">{children}</div></div>
    <Suspense fallback={<div className="theme auth-art" data-scheme="dark" aria-hidden="true" />}><AuthPreview /></Suspense>
  </main>
}

function AuthForm({ registering, registration, recovery, current, onAuth }: { registering: boolean; registration: boolean; recovery: boolean; current: User | null; onAuth: () => void }) {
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
  return <AuthLayout><h1>{registering ? 'Create an account' : 'Sign in to noted'}</h1><p>{registering ? 'Create a workspace on this server.' : 'Enter your email and password to open your workspace.'}</p>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {current && <a className="btn subtle" href="/app">Continue as {current.name}<ArrowRight size={16} /></a>}
      <form onSubmit={submit}>
        {registering && <label>Display name<input name="name" autoComplete="name" required maxLength={100} /></label>}
        <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
        <label>Password<span className="password-input"><input name="password" required type={show ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 12 : undefined} maxLength={128} /><button type="button" className="icon-btn" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
        {!registering && recovery && <p className="auth-switch"><a href="/reset-password">Forgot password?</a></p>}
        {registering && <small className="muted">Use at least 12 characters.</small>}
        <button className="btn primary" disabled={busy}>{busy ? 'One moment…' : registering ? 'Create account' : 'Sign in'}<ArrowRight size={17} /></button>
      </form>
      {(registering || registration) && <p className="auth-switch">{registering ? 'Already have an account? ' : 'New to noted? '}<a href={registering ? '/login' : '/register'}>{registering ? 'Sign in' : 'Create an account'}</a></p>}
  </AuthLayout>
}

function PasswordReset({ available, onReset }: { available: boolean | null; onReset: () => void }) {
  const [step, setStep] = useState<'request' | 'code' | 'done'>('request')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentAt, setSentAt] = useState(0)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (!sentAt) return
    setWaiting(true)
    const timer = window.setTimeout(() => setWaiting(false), Math.max(0, sentAt + 60_000 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [sentAt])

  async function sendCode() {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await api<{ message: string }>('/auth/password-reset/request', { method: 'POST', body: { email } })
      setMessage(result.message); setSentAt(Date.now()); setStep('code')
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not request a reset code.') }
    finally { setBusy(false) }
  }
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') || '')
    if (form.get('repeat') !== password) { setError('The passwords do not match.'); return }
    setBusy(true); setError('')
    try {
      await api('/auth/password-reset/confirm', { method: 'POST', body: { email, code, password } })
      setCode(''); setMessage(''); setStep('done'); onReset()
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not change your password.') }
    finally { setBusy(false) }
  }
  function changeAddress(event: React.ChangeEvent<HTMLInputElement>) { setEmail(event.target.value); setCode(''); setMessage('') }
  const address = <label>Email address<input type="email" name="email" autoComplete="email" required maxLength={254} value={email} onChange={changeAddress} /></label>
  return <AuthLayout>
    <h1>{step === 'done' ? 'Password updated' : 'Reset your password'}</h1>
    {available === null ? <p role="status">Checking password recovery…</p> : available === false ? <p>Password recovery is unavailable on this server.</p>
      : step === 'done' ? <p>Your previous sessions were signed out. Sign in with your new password.</p>
      : <>
        <p>{step === 'request' ? 'Enter the email address for your workspace.' : 'Enter the eight-digit code from your email and choose a new password.'}</p>
        {message && <p className="recovery-message" role="status">{message}</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
        {step === 'request' ? <>
          <form onSubmit={event => { event.preventDefault(); void sendCode() }} className="recovery-form">
            {address}<button className="btn primary" disabled={busy}>{busy ? 'Requesting…' : 'Send reset code'}<ArrowRight size={17} /></button>
          </form>
          <button className="text-link recovery-secondary" type="button" disabled={busy} onClick={() => { setStep('code'); setError('') }}>I already have a code</button>
        </> : <form onSubmit={confirm} className="recovery-form">
          {address}
          <label>Reset code<input type="text" inputMode="numeric" name="code" autoComplete="one-time-code" required minLength={8} maxLength={8} value={code}
            onChange={event => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))} /></label>
          <label>New password<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
          <label>Confirm new password<input name="repeat" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
          <small className="muted">Use at least 12 characters.</small>
          <button className="btn primary" disabled={busy}>{busy ? 'Working…' : 'Reset password'}<ArrowRight size={17} /></button>
          <button type="button" className="text-link recovery-secondary" disabled={busy || waiting} onClick={() => { setStep('request'); setMessage(''); setError('') }}>{waiting ? 'Request another code in a minute' : 'Request another code'}</button>
        </form>}
      </>}
    <p className="auth-switch"><a href="/login">{step === 'done' ? 'Sign in' : 'Back to sign in'}</a></p>
  </AuthLayout>
}
const share = /^\/share\/([^/]+)\/?$/.exec(location.pathname)
if (!share && 'serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js').catch(() => {})
createRoot(document.getElementById('root')!).render(share ? <Suspense fallback={<Loading />}><SharedNote token={share[1]} /></Suspense> : <App />)
