import { useEffect, useId, useMemo, useState } from 'react'
import { BookOpen, ChevronDown, SlidersHorizontal } from 'lucide-react'
import { api } from './api'
import { errorText, type ModelOption, type Options, type ProviderOption, type RetrievalConfig, type Scope, type Selection } from './ai-client'
import { relationshipTypes } from './knowledge'

export function useProviders(account: string, allowed: boolean) {
  const [choices, setChoices] = useState<ProviderOption[]>([])
  const [loading, setLoading] = useState(allowed)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    if (!allowed) { setChoices([]); setLoading(false); return }
    setLoading(true); setError('')
    void api<ProviderOption[]>('/local-ai/providers', { account, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setChoices(result)
    }).catch(issue => { if (!controller.signal.aborted) setError(errorText(issue)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [account, allowed, revision])
  return { choices, loading, error, reload: () => setRevision(value => value + 1) }
}

export function ModelControls({ account, choices, selection, onChange, disabled = false, label = '', allowNone = false }: {
  account: string; choices: ProviderOption[]; selection: Selection; onChange: (selection: Selection) => void;
  disabled?: boolean; label?: string; allowNone?: boolean;
}) {
  const saved = choices.find(provider => provider.id === selection.providerId)
  const [status, setStatus] = useState<{ provider: string; models: ModelOption[]; error?: string }>({ provider: '', models: [] })
  useEffect(() => {
    if (!saved) return
    const controller = new AbortController()
    void api<{ models: ModelOption[] }>('/local-ai/providers/' + saved.id + '/health', { method: 'POST', account, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setStatus({ provider: saved.id, models: result.models }) })
      .catch(() => { if (!controller.signal.aborted) setStatus({ provider: saved.id, models: [], error: 'Model discovery is unavailable.' }) })
    return () => controller.abort()
  }, [account, saved])
  const models = status.provider === saved?.id
    ? status.models.filter(item => item.capability !== 'embedding' && (item.id !== saved.embeddingModel || item.capability === 'both'))
    : []
  const known = [...new Set([saved?.chatModel, selection.model, ...models.map(item => item.id)].filter((item): item is string => !!item))]
  return <div className="ai-model-controls">
    <label>{label}Provider<select value={selection.providerId ?? ''} disabled={disabled} onChange={event => {
      const provider = choices.find(item => item.id === event.target.value)
      onChange({ ...selection, providerId: provider?.id, model: provider?.chatModel || undefined })
    }}>
      <option value="">{allowNone ? 'No model' : 'Choose a provider'}</option>
      {selection.providerId && !saved && <option value={selection.providerId} disabled>Unavailable provider</option>}
      {choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <label>{label}Chat model<select value={selection.model || saved?.chatModel || ''} disabled={disabled || !saved}
      onChange={event => onChange({ ...selection, model: event.target.value || undefined })}>
      <option value="">{saved && status.provider !== saved.id ? 'Discovering models…' : 'Choose a model'}</option>
      {known.map(model => <option key={model} value={model}>{model}</option>)}
    </select></label>
    {!disabled && saved && status.provider === saved.id && status.error && <small className="muted">{status.error}</small>}
  </div>
}

function folderChoices(folders: Options['folders']) {
  const children = new Map<string, Options['folders']>()
  for (const folder of folders) {
    const key = folder.data.parentId
    const list = children.get(key) ?? []
    list.push(folder)
    children.set(key, list)
  }
  const result: { id: string; text: string; depth: number }[] = []
  function walk(parent: string, depth: number) {
    if (depth > 24) return
    for (const item of children.get(parent) ?? []) {
      result.push({ id: item.id, text: item.data.name, depth })
      walk(item.id, depth + 1)
    }
  }
  walk('', 0)
  return result
}

export function ScopeControls({ options, selection, onChange, disabled, grants = false }: {
  options: Options; selection: Selection; onChange: (selection: Selection) => void; disabled?: boolean; grants?: boolean;
}) {
  const [term, setTerm] = useState('')
  const filterId = useId()
  const settings = selection.scope
  const count = (settings.graphIds?.length ?? 0) + (settings.folderIds?.length ?? 0) + (settings.noteIds?.length ?? 0)
  const notes = useMemo(() => options.notes.filter(item => item.data.state === 'active' &&
    (selection.scope.noteIds?.includes(item.id) || item.data.title.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())))
    .sort((a, b) => Number(!!selection.scope.noteIds?.includes(b.id)) - Number(!!selection.scope.noteIds?.includes(a.id))).slice(0, 80),
  [options.notes, selection.scope.noteIds, term])
  function choices(key: 'graphIds' | 'folderIds' | 'noteIds', list: { id: string; text: string; depth?: number }[], max: number) {
    const chosen = settings[key] ?? []
    return <div className="ai-scope-list">{list.map(({ id, text, depth }) => <label key={id} style={{ paddingInlineStart: depth ? Math.min(depth, 5) * 11 : undefined }}>
      <input type="checkbox" checked={chosen.includes(id)} disabled={disabled || !selection.useKnowledge || chosen.length >= max && !chosen.includes(id)}
        onChange={() => change(key, chosen.includes(id) ? chosen.filter(item => item !== id) : [...chosen, id])} /> <span>{text}</span>
    </label>)}{!list.length && <small className="muted">No matching items</small>}</div>
  }
  function change<K extends keyof Scope>(key: K, value: Scope[K]) { onChange({ ...selection, scope: { ...settings, [key]: value } }) }
  return <details className="ai-details ai-scope" open={grants ? true : undefined}><summary><BookOpen size={16} /><span>{grants ? 'Authorized sources' : 'Knowledge sources'}</span><small>{count ? `${count} selected` : grants ? 'None' : selection.useKnowledge ? 'Workspace' : 'Off'}</small><ChevronDown size={15} /></summary>
    <div className="ai-scope-body">
      {!grants && <label className="ai-checkbox"><input type="checkbox" checked={selection.useKnowledge} disabled={disabled} onChange={event => onChange({ ...selection, useKnowledge: event.target.checked })} /> Use workspace knowledge</label>}
      {selection.useKnowledge && <>
        {options.graphs.length > 0 && <fieldset><legend>Knowledge graphs</legend>{choices('graphIds', options.graphs.map(item => ({ id: item.id, text: item.data.title })), 8)}</fieldset>}
        {options.folders.length > 0 && <fieldset><legend>Notebooks and subfolders</legend>{choices('folderIds', folderChoices(options.folders), 16)}</fieldset>}
        <fieldset><legend>Notes</legend><label className="visually-hidden" htmlFor={filterId}>Filter notes for context</label><input id={filterId} type="search" value={term} placeholder="Filter notes" onChange={event => setTerm(event.target.value)} />
          {choices('noteIds', notes.map(item => ({ id: item.id, text: item.data.title })), 64)}</fieldset>
        {!grants && options.tags.length > 0 && <label>Filter by tag<select value={settings.tagId ?? ''} onChange={event => change('tagId', event.target.value || undefined)} disabled={disabled}><option value="">Any tag</option>{options.tags.map(item => <option key={item.id} value={item.id}>{item.data.name}</option>)}</select></label>}
        {count > 0 && <button className="btn subtle small" type="button" disabled={disabled} onClick={() => onChange({ ...selection, scope: {} })}>Clear selection</button>}
      </>}
    </div>
  </details>
}

type NumericConfig = Exclude<keyof RetrievalConfig, 'mode' | 'relationshipTypes'>
const numbers: [NumericConfig, string, number, number, number, number?][] = [
  ['topK', 'Results', 8, 1, 24], ['contextTokens', 'Estimated context budget', 2400, 64, 8192],
  ['maxLexical', 'Lexical candidates', 32, 1, 96], ['maxSemantic', 'Semantic candidates', 48, 1, 96],
  ['lexicalWeight', 'Lexical weight', 1, .05, 4, .05], ['semanticWeight', 'Semantic weight', 1, .05, 4, .05],
  ['graphDepth', 'Traversal depth', 2, 0, 4], ['maxVisitedNodes', 'Visited-node limit', 48, 1, 180],
  ['maxTraversedEdges', 'Scanned-edge limit', 200, 1, 1200], ['minSimilarity', 'Minimum similarity', .2, -1, 1, .01],
  ['minScore', 'Minimum fused score', 0, 0, 1, .01],
]

export function RetrievalControls({ config, onChange }: { config: RetrievalConfig; onChange: (config: RetrievalConfig) => void }) {
  return <details className="ai-details"><summary><SlidersHorizontal size={16} /><span>Retrieval settings</span><ChevronDown size={15} /></summary>
    <div className="ai-scope-body">
      <label>Ranking<select value={config.mode ?? 'hybrid'} onChange={event => onChange({ ...config, mode: event.target.value as RetrievalConfig['mode'] })}>
        <option value="hybrid">Hybrid</option><option value="lexical">Lexical only</option><option value="semantic">Semantic only</option></select></label>
      <div className="ai-number-fields">{numbers.map(([key, title, initial, min, max, step]) => <label key={key}>{title}
        <input type="number" min={min} max={max} step={step ?? 1} value={config[key] ?? initial}
          onChange={event => onChange({ ...config, [key]: event.target.value !== '' ? event.target.valueAsNumber : undefined })} /></label>)}</div>
      <fieldset><legend>Relationship types</legend><div className="ai-relationship-fields">{Object.entries(relationshipTypes).map(([id, title]) => {
        const chosen = config.relationshipTypes ?? []
        return <label className="ai-checkbox" key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={() =>
          onChange({ ...config, relationshipTypes: chosen.includes(id) ? chosen.filter(item => item !== id) : [...chosen, id] })} />{title}</label>
      })}</div><small className="muted">All types are included when none are selected.</small></fieldset>
      <button className="btn subtle small" type="button" onClick={() => onChange({})}>Reset retrieval settings</button>
    </div>
  </details>
}
