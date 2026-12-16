import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CodeXml, Download, FlaskConical, Play, Square } from 'lucide-react'
import { api } from './api'
import { defaultSelection, errorText, formatTime, streamAI, type Preview, type Report, type Selection } from './ai-client'
import { ModelControls, RetrievalControls, ScopeControls, useProviders } from './AIControls'
import type { WorkspaceAIProps } from './AIWorkspace'
import { ContextInspector } from './ContextInspector'
import { download } from './model'
import { Markdown } from './MarkdownView'
import { Empty } from './ui'
import './ai-workspace.css'

type ModelResult = { text: string; preview?: Preview; report?: Report; error?: string }
const blank: ModelResult = { text: '' }
const promptText = (preview: Preview) => preview.prompt.map(message => `[${message.role.toUpperCase()}]\n${message.content}`).join('\n\n')

export function ContextPlayground({ account, allowed, options, onOpenSource }: WorkspaceAIProps) {
  const providers = useProviders(account, allowed)
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<Selection>(defaultSelection)
  const [comparison, setComparison] = useState<Selection>(defaultSelection)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [tab, setTab] = useState<'sources' | 'prompt' | 'json'>('sources')
  const [modelResults, setModelResults] = useState<[ModelResult, ModelResult]>([blank, blank])
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function task(kind: string, run: (controller: AbortController) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setPending(kind); setError('')
    try { await run(controller) } catch (issue) { if (!controller.signal.aborted) setError(errorText(issue)) }
    finally { if (active.current === controller) { active.current = null; setPending('') } }
  }
  function runPreview(event: FormEvent) {
    event.preventDefault()
    if (!query.trim()) return
    void task('preview', async ({ signal }) => {
      const content = await api<Preview>('/ai/context', { method: 'POST', account, signal, body: { ...selection, text: query.trim() } })
      if (!signal.aborted) { setPreview(content); setTab('sources') }
    })
  }
  function runComparison() {
    if (!query.trim() || !selection.providerId || !selection.model || !comparison.providerId || !comparison.model) return
    setModelResults([blank, blank])
    void task('compare', async ({ signal }) => {
      const models = [selection, { ...selection, model: comparison.model, providerId: comparison.providerId }]
      for (const [index, model] of models.entries()) {
        if (signal.aborted) break
        const patch = (update: (old: ModelResult) => ModelResult) => setModelResults(current => index === 0 ? [update(current[0]), current[1]] : [current[0], update(current[1])])
        try {
          await streamAI('/ai/compare', account, { ...model, text: query.trim() }, signal, (event, payload) => {
            if (event === 'preview') patch(old => ({ ...old, preview: payload as Preview }))
            if (event === 'delta') patch(old => ({ ...old, text: old.text + (payload as { text: string }).text }))
            if (event === 'done') patch(old => ({ ...old, report: payload as Report }))
          })
        } catch (issue) {
          if (!signal.aborted) patch(old => ({ ...old, error: errorText(issue) }))
        }
      }
    })
  }
  function exportPreview(format: 'json' | 'md') {
    if (!preview) return
    if (format === 'json') {
      download('noted-context.json', JSON.stringify(preview, null, 2), 'application/json')
      return
    }
    const sources = preview.context.sources.map(source => `### ${source.title}\n\n${source.kind} ${source.id} · Revision ${source.revision}\n\n${source.markdown}`).join('\n\n')
    const { diagnostics } = preview.context
    download('noted-context.md', `# Context Playground\n\n${preview.query || query}\n\nRetrieval ${diagnostics.mode} · ${formatTime(diagnostics.durationMs)}\n\n## Sources\n\n${sources}\n\n## Prompt\n\n${promptText(preview)}\n`, 'text/markdown')
  }

  return <section className="ai-playground" aria-label="Context Playground">
    <header className="ai-playground-header"><div><h1>Context Playground</h1><p>Inspect how noted. ranks sources and builds a prompt from your workspace.</p></div></header>
    <div className="ai-playground-grid">
      <form className="ai-playground-controls" onSubmit={runPreview}>
        <label>Test query<textarea rows={4} maxLength={400} value={query} placeholder="How do I verify a PostgreSQL restore?" onChange={event => setQuery(event.target.value)} /></label>
        <ScopeControls options={options} selection={selection} onChange={setSelection} />
        <RetrievalControls config={selection.config} onChange={config => setSelection({ ...selection, config })} />
        {!!providers.choices.length && <ModelControls key="first-model" account={account} choices={providers.choices} selection={selection} onChange={setSelection} allowNone />}
        {error && <p className="inline-error" role="alert">{error}</p>}
        <div className="ai-playground-buttons"><button type="submit" className="btn primary small" disabled={!!pending || !query.trim()}><Play size={15} /> {pending === 'preview' ? 'Retrieving…' : 'Run retrieval'}</button>
          {pending && <button type="button" className="btn subtle small" onClick={() => active.current?.abort()}><Square size={14} /> Stop</button>}</div>
        {!!providers.choices.length && <details className="ai-details ai-compare-controls"><summary><FlaskConical size={16} /><span>Compare models</span></summary>
          <div className="ai-scope-body"><p className="muted">Select the first model above and a comparison model here.</p>
            <ModelControls key="second-model" account={account} choices={providers.choices} selection={comparison} onChange={setComparison} label="Comparison " />
            <button className="btn subtle small" type="button" disabled={!!pending || !query.trim() || !selection.model || !comparison.model} onClick={runComparison}>Compare responses</button>
          </div></details>}
        {providers.error && <p className="muted">{providers.error} <button type="button" className="btn subtle small" onClick={providers.reload}>Retry model list</button></p>}
      </form>
      <div className="ai-playground-results">
        {!preview && <Empty icon={CodeXml} title={pending === 'preview' ? 'Retrieving context…' : 'Run a retrieval query'}><p>Review ranked sources, graph paths, and the exact prompt structure.</p></Empty>}
        {preview && <>
          <div className="ai-playground-toolbar"><div className="segmented" role="group" aria-label="Context preview">
            {([['sources', 'Sources'], ['prompt', 'Prompt'], ['json', 'JSON']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}
          </div><div><button className="btn subtle small" type="button" onClick={() => exportPreview('json')}><Download size={15} /> JSON</button><button className="btn subtle small" type="button" onClick={() => exportPreview('md')}><Download size={15} /> Markdown</button></div></div>
          {tab === 'sources' ? <ContextInspector context={preview.context} options={options} model={preview.model} onOpen={onOpenSource} preview />
            : <pre className="ai-prompt" aria-label={tab === 'prompt' ? 'Plain-text prompt' : 'Structured JSON context'}>{tab === 'prompt' ? promptText(preview) : JSON.stringify({ untrustedSources: preview.context.sources, diagnostics: preview.context.diagnostics }, null, 2)}</pre>}
        </>}
      </div>
    </div>
    {(pending === 'compare' || modelResults.some(result => result.preview || result.error)) && <section className="ai-comparison" aria-label="Model response comparison"><h2>Model responses</h2>
      <div>{modelResults.map((result, index) => <article key={index} className="ai-model-result"><header><strong>{result.preview?.model || (index ? comparison.model : selection.model)}</strong>{result.report && <small>{formatTime(result.report.inferenceMs)}</small>}</header>
        {result.preview && <button type="button" className="btn subtle small" onClick={() => { setPreview(result.preview!); setTab('prompt') }}>Inspect this prompt</button>}
        {result.error ? <p className="inline-error" role="alert">{result.error}</p> : result.text ? <Markdown value={result.text} /> : <p className="muted">{pending ? 'Waiting for the model…' : 'No response'}</p>}
      </article>)}</div></section>}
  </section>
}
