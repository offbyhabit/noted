import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, FolderClosed, GitFork, Link2, ListTree, Maximize2, Minimize2, Plus, Star, Tag, X } from 'lucide-react'
import { EditorBody, ModeSwitch, wikiTitles } from './Markdown'
import { EditorView } from '@codemirror/view'
import { applyMarkdown, documentHeadings, FormatToolbar } from './editor-tools'
import type { SyncStatus } from './sync'
import { SyncIndicator } from './workspace-ui'
import type { Live, Mode, Note } from './model'
import { ContextMenu } from './ui'

export function NoteDocument({ note, mode, modeChange, folders, tags, notes, onSave, onWiki, openNote, onBack, focus, toggleFocus, status, actions, onShare, trashActions }: {
  note: Live<'notes'>; mode: Mode; modeChange: (mode: Mode) => void; folders: Live<'folders'>[]; tags: Live<'tags'>[]; notes: Live<'notes'>[]
  onSave: (note: Note) => Promise<void>; onWiki: (title: string) => void; openNote: (id: string) => void
  onBack: () => void; focus: boolean; toggleFocus: () => void; status?: SyncStatus; actions?: ReactNode; onShare?: () => void; trashActions?: ReactNode
}) {
  const [draft, setDraft] = useState<Note | null>(null)
  const [tagMenu, setTagMenu] = useState(false)
  const [outline, setOutline] = useState(false)
  const editor = useRef<EditorView>(null)
  const reader = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const latest = useRef(note.data)
  const data = draft ?? note.data
  latest.current = data
  const backlinks = useMemo(() => notes.filter(item => item.id !== note.id && item.data.state !== 'trash' && wikiTitles(item.data.body).some(title => title.toLowerCase() === note.data.title.toLowerCase())), [notes, note.id, note.data.title])
  const headings = useMemo(() => outline ? documentHeadings(data.body) : [], [data.body, outline])
  const count = useMemo(() => ({
    words: (data.body.match(/[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu) ?? []).length,
    characters: Array.from(data.body).length,
  }), [data.body])
  const edited = note.updatedAt > 0 ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(note.updatedAt) : ''
  function reveal(index: number) {
    const heading = headings[index]
    if (mode === 'reading') reader.current?.querySelectorAll('.markdown :is(h1,h2,h3,h4,h5,h6)')[index]?.scrollIntoView({ block: 'start' })
    else if (editor.current && heading) {
      editor.current.dispatch({ selection: { anchor: heading.position }, effects: EditorView.scrollIntoView(heading.position, { y: 'start', yMargin: 14 }) })
      editor.current.focus()
    }
  }
  function edit(change: Partial<Note>) {
    const next = { ...latest.current, ...change }
    latest.current = next
    setDraft(next)
    const update = ++generation.current
    void onSave(next).then(() => { if (update === generation.current) setDraft(null) }).catch(() => {})
  }
  return <>
    <div className="document-toolbar">
      <button className="icon-btn mobile-back" aria-label="Back to notes" onClick={onBack}><ArrowLeft size={18} /></button>
      <label className="move-note"><FolderClosed size={15} /><select aria-label="Move note to notebook" value={data.folderId} onChange={event => edit({ folderId: event.target.value })}><option value="">No notebook</option>{folders.map(folder => <option key={folder.id} value={folder.id}>{folder.data.name}</option>)}</select></label>
      <div className="document-tools"><ModeSwitch mode={mode} setMode={modeChange} />
        <button className={'icon-btn ' + (data.favorite ? 'favorite-mark' : '')} aria-label={data.favorite ? 'Remove favorite' : 'Add favorite'} title={data.favorite ? 'Remove favorite' : 'Add favorite'} onClick={() => edit({ favorite: !data.favorite })}><Star size={18} /></button>
        <button className="icon-btn document-tool" title="Outline and backlinks" aria-label="Outline and backlinks" aria-expanded={outline} onClick={() => setOutline(!outline)}><ListTree size={17} /></button>
        <button className="icon-btn focus-toggle" title={focus ? 'Exit focus mode' : 'Distraction-free writing'} aria-label={focus ? 'Exit focus mode' : 'Distraction-free writing'} onClick={toggleFocus}>{focus ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
        {onShare && <button className="icon-btn document-share" title="Share note" aria-label="Share note" onClick={onShare}><Link2 size={17} /></button>}
        {actions && <ContextMenu label="Note actions" className="note-actions">{actions}</ContextMenu>}
      </div>
    </div>
    {trashActions}
    {mode !== 'reading' && <FormatToolbar format={action => { if (editor.current) applyMarkdown(editor.current, action) }} />}
    <div className="document-main">
    <div className="document-scroll" ref={reader}>
      <div className="document-heading">
        <input aria-label="Note title" value={data.title} onChange={event => edit({ title: event.target.value })} placeholder="Untitled note" maxLength={300} />
        <div className="document-tags">{edited && <span className="document-date">Edited {edited}</span>}{tags.filter(tag => data.tagIds.includes(tag.id)).map(tag => <button className="note-tag" key={tag.id} title={'Remove tag ' + tag.data.name} onClick={() => edit({ tagIds: data.tagIds.filter(id => id !== tag.id) })}><Tag size={13} />{tag.data.name}<X size={12} /></button>)}
          <button className="tag-add" onClick={() => setTagMenu(!tagMenu)} aria-expanded={tagMenu}><Plus size={13} /> Tags</button>
          {tagMenu && <div className="tag-menu">{tags.length ? tags.filter(tag => !data.tagIds.includes(tag.id)).map(tag => <button key={tag.id} className="btn subtle small" onClick={() => { edit({ tagIds: [...data.tagIds, tag.id] }); setTagMenu(false) }}>{tag.data.name}</button>) : <span className="muted">Create tags in the sidebar.</span>}</div>}
        </div>
      </div>
      <EditorBody mode={mode} body={data.body} onChange={body => edit({ body })} onWiki={onWiki} editorRef={editor} />
    </div>
    {outline && <aside className="document-outline" aria-label="Document outline and backlinks" onKeyDown={event => { if (event.key === 'Escape') setOutline(false) }}>
      <header><h2>Outline</h2><button type="button" className="icon-btn" aria-label="Close outline" onClick={() => setOutline(false)}><X size={16} /></button></header>
      {headings.length > 0 ? <ul>{headings.map(({ position, level, title }, index) => <li key={position} style={{ paddingInlineStart: (level - 1) * 7 }}><button onClick={() => reveal(index)}>{title}</button></li>)}</ul> : <p>No headings in this note.</p>}
      <h2><GitFork size={14} aria-hidden="true" /> Backlinks</h2>
      {backlinks.length > 0 ? <ul>{backlinks.map(item => <li key={item.id}><button onClick={() => openNote(item.id)}>{item.data.title}</button></li>)}</ul> : <p>No notes link here yet.</p>}
    </aside>}
    </div>
    <footer className="document-status"><span><span>{count.words.toLocaleString()} {count.words === 1 ? 'word' : 'words'}</span><span>{count.characters.toLocaleString()} characters</span></span>{status && <SyncIndicator status={status} />}</footer>
  </>
}
