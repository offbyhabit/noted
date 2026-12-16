import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider,
  applyNodeChanges, getViewportForBounds, useReactFlow, type Edge, type Node, type NodeProps, type Viewport,
} from '@xyflow/react'
import { ArrowLeft, ArrowRight, ChevronRight, Copy, Download, Expand, GitBranch, Link2, Maximize, Minimize, Plus, Redo2, Search, Settings2, Trash2, Undo2 } from 'lucide-react'
import '@xyflow/react/dist/style.css'
import { api } from './api'
import { GraphSettings, Inspector, NodeInspector, RelationshipInspector } from './KnowledgeInspector'
import {
  graphLimit, newKnowledgeNode, newRelationship, nodeTypes, relationshipTypes,
  type KnowledgeGraph, type KnowledgeNode, type Relationship,
} from './knowledge'
import { layoutKnowledgeGraph } from './knowledge-layout'
import { download, fileName, type Appearance, type Live } from './model'
import { ContextMenu } from './ui'
import './knowledge.css'

type CanvasNode = Node<KnowledgeNode & Record<string, unknown>, 'knowledge'>
type Entry = Live<'knowledgegraphs'>
type Selection =
  | { kind: 'node'; entry: Entry; node: KnowledgeNode }
  | { kind: 'relationship'; entry: Entry; edge: Relationship; existing: boolean }
  | { kind: 'settings'; entry: Entry }
  | { kind: 'explorer' }

