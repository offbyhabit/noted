import { useCallback, useEffect, useRef, useState } from 'react'
import { ReactFlow, ReactFlowProvider, Handle, Position, Controls, Background, BackgroundVariant, useReactFlow, useNodesInitialized, applyNodeChanges, applyEdgeChanges, type EdgeChange, type Node, type NodeChange, type NodeProps, type Connection } from '@xyflow/react'
import dagre from '@dagrejs/dagre'
import { toPng } from 'html-to-image'
import { Download, FilePlus2, Link2, Network, Plus, Redo2, Trash2, Undo2, Unlink } from 'lucide-react'
import '@xyflow/react/dist/style.css'
import { ContextMenu } from './ui'
import { download, fileName, uid, type Appearance, type Live, type MapNode, type MindMap, type NodeColor } from './model'

type FlowNode = Node<MapNode & Record<string, unknown> & { root?: boolean }, 'thought'>
const colors: NodeColor[] = ['mint', 'blue', 'sand', 'rose', 'slate']
function Thought({ data, selected }: NodeProps<FlowNode>) {
  return <div className={'thought thought-' + data.color + (data.root ? ' thought-root' : '') + (selected ? ' thought-selected' : '')}>
    <Handle type="target" position={Position.Left} />
    <span>{data.label || 'New idea'}</span>{data.noteId && <Link2 size={13} />}
    <Handle type="source" position={Position.Right} />
  </div>
}
const nodeTypes = { thought: Thought }
const flowNodes = (map: MindMap): FlowNode[] => map.nodes.map((node, index) => ({
  id: node.id, type: 'thought', position: { x: node.x, y: node.y }, data: { ...node, root: index === 0 },
}))
export function layoutMap(map: MindMap): MindMap {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 85 })
  graph.setDefaultEdgeLabel(() => ({}))
  map.nodes.forEach(node => graph.setNode(node.id, { width: 164, height: 54 }))
  map.edges.forEach(edge => graph.setEdge(edge.source, edge.target))
  dagre.layout(graph)
  return { ...map, nodes: map.nodes.map(node => {
    const position = graph.node(node.id)
    return { ...node, x: position.x - 82, y: position.y - 27 }
  }) }
}
interface Props {
  value: MindMap
  change?: (value: MindMap) => void
  canvas?: Appearance['canvas']
  notes?: Live<'notes'>[]
  openNote?: (id: string) => void
  makeNote?: (title: string) => string
  preview?: boolean
  interactivePreview?: boolean
  scrollZoom?: boolean
}
export function MapCanvas(props: Props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>
}
function Canvas({ value, change, canvas = 'dots', notes = [], openNote, makeNote, preview = false, interactivePreview = false, scrollZoom = true }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const flow = useReactFlow<FlowNode>()
  const nodesReady = useNodesInitialized()
  const fitted = useRef(false)
  const [nodes, setNodes] = useState(() => flowNodes(value))
  const [edges, setEdges] = useState<(MindMap['edges'][number] & { selected?: boolean })[]>(value.edges)
  const [selected, setSelected] = useState('')
  const past = useRef<MindMap[]>([])
  const future = useRef<MindMap[]>([])
  const [historyVersion, setHistoryVersion] = useState(0)
  const [message, setMessage] = useState('')
  const visible = nodes.find(node => node.id === selected)?.data
  const current = useRef(value)
  useEffect(() => {
    current.current = value
    setEdges(previous => value.edges.map(edge => ({ ...edge, selected: previous.find(pastEdge => pastEdge.id === edge.id)?.selected })))
    setNodes(previous => flowNodes(value).map(node => ({ ...node, selected: previous.find(old => old.id === node.id)?.selected })))
  }, [value])
  useEffect(() => {
    const width = host.current?.clientWidth
    if (!nodesReady || fitted.current || !width || !value.nodes.length) return
    fitted.current = true
    if (width >= 560) return
    const root = value.nodes[0]
    const adjacent = value.edges.filter(edge => edge.source === root.id).map(edge => ({ id: edge.target }))
    void flow.fitView({ nodes: [{ id: root.id }, ...adjacent], padding: 0.16, minZoom: 0.65, maxZoom: 0.9 })
  }, [flow, nodesReady, value])
  const commit = useCallback((next: MindMap) => {
    if (!change || JSON.stringify(current.current) === JSON.stringify(next)) return
    past.current = [...past.current.slice(-79), current.current]
    future.current = []
    current.current = next
    setNodes(flowNodes(next).map(node => ({ ...node, selected: node.id === selected })))
    setHistoryVersion(version => version + 1)
    change(next)
  }, [change, selected])
  function undoRedo(redo: boolean) {
    const from = redo ? future.current : past.current
    const to = redo ? past.current : future.current
    const next = from.pop()
    if (!change || !next) return
    to.push(current.current)
    current.current = next
    setNodes(flowNodes(next))
    setHistoryVersion(historyVersion + 1)
    change(next)
  }
  function add() {
    if (current.current.nodes.length >= 300) { setMessage('This map has reached its 300-node limit.'); return }
    const node = current.current.nodes.find(item => item.id === selected)
    const box = host.current?.getBoundingClientRect()
    const position = node ? { x: node.x + 225, y: node.y + 78 * current.current.edges.filter(edge => edge.source === node.id).length }
      : flow.screenToFlowPosition({ x: (box?.left ?? 0) + (box?.width ?? 200) / 2 - 75, y: (box?.top ?? 0) + (box?.height ?? 100) / 2 })
    const next: MapNode = { id: uid(), label: 'New idea', color: 'mint', noteId: '', ...position }
    commit({ ...current.current, nodes: [...current.current.nodes, next], edges: node ? [...current.current.edges, { id: uid(), source: node.id, target: next.id }] : current.current.edges })
    setSelected(next.id)
  }
  function connect({ source, target }: Connection) {
    const currentMap = current.current
    if (!source || !target || source === target || currentMap.edges.some(edge => edge.source === source && edge.target === target)) return
    if (currentMap.edges.length >= 900) { setMessage('This map has reached its 900-connection limit.'); return }
    commit({ ...currentMap, edges: [...currentMap.edges, { id: uid(), source, target }] })
  }
  function remove(ids: string[], edgeIds: string[] = []) {
    commit({
      ...current.current,
      nodes: current.current.nodes.filter(node => !ids.includes(node.id)),
      edges: current.current.edges.filter(edge => !edgeIds.includes(edge.id) && !ids.includes(edge.source) && !ids.includes(edge.target)),
    })
    if (ids.includes(selected)) setSelected('')
  }
  function update(changes: Partial<MapNode>) {
    commit({ ...current.current, nodes: current.current.nodes.map(node => node.id === selected ? { ...node, ...changes } : node) })
  }
  function handleChanges(changes: NodeChange<FlowNode>[]) {
    setNodes(existing => applyNodeChanges(changes, existing))
  }
  function autoLayout() {
    const motion = host.current?.closest<HTMLElement>('[data-motion]')?.dataset.motion
    const reduce = motion === 'reduced' || (motion !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches)
    commit(layoutMap(current.current))
    requestAnimationFrame(() => void flow.fitView({ padding: 0.16, duration: reduce ? 0 : 180 }))
  }
  async function png() {
    const target = host.current?.querySelector<HTMLElement>('.react-flow__viewport')
    if (!target || nodes.length === 0) return
    const bounds = flow.getNodesBounds(nodes)
    const width = Math.ceil(bounds.width + 64)
    const height = Math.ceil(bounds.height + 64)
    const scale = Math.min(1, 3600 / Math.max(width, height))
    try {
      const url = await toPng(target, {
        width: Math.max(1, Math.ceil(width * scale)), height: Math.max(1, Math.ceil(height * scale)), pixelRatio: 1,
        backgroundColor: getComputedStyle(host.current!).backgroundColor,
        style: { width: width + 'px', height: height + 'px', transformOrigin: '0 0', transform: `scale(${scale}) translate(${32 - bounds.x}px, ${32 - bounds.y}px)` },
      })
      const link = document.createElement('a')
      link.href = url
      link.download = fileName(value.title) + '.png'
      link.click()
    } catch { setMessage('Could not export the canvas. Try the JSON export.') }
  }
  return <div ref={host} className={'map-canvas' + (preview ? ' map-preview' : '')}>
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes}
      defaultEdgeOptions={{ style: { stroke: 'var(--edge)', strokeWidth: 1.65, strokeLinecap: 'round' } }}
      fitView fitViewOptions={{ padding: 0.16, maxZoom: preview ? 1.12 : 1.25 }} minZoom={0.12} maxZoom={2.5}
      aria-label="Mind map canvas" proOptions={{ hideAttribution: true }}
      onNodesChange={handleChanges} onEdgesChange={(changes: EdgeChange<(typeof edges)[number]>[]) => setEdges(previous => applyEdgeChanges(changes, previous))} onConnect={change ? connect : undefined}
      nodesConnectable={Boolean(change)} elementsSelectable={!preview}
      onNodeClick={(_, node) => setSelected(node.id)} onPaneClick={() => setSelected('')}
      onNodeDragStop={(_, dragged, draggedNodes) => {
        const positions = new Map([dragged, ...draggedNodes].map(node => [node.id, node.position]))
        commit({ ...current.current, nodes: current.current.nodes.map(node => ({ ...node, ...(positions.get(node.id) ?? {}) })) })
      }}
      onBeforeDelete={async ({ nodes: removedNodes, edges }) => { remove(removedNodes.map(node => node.id), edges.map(edge => edge.id)); return false }}
      onNodeDoubleClick={(_, node) => { if (node.data.noteId && notes.some(note => note.id === node.data.noteId)) openNote?.(node.data.noteId) }}
      zoomOnScroll={!preview && scrollZoom} zoomOnDoubleClick={false} preventScrolling={!preview && scrollZoom} panOnDrag={!preview || interactivePreview} nodesDraggable={!preview || interactivePreview}
    >
      {canvas !== 'plain' && <Background variant={canvas === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots} color="var(--grid)" gap={22} size={1.2} />}
      {(!preview || interactivePreview) && <Controls position="bottom-left" showInteractive={false} />}
    </ReactFlow>
    {!preview && <div className="map-toolbar" aria-label="Mind map tools">
      <button className="btn primary small" onClick={add}><Plus size={16} /> Add node</button>
      <button className="icon-btn" title="Automatic layout" aria-label="Automatic layout" onClick={autoLayout}><Network size={17} /></button>
      <button className="icon-btn" title="Undo" aria-label="Undo" disabled={!past.current.length} onClick={() => undoRedo(false)}><Undo2 size={17} /></button>
      <button className="icon-btn" title="Redo" aria-label="Redo" disabled={!future.current.length} onClick={() => undoRedo(true)}><Redo2 size={17} /></button>
      <ContextMenu label="Export map" icon={Download}>
        <button onClick={() => void png()}>Export PNG</button>
        <button onClick={() => download(fileName(value.title) + '.json', JSON.stringify(value, null, 2), 'application/json')}>Export JSON</button>
      </ContextMenu>
    </div>}
    {!preview && visible && <div className="node-inspector">
      <label>Node label<input key={visible.id + visible.label} aria-label="Node label" defaultValue={visible.label} maxLength={150} onBlur={event => update({ label: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
      <div className="node-colors" aria-label="Node color">{colors.map(color => <button className={'swatch thought-' + color} key={color} aria-label={color} aria-pressed={visible.color === color} onClick={() => update({ color })} />)}</div>
      <label>Linked note<select value={notes.some(note => note.id === visible.noteId) ? visible.noteId : ''} onChange={event => update({ noteId: event.target.value })}><option value="">Choose a note</option>{notes.map(note => <option key={note.id} value={note.id}>{note.data.title}</option>)}</select></label>
      <div className="node-actions">
        {visible.noteId && notes.some(note => note.id === visible.noteId) ? <><button className="btn subtle small" onClick={() => openNote?.(visible.noteId)}><Link2 size={14} /> Open note</button><button className="icon-btn" aria-label="Unlink note" onClick={() => update({ noteId: '' })}><Unlink size={15} /></button></> : makeNote && <button className="btn subtle small" onClick={() => update({ noteId: makeNote(visible.label || 'New idea') })}><FilePlus2 size={15} /> Create note</button>}
        <button className="icon-btn danger-text" title="Delete node" aria-label="Delete node" onClick={() => remove([visible.id])}><Trash2 size={15} /></button>
      </div>
    </div>}
    {message && <button className="map-message btn subtle" onClick={() => setMessage('')}>{message}</button>}
  </div>
}
