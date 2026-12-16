import { useDeferredValue, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, BookOpen, CircuitBoard, FilePlus2, History, MessageSquare, PanelRightOpen, Plus, RotateCcw, Square, Trash2 } from 'lucide-react'
import { api } from './api'
import { defaultSelection, errorText, streamAI, type Context, type Conversation, type Detail, type Message, type Options, type Ref, type Selection } from './ai-client'
import { ModelControls, ScopeControls, useProviders } from './AIControls'
import { ContextInspector } from './ContextInspector'
import { Markdown } from './MarkdownView'
import { Empty, Modal } from './ui'
import './ai-workspace.css'

export interface WorkspaceAIProps {
  account: string; allowed: boolean; options: Options; onOpenSource: (source: Ref) => void; onSettings: () => void;
}

export function AIWorkspace({ account, allowed, options, onOpenSource, onSettings, onSave }: WorkspaceAIProps & { onSave: (title: string, markdown: string) => void }) {
  const providers = useProviders(account, allowed)
  const [threads, setThreads] = useState<Conversation[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [selection, setSelection] = useState<Selection>(defaultSelection)
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [running, setRunning] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const [contextID, setContextID] = useState('')
  const [confirm, setConfirm] = useState(false)
  const active = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  const threadBottom = useRef<HTMLDivElement>(null)
  const intendedScroll = useRef(true)
  const path = '/ai/conversations'

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    void api<Conversation[]>(path, { account, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setThreads(result); setHasMore(result.length === 30) }
    }).catch(issue => { if (!controller.signal.aborted) setError(errorText(issue)) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { mounted.current = false; controller.abort(); active.current?.abort() }
  }, [account])

  useEffect(() => {
    if (intendedScroll.current) threadBottom.current?.scrollIntoView({ block: 'nearest' })
  }, [detail?.messages])

  const load = (id: string) => api<Detail>(path + '/' + id, { account })
  async function updateThreads(after = '') {
    const next = await api<Conversation[]>(path + (after ? '?after=' + after : ''), { account })
    if (mounted.current) {
      setHasMore(next.length === 30)
      setThreads(current => after ? [...current, ...next.filter(item => !current.some(thread => thread.id === item.id))] : next)
    }
  }
  async function action(work: () => Promise<void>) {
    setBusy(true); setError('')
    try { await work() } catch (issue) { if (mounted.current) setError(errorText(issue)) }
    finally { if (mounted.current) setBusy(false) }
  }
  function openConversation(id: string) {
    void action(async () => {
      const next = await load(id)
      if (!mounted.current) return
      intendedScroll.current = true
      setDetail(next); setSelection(next.selection); setContextID(''); setHistoryOpen(false); setQuestion('')
    })
  }
  function newConversation() {
    setDetail(null); setContextID(''); setQuestion(''); setError(''); setHistoryOpen(false)
  }
  function deleteConversation() {
    if (!detail) return
    const id = detail.id
    setConfirm(false)
    void action(async () => {
      await api(path + '/' + id, { method: 'DELETE', account })
      if (mounted.current) { newConversation(); setThreads(current => current.filter(thread => thread.id !== id)) }
    })
  }
  function updateAnswer(id: string, update: (message: Message) => Message) {
    setDetail(previous => previous && ({ ...previous, messages: previous.messages.map(item => item.id === id ? update(item) : item) }))
  }
  async function generate(text: string, retry?: string) {
    if (active.current || !selection.providerId || !selection.model || !allowed) return
    const controller = new AbortController()
    const requestId = crypto.randomUUID()
    active.current = controller
    setRunning(true); setError(''); setContextID(requestId)
    intendedScroll.current = true
    let thread = detail
    let started = false
    try {
      if (!thread) {
        const saved = await api<Conversation>(path, { method: 'POST', account, signal: controller.signal })
        thread = { ...saved, messages: [] }
        if (mounted.current) { setDetail(thread); setThreads(current => [saved, ...current]) }
      }
      const id = thread.id
      await streamAI(path + '/' + id + '/stream', account, { ...selection, text, requestId, retryMessageId: retry }, controller.signal, (name, data) => {
        if (controller.signal.aborted || !mounted.current) return
        if (name === 'start') {
          started = true
          const value = data as { user?: Message; assistant: Message }
          setDetail(current => current && current.id === id ? { ...current, messages: [...current.messages, ...(value.user ? [value.user] : []), value.assistant] } : current)
        } else if (name === 'delta') {
          updateAnswer(requestId, item => ({ ...item, text: item.text + (data as { text: string }).text }))
        } else if (name === 'context') {
          updateAnswer(requestId, item => ({ ...item, context: data as Context }))
        } else if (name === 'done') {
          const { message } = data as { message: Message }
          updateAnswer(requestId, () => message)
        }
      })
    } catch (issue) {
      if (mounted.current && !controller.signal.aborted) setError(errorText(issue))
      if (mounted.current && !started && !retry) setQuestion(text)
    } finally {
      try {
        if (thread && mounted.current) {
          const id = thread.id
          let next = await load(id)
          for (let attempt = 0; mounted.current && next.messages.at(-1)?.state === 'streaming' && attempt < 8; attempt++) {
            await new Promise(resolve => window.setTimeout(resolve, 250))
            if (mounted.current) next = await load(id)
          }
          if (mounted.current) {
            setDetail(current => current?.id === id ? next : current)
            const { messages: _messages, ...updated } = next
            setThreads(current => [updated, ...current.filter(entry => entry.id !== updated.id)])
          }
        }
      } catch (issue) { if (mounted.current) setError(errorText(issue)) }
      if (active.current === controller) active.current = null
      if (mounted.current) setRunning(false)
    }
  }

  const last = detail?.messages.at(-1)
  const selectedContext = detail?.messages.find(item => item.id === contextID) ?? [...(detail?.messages ?? [])].reverse().find(item => item.role === 'assistant')
  const canSend = allowed && !busy && !running && last?.state !== 'streaming' && !!selection.providerId && !!selection.model
  const providerError = providers.error
  const missing = !providers.loading && (!allowed || providers.choices.length === 0)
  function send(event: FormEvent) {
    event.preventDefault()
    if (!canSend || !question.trim()) return
    const text = question.trim()
    setQuestion('')
    void generate(text)
  }

  return <section className={'ai-workspace' + (contextOpen ? ' with-context' : '')} aria-label="Local AI workspace">
    <aside className={'ai-thread-library' + (historyOpen ? ' library-open' : '')} aria-label="Conversation history">
      <header><h2>Conversations</h2><button className="icon-btn" type="button" title="New conversation" aria-label="New conversation" onClick={newConversation} disabled={running || busy}><Plus size={17} /></button></header>
      <div className="ai-thread-list">
        {threads.map(thread => <button type="button" className="ai-thread-row" aria-current={detail?.id === thread.id ? 'true' : undefined} key={thread.id} disabled={running || busy} onClick={() => openConversation(thread.id)}>
          <MessageSquare size={15} /><span><strong>{thread.title}</strong><small>{new Date(thread.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small></span>
        </button>)}
        {!threads.length && <small className="muted">{busy ? 'Loading conversations…' : 'No conversations yet'}</small>}
        {hasMore && <button className="btn subtle small" type="button" disabled={busy || running} onClick={() => void action(() => updateThreads(threads.at(-1)?.id))}>Load older conversations</button>}
      </div>
    </aside>
    <div className="ai-chat">
      <header className="ai-chat-header">
        <button className="icon-btn ai-mobile-history" type="button" aria-label="Conversation history" aria-expanded={historyOpen} onClick={() => setHistoryOpen(value => !value)}><History size={18} /></button>
        <div><strong>{detail ? detail.title : 'Local AI'}</strong><small>{detail ? 'Local AI conversation' : 'Private workspace conversation'}</small></div>
        {detail && <button className="icon-btn" type="button" title="Delete conversation" aria-label="Delete conversation" disabled={running || busy} onClick={() => setConfirm(true)}><Trash2 size={16} /></button>}
        <button type="button" className="icon-btn" title="Context Inspector" aria-label="Context Inspector" aria-expanded={contextOpen} onClick={() => setContextOpen(value => !value)}><PanelRightOpen size={18} /></button>
      </header>
      <div className="ai-chat-scroll" onScroll={event => { const el = event.currentTarget; intendedScroll.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
        <div className="ai-chat-body">
          {detail?.messages.length ? detail.messages.map(message => <ChatMessage key={message.id} message={message} selected={message.id === selectedContext?.id && contextOpen}
            inspect={() => { setContextID(message.id); setContextOpen(true) }} save={() => onSave(detail.title + ' · Response', message.text)}
            retry={message.id === last?.id && canSend ? () => void generate('', message.id) : undefined} />)
            : <Empty icon={CircuitBoard} title="Ask your workspace"><p>Choose a local chat model and select knowledge sources for a new conversation.</p></Empty>}
          <div ref={threadBottom} />
        </div>
      </div>
      <form className="ai-composer" onSubmit={send}>
        {(error || providerError) && <p className="inline-error" role="alert">{error || providerError}{providerError && <button className="btn subtle small" type="button" onClick={providers.reload}>Retry</button>}</p>}
        {missing ? <div className="ai-model-status"><p>{allowed ? 'Add an approved local provider to generate a response.' : 'Local model access is unavailable for this account.'}</p>
          {allowed && <button className="btn subtle small" type="button" onClick={onSettings}>Provider settings</button>}</div> : <>
          <ModelControls account={account} choices={providers.choices} selection={selection} onChange={setSelection} disabled={running || busy} />
          <ScopeControls options={options} selection={selection} onChange={setSelection} disabled={running || busy} />
          <label className="visually-hidden" htmlFor="local-ai-question">Message</label>
          <div className="ai-composer-input"><textarea id="local-ai-question" rows={2} maxLength={8192} placeholder="Ask a question…" value={question} onChange={event => setQuestion(event.target.value)}
            onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
            {running ? <button className="btn subtle small" type="button" title="Stop generation" aria-label="Stop generation" onClick={() => active.current?.abort()}><Square size={15} /></button>
              : <button className="btn primary small" type="submit" disabled={!canSend || !question.trim()} title="Send message" aria-label="Send message"><ArrowUp size={18} /></button>}
          </div>
        </>}
      </form>
    </div>
    {contextOpen && <ContextInspector context={selectedContext?.context} model={selectedContext?.model} inference={selectedContext?.inferenceMs} options={options} onOpen={onOpenSource} onClose={() => setContextOpen(false)} />}
    {confirm && detail && <Modal title="Delete conversation?" close={() => setConfirm(false)}><p>Delete “{detail.title}” and its messages?</p>
      <div className="dialog-actions"><button type="button" className="btn subtle" onClick={() => setConfirm(false)}>Cancel</button><button type="button" className="btn danger" onClick={deleteConversation}>Delete</button></div></Modal>}
  </section>
}

function ChatMessage({ message, selected, inspect, save, retry }: { message: Message; selected: boolean; inspect: () => void; save: () => void; retry?: () => void }) {
  const drawn = useDeferredValue(message.text)
  if (message.role === 'user') return <article className="ai-message ai-message-user" aria-label="Your message"><p>{message.text}</p></article>
  return <article className="ai-message ai-message-assistant" aria-label="Model response">
    <div className="ai-response-head"><span className="soft-icon"><CircuitBoard size={16} /></span><strong>{message.model || 'Local model'}</strong>
      {message.state === 'streaming' ? <small role="status">Generating…</small> : message.state === 'stopped' ? <small>Stopped</small> : message.state === 'failed' ? <small>Incomplete response</small> : null}</div>
    {message.text && <Markdown value={drawn} />}
    {message.error && <p className="inline-error" role="alert">{message.error}</p>}
    <div className="ai-message-actions">
      {!!message.context?.sources.length && <button type="button" className="btn subtle small" aria-pressed={selected} onClick={inspect}><BookOpen size={15} /> {message.context.sources.length} {message.context.sources.length === 1 ? 'source' : 'sources'}</button>}
      {message.state !== 'streaming' && message.text && <button type="button" className="btn subtle small" onClick={save}><FilePlus2 size={15} /> Save as note</button>}
      {retry && <button type="button" className="btn subtle small" onClick={retry}><RotateCcw size={15} /> Regenerate</button>}
    </div>
  </article>
}