function KnowledgeCard({ data, selected }: NodeProps<CanvasNode>) {
  return <div className={'knowledge-card' + (selected ? ' selected' : '')} data-kind={data.type}>
    <Handle type="target" position={Position.Left} />
    <span className="knowledge-card-type">{nodeTypes[data.type]}{data.noteIds.length > 0 && <Link2 size={13} />}</span>
    <strong>{data.title}</strong>
    {data.group && <small>{data.group}</small>}
    <Handle type="source" position={Position.Right} />
  </div>
}
const customNodes = { knowledge: KnowledgeCard }
const flowNodes = (graph: KnowledgeGraph): CanvasNode[] => graph.nodes.map(node => ({
  id: node.id, type: 'knowledge', position: { x: node.x, y: node.y }, data: node,
  ariaLabel: node.title + ', ' + nodeTypes[node.type],
}))
const canonical = (graph: KnowledgeGraph) => JSON.stringify({ ...graph, viewport: null }, (_, value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)

interface Props {
  entry: Entry
  account: string
  appearance: Appearance
  initialNodeId?: string
  notes: Live<'notes'>[]
  tags: Live<'tags'>[]
  save: (graph: KnowledgeGraph, base: number) => Promise<void>
  createNote: (title: string, body: string) => Promise<string>
  openNote: (id: string) => void
  duplicate: () => void
  remove: () => void
  back: () => void
}
export function KnowledgeGraphEditor(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>
}

function Canvas({ entry, account, appearance, initialNodeId, notes, tags, save, createNote, openNote, duplicate, remove, back }: Props) {
  const viewport = useReactFlow<CanvasNode, Edge>()
  const canvasHost = useRef<HTMLDivElement>(null)
  const head = useRef(entry)
  const dragSource = useRef<Entry | null>(null)
  const history = useRef<{ before: KnowledgeGraph; after: KnowledgeGraph }[]>([])
  const redo = useRef<{ before: KnowledgeGraph; after: KnowledgeGraph }[]>([])
  const [, updateHistory] = useState(0)
  const [nodes, setNodes] = useState(() => flowNodes(entry.data))
  const [focus, setFocus] = useState(initialNodeId ?? '')
  const [panel, setPanel] = useState<Selection | null>(() => {
    const node = entry.data.nodes.find(item => item.id === initialNodeId)
    return node ? { kind: 'node', entry, node } : null
  })
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [group, setGroup] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const [message, setMessage] = useState('')
  const [showOverview, setShowOverview] = useState(true)

  useEffect(() => {
    head.current = entry
    setNodes(flowNodes(entry.data))
  }, [entry])

  const groupOptions = useMemo(() => [...new Set(entry.data.nodes.flatMap(node => node.group || []))].sort(), [entry.data.nodes])
  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return new Set(entry.data.nodes.filter(node => (!type || node.type === type) && (!group || node.group === group) &&
      (!term || (node.title + '\n' + node.description + '\n' + node.markdown).toLocaleLowerCase().includes(term))).map(node => node.id))
  }, [entry.data.nodes, query, type, group])
  const currentEdge = panel?.kind === 'relationship' ? panel.edge.id : ''
  const edges = useMemo<Edge[]>(() => entry.data.relationships.map(edge => ({
    id: edge.id, source: edge.source, target: edge.target, label: edge.label || relationshipTypes[edge.type],
    markerEnd: { type: MarkerType.ArrowClosed, width: 15, height: 15 },
    markerStart: edge.bidirectional ? { type: MarkerType.ArrowClosed, width: 15, height: 15 } : undefined,
    selected: edge.id === currentEdge, hidden: !visible.has(edge.source) || !visible.has(edge.target),
    ariaLabel: edge.label || relationshipTypes[edge.type],
  })), [currentEdge, entry.data.relationships, visible])

  function persist(next: KnowledgeGraph, previous = head.current, recordUndo = true) {
    const current = head.current
    if (previous.revision !== current.revision && canonical(previous.data) === canonical(current.data)) {
      previous = current
      next = { ...next, viewport: current.data.viewport }
    }
    if (new TextEncoder().encode(JSON.stringify(next)).length > graphLimit.bytes) {
      setMessage('This graph has reached its storage limit. Move long content into linked notes.')
      return false
    }
    if (recordUndo) {
      history.current = [...history.current.slice(-39), { before: previous.data, after: next }]
      redo.current = []
      updateHistory(version => version + 1)
    }
    setMessage('')
    head.current = { ...previous, revision: previous.revision + 1, data: next }
    void save(next, previous.revision).catch(error => {
      setMessage(error instanceof Error ? error.message : 'The graph could not be saved on this device.')
    })
    return true
  }

  function undo(again = false) {
    const source = again ? redo.current : history.current
    const target = again ? history.current : redo.current
    const step = source.at(-1)
    const current = head.current.data
    if (!step) return
    if (canonical(current) !== canonical(again ? step.before : step.after)) {
      source.length = 0
      updateHistory(version => version + 1)
      setMessage('The graph changed on another device. Undo cannot replace the newer graph.')
      return
    }
    const next = { ...(again ? step.after : step.before), viewport: current.viewport }
    if (persist(next, head.current, false)) {
      source.pop()
      target.push(step)
      updateHistory(version => version + 1)
      setPanel(null)
    }
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (panel) setPanel(null)
        else if (fullscreen) setFullscreen(false)
      }
      if (!(event.metaKey || event.ctrlKey) || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]'))) return
      if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
        event.preventDefault()
        undo(event.shiftKey || event.key.toLowerCase() === 'y')
      }
    }
    addEventListener('keydown', keyboard)
    return () => removeEventListener('keydown', keyboard)
  })

  function fitGraph(graph: KnowledgeGraph, force = false) {
    const box = canvasHost.current?.getBoundingClientRect()
    if (!box || box.width < 1 || box.height < 80 || !graph.nodes.length) return null
    const left = Math.min(...graph.nodes.map(node => node.x))
    const top = Math.min(...graph.nodes.map(node => node.y))
    const right = Math.max(...graph.nodes.map(node => node.x + 182))
    const bottom = Math.max(...graph.nodes.map(node => node.y + 82))
    const current = viewport.getViewport()
    if (!force && current.x + left * current.zoom >= 10 && current.y + top * current.zoom >= 62 &&
      current.x + right * current.zoom <= box.width - 10 && current.y + bottom * current.zoom <= box.height - 10) return null
    const next = getViewportForBounds({ x: left, y: top, width: right - left, height: bottom - top }, box.width,
      box.height - 55, .15, 1.1, .2)
    return { ...next, y: next.y + 48 }
  }

  useEffect(() => {
    const element = canvasHost.current
    if (!element) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!viewport.viewportInitialized) return
        const next = fitGraph(head.current.data)
        if (next) void viewport.setViewport(next)
      })
    })
    observer.observe(element)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [viewport])

  function openNode(id: string) {
    const snapshot = head.current
    const node = snapshot.data.nodes.find(item => item.id === id)
    if (!node) return
    setFocus(id)
    setPanel({ kind: 'node', entry: snapshot, node })
  }
  function centerNode(id: string) {
    const node = head.current.data.nodes.find(item => item.id === id)
    if (!node) return
    setFocus(id)
    void viewport.setCenter(node.x + 91, node.y + 32, { zoom: Math.max(.8, viewport.getZoom()), duration: 0 })
  }
  function addNode() {
    const snapshot = head.current
    if (snapshot.data.nodes.length >= graphLimit.nodes) return
    const box = canvasHost.current?.getBoundingClientRect()
    const point = box ? viewport.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 }) : { x: 50, y: 75 }
    const anchor = snapshot.data.nodes.find(node => node.id === focus) ?? snapshot.data.nodes.at(-1)
    const offset = snapshot.data.nodes.length % 3 * 22
    const node = anchor ? newKnowledgeNode(anchor.x + 236, anchor.y + offset) : newKnowledgeNode(point.x - 91, point.y - 32)
    if (persist({ ...snapshot.data, nodes: [...snapshot.data.nodes, node] }, snapshot)) {
      setFocus(node.id)
      setPanel({ kind: 'node', entry: head.current, node })
      if (anchor) void viewport.setCenter(node.x + 91, node.y + 32, { zoom: viewport.getZoom(), duration: 0 })
    }
  }
  function describeRelationship(source?: string, target?: string) {
    const snapshot = head.current
    const nodes = snapshot.data.nodes
    if (nodes.length < 2 || snapshot.data.relationships.length >= graphLimit.relationships) return
    const from = source ?? (focus && nodes.some(node => node.id === focus) ? focus : nodes[0].id)
    const to = target ?? nodes.find(node => node.id !== from)?.id
    if (!to || from === to) return
    setPanel({ kind: 'relationship', entry: snapshot, edge: newRelationship(from, to), existing: false })
  }
  function updateViewport(next: Viewport) {
    const current = head.current
    const bounded = { x: Math.max(-1e6, Math.min(1e6, Math.round(next.x))), y: Math.max(-1e6, Math.min(1e6, Math.round(next.y))), zoom: Math.round(next.zoom * 1000) / 1000 }
    const old = current.data.viewport
    if (old.x !== bounded.x || old.y !== bounded.y || old.zoom !== bounded.zoom) persist({ ...current.data, viewport: bounded }, current, false)
  }
  function exportJSON() {
    download(fileName(entry.data.title) + '.knowledge.json', JSON.stringify({
      format: 'noted-knowledge-graph', version: 1, graph: head.current.data,
    }, null, 2), 'application/json')
  }

  return <div className={'knowledge-editor' + (fullscreen ? ' knowledge-fullscreen' : '')}>
    <header className="knowledge-header">
      <button className="icon-btn mobile-back" type="button" title="Back to knowledge graphs" aria-label="Back to knowledge graphs" onClick={back}><ArrowLeft size={17} /></button>
      <span><strong>{entry.data.title}</strong><small>{entry.data.nodes.length} {entry.data.nodes.length === 1 ? 'node' : 'nodes'} · {entry.data.relationships.length} {entry.data.relationships.length === 1 ? 'relationship' : 'relationships'}</small></span>
      <ContextMenu label="Graph actions">
        <button onClick={() => setPanel({ kind: 'settings', entry: head.current })}><Settings2 size={15} /> Graph settings</button>
        <button onClick={duplicate}><Copy size={15} /> Duplicate graph</button>
        <button onClick={exportJSON}><Download size={15} /> Export graph JSON</button>
        <button className="danger-text" onClick={remove}><Trash2 size={15} /> Delete graph</button>
      </ContextMenu>
    </header>
    <div className="knowledge-workbench">
      <div className="knowledge-canvas" ref={canvasHost} aria-label="Semantic relationship canvas">
        <ReactFlow nodes={nodes.map(node => ({ ...node, selected: node.id === focus, hidden: !visible.has(node.id) }))} edges={edges}
          nodeTypes={customNodes} defaultViewport={entry.data.viewport}
          onInit={instance => requestAnimationFrame(() => {
            if (initialNodeId) { centerNode(initialNodeId); return }
            const fitted = fitGraph(head.current.data)
            if (fitted) void instance.setViewport(fitted)
          })} minZoom={.15} maxZoom={4} deleteKeyCode={null}
          onNodesChange={changes => setNodes(previous => applyNodeChanges(changes, previous))}
          onNodeClick={(_, node) => openNode(node.id)} onEdgeClick={(_, edge) => {
            const snapshot = head.current
            const selected = snapshot.data.relationships.find(item => item.id === edge.id)
            if (selected) setPanel({ kind: 'relationship', entry: snapshot, edge: selected, existing: true })
          }}
          onNodeDragStart={() => { dragSource.current = head.current }}
          onNodeDragStop={(_, node) => {
            const snapshot = dragSource.current ?? head.current
            dragSource.current = null
            persist({ ...snapshot.data, nodes: snapshot.data.nodes.map(item => item.id === node.id ? {
              ...item, x: Math.max(-1e6, Math.min(1e6, node.position.x)), y: Math.max(-1e6, Math.min(1e6, node.position.y)),
            } : item) }, snapshot)
          }}
          onConnect={({ source, target }) => { if (source && target) describeRelationship(source, target) }}
          onMoveEnd={(event, next) => { if (event) updateViewport(next) }} proOptions={{ hideAttribution: true }}>
          {appearance.canvas !== 'plain' && <Background variant={appearance.canvas === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots} gap={22} size={1} />}
          <Controls showInteractive={false} />
          {showOverview && entry.data.nodes.length > 0 && <MiniMap className="knowledge-minimap" pannable zoomable ariaLabel="Graph minimap" />}
        </ReactFlow>
        <div className="knowledge-tools" role="group" aria-label="Graph tools">
          <button type="button" className="icon-btn" title="Add knowledge node" aria-label="Add knowledge node" disabled={entry.data.nodes.length >= graphLimit.nodes} onClick={addNode}><Plus size={18} /></button>
          <button type="button" className="icon-btn" title="Add relationship" aria-label="Add relationship" disabled={entry.data.nodes.length < 2 || entry.data.relationships.length >= graphLimit.relationships} onClick={() => describeRelationship()}><Link2 size={17} /></button>
          <button type="button" className="icon-btn" title="Explore graph" aria-label="Explore graph" aria-pressed={panel?.kind === 'explorer'} onClick={() => setPanel(previous => previous?.kind === 'explorer' ? null : { kind: 'explorer' })}><Search size={17} /></button>
          <span />
          <button type="button" className="icon-btn" title="Automatic graph layout" aria-label="Automatic graph layout" disabled={!entry.data.nodes.length} onClick={() => {
            const next = layoutKnowledgeGraph(head.current.data)
            const fitted = fitGraph(next, true)
            if (fitted) next.viewport = fitted
            if (persist(next) && fitted) void viewport.setViewport(fitted)
          }}><GitBranch size={17} /></button>
          <button type="button" className="icon-btn" title="Undo graph edit" aria-label="Undo graph edit" disabled={!history.current.length} onClick={() => undo()}><Undo2 size={17} /></button>
          <button type="button" className="icon-btn" title="Redo graph edit" aria-label="Redo graph edit" disabled={!redo.current.length} onClick={() => undo(true)}><Redo2 size={17} /></button>
          <span />
          <button type="button" className="icon-btn knowledge-overview" title={showOverview ? 'Hide minimap' : 'Show minimap'} aria-label={showOverview ? 'Hide minimap' : 'Show minimap'} onClick={() => setShowOverview(value => !value)}><Expand size={16} /></button>
          <button type="button" className="icon-btn" title={fullscreen ? 'Exit fullscreen' : 'Fullscreen graph'} aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen graph'} onClick={() => setFullscreen(value => !value)}>{fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}</button>
        </div>
        {!entry.data.nodes.length && <div className="knowledge-empty"><GitBranch size={26} /><h2>Start with a concept</h2><p>Add a node, link a note, or describe how two ideas relate.</p><button type="button" className="btn primary small" onClick={addNode}><Plus size={16} /> Add first node</button></div>}
        {entry.data.nodes.length > 0 && !visible.size && <div className="knowledge-empty"><Search size={22} /><h2>No matching nodes</h2><button type="button" className="btn subtle small" onClick={() => { setQuery(''); setType(''); setGroup('') }}>Clear filters</button></div>}
        {message && <p className="knowledge-message" role="status">{message}</p>}
      </div>
      {panel?.kind === 'node' && <Inspector title="Node inspector" close={() => setPanel(null)}>
        <NodeInspector key={panel.node.id} node={panel.node} notes={notes} tags={tags} openNote={openNote} createNote={createNote}
          save={node => {
            const original = panel.entry
            if (persist({ ...original.data, nodes: original.data.nodes.map(item => item.id === node.id ? node : item) }, original)) setPanel(null)
          }}
          remove={() => {
            const original = panel.entry
            const id = panel.node.id
            if (persist({ ...original.data, nodes: original.data.nodes.filter(node => node.id !== id),
              relationships: original.data.relationships.filter(edge => edge.source !== id && edge.target !== id) }, original)) setPanel(null)
          }} />
      </Inspector>}
      {panel?.kind === 'relationship' && <Inspector title="Relationship inspector" close={() => setPanel(null)}>
        <RelationshipInspector key={panel.edge.id} edge={panel.edge} nodes={panel.entry.data.nodes}
          save={edge => {
            const original = panel.entry
            if (edge.type === 'custom' && !edge.label.trim()) { setMessage('Enter a custom relationship label.'); return }
            const relationships = panel.existing ? original.data.relationships.map(item => item.id === edge.id ? edge : item) : [...original.data.relationships, edge]
            if (persist({ ...original.data, relationships }, original)) setPanel(null)
          }}
          remove={panel.existing ? () => {
            const original = panel.entry
            if (persist({ ...original.data, relationships: original.data.relationships.filter(edge => edge.id !== panel.edge.id) }, original)) setPanel(null)
          } : undefined} />
      </Inspector>}
      {panel?.kind === 'settings' && <Inspector title="Graph settings" close={() => setPanel(null)}>
        <GraphSettings value={panel.entry.data} save={next => { if (persist(next, panel.entry)) setPanel(null) }} />
      </Inspector>}
      {panel?.kind === 'explorer' && <Inspector title="Graph explorer" close={() => setPanel(null)}>
        <GraphExplorer entry={entry} account={account} visible={visible} query={query} setQuery={setQuery} type={type} setType={setType}
          group={group} setGroup={setGroup} groups={groupOptions} center={centerNode} open={openNode} />
      </Inspector>}
    </div>
  </div>
}

