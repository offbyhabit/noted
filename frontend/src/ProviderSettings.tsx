import { useEffect, useId, useState, type FormEvent } from 'react'
import { CircuitBoard, FlaskConical, Plus, Trash2 } from 'lucide-react'
import { api } from './api'
import { KnowledgeIndexSettings } from './KnowledgeIndexSettings'
import { Empty, Modal } from './ui'

export type LocalAIConfig = { manage: boolean; endpoints: string[] }
type ProviderKind = 'ollama' | 'lm-studio' | 'openai-compatible'
type ProviderFields = {
  name: string; kind: ProviderKind; endpoint: string; chatModel: string; embeddingModel: string
  contextWindow: number; maxOutput: number; temperature: number; timeoutSeconds: number; concurrency: number
}
type Provider = ProviderFields & { id: string; credentialConfigured: boolean; updatedAt: number }
type Probe = {
  models: { id: string; name: string; capability: string; contextWindow?: number }[]
  latencyMs: number; chatModelAvailable: boolean; embeddingModelAvailable: boolean
}
const kinds: Record<ProviderKind, string> = { ollama: 'Ollama', 'lm-studio': 'LM Studio', 'openai-compatible': 'OpenAI-compatible' }
const defaults = (endpoint: string): ProviderFields => ({
  name: '', kind: 'ollama', endpoint, chatModel: '', embeddingModel: '', contextWindow: 8192, maxOutput: 1024, temperature: .25,
  timeoutSeconds: 60, concurrency: 2,
})
const numbers: { key: keyof Pick<ProviderFields, 'contextWindow' | 'maxOutput' | 'temperature' | 'timeoutSeconds' | 'concurrency'>; label: string; min: number; max: number; step: number }[] = [
  { key: 'contextWindow', label: 'Context window', min: 256, max: 262144, step: 1 },
  { key: 'maxOutput', label: 'Maximum output tokens', min: 1, max: 16384, step: 1 },
  { key: 'temperature', label: 'Temperature', min: 0, max: 2, step: .01 },
  { key: 'timeoutSeconds', label: 'Timeout in seconds', min: 3, max: 180, step: 1 },
  { key: 'concurrency', label: 'Concurrent requests', min: 1, max: 8, step: 1 },
]

export function ProviderSettings({ account, config }: { account: string; config: LocalAIConfig }) {
  const [providers, setProviders] = useState<Provider[]>([])
  const [selected, setSelected] = useState<Provider | 'new' | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    void api<Provider[]>('/local-ai/providers', { account, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setProviders(result) })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load providers.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [account])

  return <section className="provider-settings" aria-labelledby="provider-settings-title">
    <header><div><h2 id="provider-settings-title">Local inference providers</h2>
      <p className="muted">Connect an approved inference server to this account.</p></div>
      <button type="button" className="btn subtle small" onClick={() => setSelected('new')}><Plus size={16} /> Add provider</button>
    </header>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {loading ? <p className="muted" role="status">Loading providers…</p>
      : providers.length === 0 && !selected ? <Empty icon={CircuitBoard} title="No inference providers configured"><p>Choose one of the destinations approved on your server.</p></Empty>
      : <ul className="provider-list">{providers.map(provider => <li key={provider.id}>
        <button type="button" aria-pressed={selected !== 'new' && selected?.id === provider.id} onClick={() => setSelected(provider)}>
          <CircuitBoard size={17} /><span><strong>{provider.name}</strong><small>{kinds[provider.kind]} · {provider.endpoint}</small></span>
        </button>
      </li>)}</ul>}
    {selected && <ProviderForm key={selected === 'new' ? 'new' : selected.id} account={account} endpoints={config.endpoints}
      original={selected === 'new' ? undefined : selected} close={() => setSelected(null)}
      saved={saved => {
        setProviders(current => [...current.filter(item => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)))
        setSelected(saved)
      }}
      removed={id => { setProviders(current => current.filter(item => item.id !== id)); setSelected(null) }} />}
    {!loading && <KnowledgeIndexSettings account={account} providers={providers} />}
  </section>
}

