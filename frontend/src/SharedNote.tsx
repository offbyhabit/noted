import { useEffect, useRef, useState } from 'react'
import { BookOpen, Radio } from 'lucide-react'
import { Markdown } from './Markdown'
import { Logo } from './ui'

export type SharedDocument = { title: string; body?: string; updatedAt?: number }

export function SharedDocumentView({ note, example = false }: { note: SharedDocument; example?: boolean }) {
  return <article className="shared-document">
    <header className="shared-document-heading">
      <div className="shared-document-details"><BookOpen size={15} />{example ? 'Example shared note' : 'Shared note'}
        {note.updatedAt && <time dateTime={new Date(note.updatedAt).toISOString()}>Updated {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(note.updatedAt)}</time>}
      </div>
      {example ? <h3>{note.title}</h3> : <h1>{note.title}</h1>}
    </header>
    {note.body !== undefined ? <Markdown value={note.body} publicView /> : <p className="share-title-only">Only the title is shared.</p>}
  </article>
}

export function SharedNote({ token }: { token: string }) {
  const [note, setNote] = useState<SharedDocument | null>(null)
  const [viewers, setViewers] = useState<number | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const visit = useRef('')

  useEffect(() => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) { setPhase('unavailable'); return }
    if (!visit.current) visit.current = crypto.randomUUID()
    const endpoint = '/api/v1/shared/' + token
    let stream: EventSource | undefined
    let request: AbortController | undefined
    let disposed = false

    function unavailable() {
      request?.abort()
      stream?.close()
      setNote(null)
      setViewers(null)
      setPhase('unavailable')
      document.title = 'Shared note unavailable · noted.'
    }

    async function load(initial = false) {
      request?.abort()
      const controller = new AbortController()
      request = controller
      try {
        const response = await fetch(endpoint, { credentials: 'omit', signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted || disposed) return false
        if (response.status === 404) { unavailable(); return false }
        if (!response.ok) throw new Error('Unable to load the shared note.')
        const value: SharedDocument = await response.json()
        if (controller.signal.aborted || disposed) return false
        setNote(value)
        setPhase('ready')
        document.title = value.title + ' · noted.'
        return true
      } catch {
        if (!controller.signal.aborted && !disposed && initial) setPhase('error')
        return false
      }
    }

    async function connect() {
      stream?.close()
      if (!await load(true) || disposed) return
      stream = new EventSource(endpoint + '/events?visit=' + visit.current)
      stream.addEventListener('presence', (event: MessageEvent<string>) => {
        const count = Number(event.data)
        if (Number.isSafeInteger(count) && count >= 0) setViewers(count)
      })
      stream.addEventListener('refresh', () => { void load() })
      stream.addEventListener('unavailable', unavailable)
      stream.onerror = () => { setViewers(null); void load() }
    }

    const suspend = () => { request?.abort(); stream?.close() }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void connect() }
    void connect()
    window.addEventListener('pagehide', suspend)
    window.addEventListener('pageshow', restore)
    return () => {
      disposed = true
      suspend()
      window.removeEventListener('pagehide', suspend)
      window.removeEventListener('pageshow', restore)
    }
  }, [token, retry])

  return <div className="theme public-note" data-scheme="dark">
    <a className="skip-link" href="#shared-content">Skip to note</a>
    <header className="public-note-bar"><Logo />
      {phase === 'ready' && <span className="shared-presence" role="status"><Radio size={15} />
        {viewers === null ? 'Viewer count unavailable' : `${viewers} viewing now`}
      </span>}
    </header>
    <main id="shared-content">
      {phase === 'ready' && note ? <SharedDocumentView note={note} /> :
        <section className="public-note-state">
          <BookOpen size={24} />
          {phase === 'loading' ? <h1>Opening shared note…</h1> : <>
            <h1>{phase === 'unavailable' ? 'This note is unavailable.' : 'Could not open this note.'}</h1>
            <p>{phase === 'unavailable' ? 'The link may have been replaced or sharing turned off.' : 'Check your connection and try again.'}</p>
            {phase === 'error' && <button className="btn subtle" onClick={() => { setPhase('loading'); setRetry(value => value + 1) }}>Try again</button>}
          </>}
        </section>}
    </main>
  </div>
}