type PathResult = { nodes: { id: string; depth: number; parent?: string; relationship?: string }[]; graphRevision: number; scannedEdges: number; cycle: boolean; limited: boolean }
function GraphExplorer({ entry, account, visible, query, setQuery, type, setType, group, setGroup, groups, center, open }: {
  entry: Entry; account: string; visible: Set<string>; query: string; setQuery: (value: string) => void
  type: string; setType: (value: string) => void; group: string; setGroup: (value: string) => void
  groups: string[]; center: (id: string) => void; open: (id: string) => void
}) {
  const [start, setStart] = useState(entry.data.nodes[0]?.id ?? '')
  const [direction, setDirection] = useState('outgoing')
  const [strategy, setStrategy] = useState('bfs')
  const [relationship, setRelationship] = useState('')
  const [depth, setDepth] = useState('3')
  const [results, setResults] = useState<PathResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const nodes = new Map(entry.data.nodes.map(node => [node.id, node.title]))
  const edges = new Map(entry.data.relationships.map(edge => [edge.id, edge.label || relationshipTypes[edge.type]]))

  async function run() {
    const controller = new AbortController()
    request.current = controller
    setBusy(true); setError(''); setResults(null)
    const parameters = new URLSearchParams({ start, depth, direction, strategy })
    if (relationship) parameters.set('type', relationship)
    try {
      const result = await api<PathResult>('/knowledgegraphs/' + entry.id + '/traverse?' + parameters, { account, signal: controller.signal })
      setResults(result)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not read graph paths.')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  return <div className="knowledge-panel-form">
    <label>Search nodes<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Title or content" /></label>
    <label>Filter by node type<select value={type} onChange={event => setType(event.target.value)}><option value="">All types</option>
      {Object.entries(nodeTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label>Filter by group<select value={group} onChange={event => setGroup(event.target.value)}><option value="">All groups</option>
      {groups.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    <ul className="knowledge-links knowledge-node-list">{entry.data.nodes.filter(node => visible.has(node.id)).map(node =>
      <li key={node.id}><button type="button" onClick={() => center(node.id)}>{node.title}</button>
        <button type="button" className="icon-btn" title={'Edit ' + node.title} aria-label={'Edit ' + node.title} onClick={() => open(node.id)}><ChevronRight size={16} /></button></li>)}</ul>
    <h3>Explore relationships</h3>
    <form className="knowledge-panel-form" onSubmit={event => { event.preventDefault(); void run() }}>
      <label>Start at<select required value={start} onChange={event => setStart(event.target.value)}><option value="">Choose a node</option>
        {entry.data.nodes.map(node => <option key={node.id} value={node.id}>{node.title}</option>)}</select></label>
      <label>Direction<select value={direction} onChange={event => setDirection(event.target.value)}><option value="outgoing">Outgoing</option><option value="incoming">Incoming</option><option value="both">Both directions</option></select></label>
      <label>Relationship filter<select value={relationship} onChange={event => setRelationship(event.target.value)}><option value="">All types</option>
        {Object.entries(relationshipTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div className="knowledge-form-row"><label>Strategy<select value={strategy} onChange={event => setStrategy(event.target.value)}><option value="bfs">Breadth-first</option><option value="dfs">Depth-first</option></select></label>
        <label>Depth<input type="number" min={0} max={8} required value={depth} onChange={event => setDepth(event.target.value)} /></label></div>
      <button className="btn subtle small" disabled={busy || !nodes.has(start)}><ArrowRight size={16} /> {busy ? 'Tracing paths…' : 'Trace paths'}</button>
    </form>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {results && (results.graphRevision !== entry.revision ? <p className="muted" role="status">These paths are from a different revision. Sync your changes and trace again.</p>
      : <div aria-live="polite" className="knowledge-paths"><p>{results.nodes.length} nodes · {results.scannedEdges} edges scanned</p>
        {results.cycle && <p className="muted">A cycle was detected in the explored relationships.</p>}
        {results.limited && <p className="muted">The traversal reached its configured limit.</p>}
        <ul className="knowledge-links">{results.nodes.map(node => <li key={node.id}><button type="button" onClick={() => center(node.id)}>
          {nodes.get(node.id) ?? node.id}{node.relationship && <small>{edges.get(node.relationship)} · {node.depth} hops</small>}
        </button></li>)}</ul></div>)}
  </div>
}
