import { useState, type FormEvent, type ReactNode } from 'react'
import { FilePlus2, Link2, Trash2, X } from 'lucide-react'
import { Markdown } from './MarkdownView'
import { nodeTypes, relationshipTypes, type KnowledgeGraph, type KnowledgeNode, type KnowledgeType, type Relationship, type RelationshipType } from './knowledge'
import type { Live } from './model'

export function Inspector({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <aside className="knowledge-inspector" aria-label={title}>
    <header><h2>{title}</h2><button type="button" className="icon-btn" aria-label={'Close ' + title.toLowerCase()} onClick={close}><X size={17} /></button></header>
    {children}
  </aside>
}

interface NodeProps {
  node: KnowledgeNode
  notes: Live<'notes'>[]
  tags: Live<'tags'>[]
  save: (node: KnowledgeNode) => void
  remove: () => void
  openNote: (id: string) => void
  createNote: (title: string, body: string) => Promise<string>
}

export function NodeInspector({ node, notes, tags, save, remove, openNote, createNote }: NodeProps) {
  const [draft, setDraft] = useState(node)
  const [tab, setTab] = useState<'Details' | 'Content' | 'Sources'>('Details')
  const [metadata, setMetadata] = useState(JSON.stringify(node.metadata, null, 2))
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const update = <K extends keyof KnowledgeNode>(field: K, value: KnowledgeNode[K]) =>
    setDraft(current => ({ ...current, [field]: value }))
  const linkedNotes = new Map(notes.map(note => [note.id, note.data.title]))
  const linkedTags = new Map(tags.map(tag => [tag.id, tag.data.name]))

  function submit(event: FormEvent) {
    event.preventDefault()
    try {
      const value: unknown = JSON.parse(metadata)
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 24 ||
        Object.entries(value).some(([key, item]) => !key.trim() || key.length > 80 || typeof item !== 'string' || item.length > 1000)) {
        throw new Error('Enter up to 24 metadata fields with string values.')
      }
      if (!draft.title.trim()) throw new Error('Enter a node title.')
      save({ ...draft, title: draft.title.trim(), metadata: value as Record<string, string> })
    } catch (err) {
      setError(err instanceof SyntaxError ? 'Enter valid metadata JSON.' : err instanceof Error ? err.message : 'Could not save the node.')
    }
  }

  async function makeNote() {
    setCreating(true)
    setError('')
    try {
      const id = await createNote(draft.title.trim() || 'Untitled note', draft.markdown || draft.description)
      setDraft(current => ({ ...current, noteIds: [...current.noteIds, id] }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the note.')
    } finally {
      setCreating(false)
    }
  }

  return <form className="knowledge-panel-form" onSubmit={submit}>
    <div className="knowledge-tabs" role="group" aria-label="Node fields">
      {(['Details', 'Content', 'Sources'] as const).map(item => <button type="button" key={item} aria-pressed={tab === item}
        className="btn subtle small" onClick={() => setTab(item)}>{item}</button>)}
    </div>
    {tab === 'Details' && <>
      <label>Node title<input value={draft.title} maxLength={200} required onChange={event => update('title', event.target.value)} /></label>
      <label>Node type<select value={draft.type} onChange={event => update('type', event.target.value as KnowledgeType)}>
        {Object.entries(nodeTypes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Description<textarea rows={3} maxLength={4000} value={draft.description} onChange={event => update('description', event.target.value)} /></label>
      <label>Group<input value={draft.group} maxLength={80} placeholder="For example, Infrastructure" onChange={event => update('group', event.target.value)} /></label>
      <label>Metadata JSON<textarea className="knowledge-source" rows={4} value={metadata} spellCheck={false} onChange={event => setMetadata(event.target.value)} /></label>
    </>}
    {tab === 'Content' && <>
      <label>Node Markdown<textarea rows={7} maxLength={65536} value={draft.markdown} className="knowledge-source" onChange={event => update('markdown', event.target.value)} /></label>
      {draft.markdown && <div className="knowledge-markdown"><Markdown value={draft.markdown} /></div>}
      <label>Context instructions<textarea rows={4} maxLength={8000} value={draft.instructions} onChange={event => update('instructions', event.target.value)} /></label>
    </>}
    {tab === 'Sources' && <>
      <label>Link an existing note<select value="" disabled={draft.noteIds.length >= 32} onChange={event => {
        if (event.target.value) update('noteIds', [...draft.noteIds, event.target.value])
      }}><option value="">Choose a note</option>{notes.filter(note => !draft.noteIds.includes(note.id)).map(note =>
        <option value={note.id} key={note.id}>{note.data.title}</option>)}</select></label>
      <ul className="knowledge-links">{draft.noteIds.map(id => <li key={id}>
        {linkedNotes.has(id) ? <button type="button" onClick={() => openNote(id)}><Link2 size={14} />{linkedNotes.get(id)}</button> : <span>Unavailable note</span>}
        <button type="button" className="icon-btn" aria-label={'Unlink ' + (linkedNotes.get(id) ?? 'unavailable note')} onClick={() => update('noteIds', draft.noteIds.filter(item => item !== id))}><X size={14} /></button>
      </li>)}</ul>
      <button type="button" className="btn subtle small" disabled={creating || draft.noteIds.length >= 32} onClick={() => void makeNote()}><FilePlus2 size={15} /> Create note from node</button>
      <label>Add a tag<select value="" disabled={draft.tagIds.length >= 32} onChange={event => {
        if (event.target.value) update('tagIds', [...draft.tagIds, event.target.value])
      }}><option value="">Choose a tag</option>{tags.filter(tag => !draft.tagIds.includes(tag.id)).map(tag =>
        <option value={tag.id} key={tag.id}>{tag.data.name}</option>)}</select></label>
      <ul className="knowledge-links">{draft.tagIds.map(id => <li key={id}>
        <span>{linkedTags.get(id) ?? 'Unavailable tag'}</span>
        <button type="button" className="icon-btn" aria-label={'Remove tag ' + (linkedTags.get(id) ?? 'unavailable')} onClick={() => update('tagIds', draft.tagIds.filter(item => item !== id))}><X size={14} /></button>
      </li>)}</ul>
    </>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <footer><button type="button" className="icon-btn danger-text" aria-label="Delete node" title="Delete node" onClick={remove}><Trash2 size={16} /></button>
      <button className="btn primary small" disabled={creating}>Save node</button></footer>
  </form>
}

export function RelationshipInspector({ edge, nodes, save, remove }: {
  edge: Relationship; nodes: KnowledgeNode[]; save: (edge: Relationship) => void; remove?: () => void
}) {
  const [draft, setDraft] = useState(edge)
  return <form className="knowledge-panel-form" onSubmit={event => { event.preventDefault(); save(draft) }}>
    <label>From<select required value={draft.source} onChange={event => setDraft({ ...draft, source: event.target.value })}>
      {nodes.filter(node => node.id !== draft.target).map(node => <option value={node.id} key={node.id}>{node.title}</option>)}
    </select></label>
    <label>To<select required value={draft.target} onChange={event => setDraft({ ...draft, target: event.target.value })}>
      {nodes.filter(node => node.id !== draft.source).map(node => <option value={node.id} key={node.id}>{node.title}</option>)}
    </select></label>
    <label>Relationship type<select value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as RelationshipType })}>
      {Object.entries(relationshipTypes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>
    <label>Relationship label<input maxLength={160} required={draft.type === 'custom'} value={draft.label} onChange={event => setDraft({ ...draft, label: event.target.value })} /></label>
    <label className="knowledge-checkbox"><input type="checkbox" checked={draft.bidirectional} onChange={event => setDraft({ ...draft, bidirectional: event.target.checked })} /> Bidirectional</label>
    <footer>{remove && <button type="button" className="icon-btn danger-text" aria-label="Delete relationship" title="Delete relationship" onClick={remove}><Trash2 size={16} /></button>}
      <button className="btn primary small" disabled={!draft.source || !draft.target || draft.source === draft.target}>Save relationship</button></footer>
  </form>
}

export function GraphSettings({ value, save }: { value: KnowledgeGraph; save: (graph: KnowledgeGraph) => void }) {
  const [draft, setDraft] = useState(value)
  return <form className="knowledge-panel-form" onSubmit={event => { event.preventDefault(); if (draft.title.trim()) save({ ...draft, title: draft.title.trim() }) }}>
    <label>Graph title<input value={draft.title} maxLength={240} required onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
    <label>Graph description<textarea rows={3} maxLength={4000} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
    <label>Layout direction<select value={draft.config.layout} onChange={event => setDraft({
      ...draft, config: { ...draft.config, layout: event.target.value === 'vertical' ? 'vertical' : 'horizontal' }
    })}><option value="horizontal">Left to right</option><option value="vertical">Top to bottom</option></select></label>
    <label className="knowledge-checkbox"><input type="checkbox" checked={draft.config.cluster} onChange={event => setDraft({
      ...draft, config: { ...draft.config, cluster: event.target.checked }
    })} /> Cluster nodes by group in automatic layout</label>
    <footer><button className="btn primary small" disabled={!draft.title.trim()}>Save graph settings</button></footer>
  </form>
}
