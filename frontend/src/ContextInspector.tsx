import { ArrowRight, Database, ExternalLink, FileText, GitBranch, Network, PanelRightClose, Route } from 'lucide-react'
import { formatTime, sourceKey, type Context, type Options, type Ref, type Source } from './ai-client'
import { relationshipTypes } from './knowledge'
import { Markdown } from './MarkdownView'

const semanticLabels: Record<string, string> = {
  ready: 'Semantic index ready', disabled: 'Lexical mode', unconfigured: 'No active embedding index', refreshing: 'Semantic index refreshing',
  unavailable: 'Embedding provider unavailable', memory_limit: 'Semantic index at its memory limit', busy: 'Embedding provider busy',
}

export function ContextInspector({ context, options, model, inference, onOpen, onClose, preview = false }: {
  context?: Context; options: Options; model?: string; inference?: number; onOpen: (source: Ref) => void; onClose?: () => void; preview?: boolean;
}) {
  const d = context?.diagnostics
  const graphTitle = (id: string) => options.graphs.find(item => item.id === id)?.data.title ?? 'Unavailable graph'
  const kind = (source: Source) => source.kind === 'note' ? 'Note' : source.kind === 'graph' ? 'Knowledge graph' : 'Graph node'
  const available = (source: Source) => source.kind === 'note' ? options.notes.some(item => item.id === source.id && item.data.state === 'active')
    : source.kind === 'graph' ? options.graphs.some(item => item.id === source.id)
      : options.graphs.some(item => item.id === source.graphId && item.data.nodes.some(node => node.id === source.id))
  return <section className={'ai-context-inspector' + (preview ? ' is-preview' : '')} aria-label="Context Inspector">
    {onClose && <header><span><Database size={17} /> Context Inspector</span><button className="icon-btn" type="button" title="Close context inspector" aria-label="Close context inspector" onClick={onClose}><PanelRightClose size={17} /></button></header>}
    {model && <p className="ai-context-model"><strong>{model}</strong>{inference !== undefined && inference > 0 && <span>{formatTime(inference)} inference</span>}</p>}
    {d ? <>
      {d.contextTokenBudget > 0 && <>
        <dl className="ai-context-metrics">
          <div><dt>Retrieval</dt><dd>{formatTime(d.durationMs)}</dd></div>
          <div><dt>Context estimate</dt><dd>{d.estimatedContextTokens.toLocaleString()} / {d.contextTokenBudget.toLocaleString()}</dd></div>
          <div><dt>Lexical candidates</dt><dd>{d.lexicalCandidates}</dd></div>
          <div><dt>Semantic chunks</dt><dd>{d.semanticChunks}</dd></div>
        </dl>
        <p className="ai-context-status"><span>{d.mode === 'hybrid' ? 'Hybrid retrieval' : d.mode === 'lexical' ? 'Lexical retrieval' : 'Semantic retrieval'}</span><small>{semanticLabels[d.semanticStatus] ?? d.semanticStatus}</small></p>
        {!!d.graphIds?.length && <div className="ai-context-graphs"><GitBranch size={15} /><span>{d.graphIds.map(graphTitle).join(' · ')}</span></div>}
        {d.graphScopeLimited && <p className="muted ai-context-info">Only the eight most recent graphs were considered.</p>}
        {d.contextLimited && <p className="muted ai-context-info">The selected budget shortened or excluded some excerpts.</p>}
        {d.visitedNodes > 0 && <p className="muted ai-context-info">{d.visitedNodes} nodes visited · {d.scannedEdges} edges scanned{d.cycle ? ' · cycle detected' : ''}{d.traversalLimited ? ' · traversal limited' : ''}</p>}
      </>}
      {context.sources.length ? <ol className="ai-context-sources">{context.sources.map((source, index) => <li key={sourceKey(source)}>
        <div className="ai-context-source-title">{source.kind === 'note' ? <FileText size={16} /> : <Network size={16} />}
          <div><strong>{source.title}</strong><small>{kind(source)} · Revision {source.revision}{source.exact ? ' · Exact match' : ''}</small></div>
          {available(source) && <button type="button" className="icon-btn" title={'Open ' + source.title} aria-label={'Open ' + source.title} onClick={() => onOpen(source)}><ExternalLink size={14} /></button>}
        </div>
        <p className="ai-rank">#{index + 1} · Score {source.score.toFixed(3)}{source.lexicalRank ? ` · Lexical ${source.lexicalRank}` : ''}{source.semanticRank ? ` · Semantic ${source.semanticRank}` : ''}{source.similarity !== undefined ? ` · Cosine ${source.similarity.toFixed(3)}` : ''}</p>
        {source.chunkId && <details className="ai-chunk"><summary>Chunk details</summary><code>{source.chunkId}</code><small>Bytes {source.byteStart}–{source.byteEnd}{source.headings?.length ? ' · ' + source.headings.join(' / ') : ''}</small></details>}
        {source.path && <TraversalPath source={source} options={options} />}
        {preview && source.markdown && <details className="ai-source-excerpt"><summary>Retrieved Markdown</summary><Markdown value={source.markdown} /></details>}
      </li>)}</ol> : <p className="muted ai-context-info">{d.contextTokenBudget ? 'No sources fit this query and scope.' : 'Workspace knowledge was turned off for this response.'}</p>}
    </> : <p className="muted ai-context-info">Run a query or select a response to inspect its sources.</p>}
  </section>
}

function TraversalPath({ source, options }: { source: Source; options: Options }) {
  const path = source.path!
  const graph = options.graphs.find(item => item.id === path.graphId)
  const nodeName = (id: string) => graph?.data.nodes.find(node => node.id === id)?.title ?? id
  const anchor = path.seed.kind === 'note' ? options.notes.find(note => note.id === path.seed.id)?.data.title ?? path.seed.id : nodeName(path.seed.id)
  return <div className="ai-traversal" aria-label="Traversal path">
    <span><Route size={14} /> {anchor}</span>
    {path.steps.map((step, index) => <span key={step.id + index}>
      <ArrowRight size={13} /><small>{step.label || relationshipTypes[step.type as keyof typeof relationshipTypes] || step.type}</small><span>{nodeName(step.to)}</span>
    </span>)}
    {path.linkedNodeId && source.kind === 'note' && <span><ArrowRight size={13} /><small>Linked note</small><span>{source.title}</span></span>}
  </div>
}