function ProviderForm({ account, endpoints, original, close, saved, removed }: {
  account: string; endpoints: string[]; original?: Provider; close: () => void; saved: (provider: Provider) => void; removed: (id: string) => void
}) {
  const [draft, setDraft] = useState<ProviderFields>(() => {
    if (!original) return defaults(endpoints[0] ?? '')
    const { id: _id, credentialConfigured: _credential, updatedAt: _updated, ...fields } = original
    return fields
  })
  const [credential, setCredential] = useState('')
  const [clear, setClear] = useState(false)
  const [probe, setProbe] = useState<Probe | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const modelList = useId()
  const path = '/local-ai/providers' + (original ? '/' + original.id : '')
  const options = endpoints.includes(draft.endpoint) || !draft.endpoint ? endpoints : [draft.endpoint, ...endpoints]
  const update = <K extends keyof ProviderFields>(key: K, value: ProviderFields[K]) => setDraft(current => ({ ...current, [key]: value }))

  async function task(label: string, work: () => Promise<void>) {
    setBusy(label); setError(''); setMessage('')
    try { await work() } catch (err) { setError(err instanceof Error ? err.message : 'The provider request failed.') }
    finally { setBusy('') }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    void task('save', async () => {
      const result = await api<Provider>(path, { method: original ? 'PUT' : 'POST', account,
        body: { ...draft, ...(clear || credential ? { apiKey: clear ? '' : credential } : {}) } })
      setCredential(''); setClear(false); setProbe(null)
      saved(result)
      setMessage('Provider saved.')
    })
  }
  function testConnection() {
    void task('test', async () => {
      setProbe(null)
      setProbe(await api<Probe>(path + '/health', { method: 'POST', account }))
    })
  }
  return <form className="provider-form" onSubmit={submit} aria-label={original ? 'Edit provider' : 'New provider'}>
    <h3>{original ? original.name : 'New provider'}</h3>
    <div className="provider-fields">
      <label>Provider name<input value={draft.name} required maxLength={120} onChange={event => update('name', event.target.value)} /></label>
      <label>Provider protocol<select value={draft.kind} onChange={event => update('kind', event.target.value as ProviderKind)}>
        {Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
      <label className="provider-wide">Server endpoint<select value={draft.endpoint} required onChange={event => update('endpoint', event.target.value)}>
        <option value="" disabled>Choose an approved endpoint</option>
        {options.map(endpoint => <option key={endpoint} value={endpoint} disabled={!endpoints.includes(endpoint)}>{endpoint}</option>)}</select></label>
      <label>Chat model<input value={draft.chatModel} maxLength={200} list={modelList} onChange={event => update('chatModel', event.target.value)} /></label>
      <label>Embedding model<input value={draft.embeddingModel} maxLength={200} list={modelList} onChange={event => update('embeddingModel', event.target.value)} /></label>
      <datalist id={modelList}>{probe?.models.map(model => <option key={model.id} value={model.id}>{model.name} · {model.capability}</option>)}</datalist>
      <label className="provider-wide">API credential<input type="password" autoComplete="new-password" value={credential} maxLength={2048} disabled={clear}
        placeholder={original?.credentialConfigured ? 'Credential stored' : 'Optional'} onChange={event => setCredential(event.target.value)} /></label>
      {original?.credentialConfigured && <label className="provider-checkbox provider-wide"><input type="checkbox" checked={clear} onChange={event => setClear(event.target.checked)} /> Remove stored credential</label>}
    </div>
    <details className="provider-limits">
      <summary>Generation limits</summary>
      {original && <label>Provider ID<input type="text" readOnly value={original.id} onFocus={event => event.currentTarget.select()} /></label>}
      <div className="provider-fields">{numbers.map(field => <label key={field.key}>{field.label}<input type="number" required min={field.min} max={field.max} step={field.step}
        value={draft[field.key]} onChange={event => update(field.key, event.target.valueAsNumber)} /></label>)}</div>
    </details>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {probe && <section className="provider-probe" aria-label="Connection results" aria-live="polite">
      <p>Connected · {Math.round(probe.latencyMs)} ms · {probe.models.length} models</p>
      {original?.chatModel && <p>Chat model {probe.chatModelAvailable ? 'listed' : 'unavailable'}</p>}
      {original?.embeddingModel && <p>Embedding model {probe.embeddingModelAvailable ? 'listed' : 'unavailable'}</p>}
      <ul>{probe.models.slice(0, 20).map(model => <li key={model.id}><span>{model.name || model.id}</span>
        <small>{model.capability}{model.contextWindow ? ' · ' + model.contextWindow.toLocaleString() + ' tokens' : ''}</small></li>)}</ul>
    </section>}
    <footer>
      {original && <button className="btn subtle small" type="button" disabled={!!busy} onClick={testConnection}><FlaskConical size={15} />{busy === 'test' ? 'Testing…' : 'Test saved connection'}</button>}
      <button className="btn primary small" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save provider'}</button>
      <button className="btn subtle small" type="button" disabled={!!busy} onClick={close}>Close</button>
      {original && <button className="icon-btn danger-text" aria-label="Remove provider" title="Remove provider" type="button" disabled={!!busy} onClick={() => setConfirm(true)}><Trash2 size={16} /></button>}
    </footer>
    {original && confirm && <Modal title="Remove local provider?" close={() => setConfirm(false)}><p>Remove {original.name} and its stored credential from this account?</p>
      <div className="dialog-actions"><button type="button" className="btn subtle" onClick={() => setConfirm(false)}>Cancel</button>
        <button type="button" className="btn danger" disabled={!!busy} onClick={() => void task('delete', async () => {
          await api(path, { method: 'DELETE', account }); removed(original.id)
        })}>Remove provider</button></div>
    </Modal>}
  </form>
}
