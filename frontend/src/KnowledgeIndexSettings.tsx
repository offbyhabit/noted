import { useEffect, useState, type FormEvent } from 'react'
import { CirclePause, Database, RotateCcw } from 'lucide-react'
import { api } from './api'
import { formatBytes } from './model'

type IndexSettings = { providerId: string; chunkBytes: number; overlapBytes: number }
type Progress = {
  profile: (IndexSettings & { model: string; active: boolean; dimensions: number }) | null
  jobs: Record<'queued' | 'running' | 'done' | 'failed' | 'cancelled', number>
  vectors: number
  memoryBytes: number
  memoryLimitBytes: number
  indexStatus: 'unconfigured' | 'paused' | 'building' | 'ready' | 'limited' | 'error'
  lastFailure?: string
}

const status = { unconfigured: 'Unconfigured', paused: 'Paused', building: 'Indexing', ready: 'Ready', limited: 'Memory limit reached', error: 'Index unavailable' }
const failures: Record<string, string> = {
  incompatible_dimensions: 'The provider returned a different vector size. Check the model and rebuild the index.',
  chunk_budget: 'A source exceeded the chunk or memory budget.',
  model_configuration: 'Check the selected embedding model and its input size.',
  provider_configuration: 'Check the provider destination and credential.',
  provider_response: 'The provider returned an invalid embedding response.',
  provider_unavailable: 'The provider could not respond to an indexing request.',
  timeout: 'An indexing job timed out.',
  lease_expired: 'The job exhausted its crash recovery attempts.',
  processing_failed: 'An indexing job could not be completed.',
}

export function KnowledgeIndexSettings({ account, providers }: { account: string; providers: { id: string; name: string; embeddingModel: string }[] }) {
  const compatible = providers.filter(provider => provider.embeddingModel)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [draft, setDraft] = useState<IndexSettings | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const input = draft ?? {
    providerId: progress?.profile?.providerId ?? compatible[0]?.id ?? '',
    chunkBytes: progress?.profile?.chunkBytes ?? 2048,
    overlapBytes: progress?.profile?.overlapBytes ?? 256,
  }

  useEffect(() => {
    const controller = new AbortController()
    async function poll() {
      try {
        const value = await api<Progress>('/local-ai/index', { account, signal: controller.signal })
        if (!controller.signal.aborted) setProgress(value)
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load indexing progress.')
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 3000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [account])

  async function action(kind: 'configure' | 'rebuild' | 'cancel') {
    setBusy(kind); setError('')
    try {
      if (kind === 'configure') {
        await api('/local-ai/index', { method: 'PUT', account, body: input })
        setDraft(null)
      } else {
        await api('/local-ai/index/' + kind, { method: 'POST', account })
      }
      setProgress(await api<Progress>('/local-ai/index', { account }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update indexing.')
    } finally { setBusy('') }
  }

  return <section className="knowledge-index-settings" aria-labelledby="knowledge-index-heading">
    <header><Database size={19} /><div><h2 id="knowledge-index-heading">Knowledge indexing</h2>
      <p className="muted">Build a semantic index of your notes and graph nodes using a local embedding model.</p></div></header>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {progress && <div className="index-progress" aria-live="polite">
      <p><strong>{status[progress.indexStatus]}</strong>{progress.profile?.model ? ' · ' + progress.profile.model : ''}</p>
      <dl>
        <div><dt>Queued</dt><dd>{progress.jobs.queued}</dd></div>
        <div><dt>Running</dt><dd>{progress.jobs.running}</dd></div>
        <div><dt>Indexed sources</dt><dd>{progress.jobs.done}</dd></div>
        <div><dt>Failed</dt><dd>{progress.jobs.failed}</dd></div>
        <div><dt>Vectors in memory</dt><dd>{progress.vectors}</dd></div>
        <div><dt>Index memory</dt><dd>{formatBytes(progress.memoryBytes)} of {formatBytes(progress.memoryLimitBytes)}</dd></div>
      </dl>
      {progress.lastFailure && <p className="inline-error">{failures[progress.lastFailure] ?? failures.processing_failed}</p>}
    </div>}
    {compatible.length ? <form className="provider-form" aria-label="Knowledge indexing settings" onSubmit={(event: FormEvent) => { event.preventDefault(); void action('configure') }}>
      <div className="provider-fields">
        <label className="provider-wide">Embedding provider<select value={input.providerId} required onChange={event => setDraft({ ...input, providerId: event.target.value })}>
          <option value="" disabled>Choose a provider</option>
          {compatible.map(provider => <option value={provider.id} key={provider.id}>{provider.name} · {provider.embeddingModel}</option>)}
        </select></label>
        <label>Chunk bytes<input type="number" min={256} max={32768} step={1} required value={input.chunkBytes} onChange={event => setDraft({ ...input, chunkBytes: event.target.valueAsNumber })} /></label>
        <label>Chunk overlap bytes<input type="number" min={0} max={Math.floor(input.chunkBytes / 3)} step={1} required value={input.overlapBytes} onChange={event => setDraft({ ...input, overlapBytes: event.target.valueAsNumber })} /></label>
      </div>
      <footer>
        <button className="btn primary small" disabled={!!busy || !input.providerId}>{busy === 'configure' ? 'Saving…' : progress?.profile ? 'Save and reindex' : 'Start indexing'}</button>
        {progress?.profile && <button type="button" className="btn subtle small" disabled={!!busy} onClick={() => void action('rebuild')}><RotateCcw size={15} /> Rebuild index</button>}
        {progress?.profile?.active && <button type="button" className="btn subtle small" disabled={!!busy} onClick={() => void action('cancel')}><CirclePause size={15} /> Pause indexing</button>}
      </footer>
    </form> : <p className="muted">Configure an embedding model on a local provider to start indexing.</p>}
  </section>
}
