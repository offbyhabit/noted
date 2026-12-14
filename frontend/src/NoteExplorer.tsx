import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDownUp, Check, FileText, FolderClosed, Grid2X2, List, ListChecks, Search, Star, Tag } from 'lucide-react'
import type { Live, Note } from './model'
import { ContextMenu, Empty } from './ui'
import { NoteRow } from './workspace-ui'

type Sort = 'recent' | 'oldest' | 'title'
const sorts: { id: Sort; label: string }[] = [
  { id: 'recent', label: 'Recently modified' }, { id: 'oldest', label: 'Oldest modified' }, { id: 'title', label: 'Title A–Z' },
]

export function NoteExplorer({ notes, folders, tags, current, open, noteActions, bulk, empty, scope }: {
  notes: Live<'notes'>[]; folders: Live<'folders'>[]; tags: Live<'tags'>[]; current: string
  open: (id: string) => void; noteActions: (note: Live<'notes'>) => ReactNode; empty: ReactNode; scope: string
  bulk: (notes: Live<'notes'>[], change: Partial<Note>, complete: () => void) => void
}) {
  const [sort, setSort] = useState<Sort>('recent')
  const [layout, setLayout] = useState<'list' | 'grid'>('list')
  const [search, setSearch] = useState('')
  const [selectionMode, setSelectionMode] = useState(false)
  const [checked, setChecked] = useState<string[]>([])
  const [tagId, setTagId] = useState('')
  const [favorites, setFavorites] = useState(false)
  const [activeScope, setActiveScope] = useState(scope)
  if (activeScope !== scope) {
    setActiveScope(scope)
    setSearch('')
    setTagId('')
    setFavorites(false)
    setChecked([])
    setSelectionMode(false)
  }
  const visible = useMemo(() => {
    const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
    return notes.filter(note => {
      if ((favorites && !note.data.favorite) || (tagId && !note.data.tagIds.includes(tagId))) return false
      const text = (note.data.title + ' ' + note.data.body).toLocaleLowerCase()
      return words.every(word => text.includes(word))
    }).sort((a, b) => sort === 'title' ? a.data.title.localeCompare(b.data.title) : sort === 'oldest' ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt)
  }, [notes, search, favorites, tagId, sort])
  const selected = visible.filter(item => checked.includes(item.id))
  const filtered = Boolean(search.trim() || tagId || favorites)
  const toggle = (id: string) => setChecked(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id])
  const complete = () => { setChecked([]); setSelectionMode(false) }

  return <>
    <div className="explorer-toolbar">
      <label className="collection-search"><Search size={15} /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search this collection" aria-label="Search this collection" /></label>
      <div className="explorer-controls" role="group" aria-label="Collection controls">
        <div className="explorer-query">
        <ContextMenu label="Sort notes" icon={ArrowDownUp} className="explorer-sort">
          {sorts.map(option => <button type="button" key={option.id} aria-pressed={option.id === sort} onClick={() => setSort(option.id)}>{sort === option.id && <Check size={14} />}{option.label}</button>)}
        </ContextMenu>
        <ContextMenu label="Filter notes" icon={Tag} className="explorer-sort">
          <button type="button" aria-pressed={favorites} onClick={() => setFavorites(!favorites)}>{favorites ? <Check size={14} /> : <Star size={14} />} Favorites only</button>
          {tags.map(tag => <button type="button" key={tag.id} aria-pressed={tag.id === tagId} onClick={() => setTagId(tag.id === tagId ? '' : tag.id)}>{tag.id === tagId ? <Check size={14} /> : <Tag size={14} />}{tag.data.name}</button>)}
          {filtered && <button type="button" onClick={() => { setSearch(''); setTagId(''); setFavorites(false) }}>Clear filters</button>}
        </ContextMenu>
        </div>
        <div className="explorer-layout" role="group" aria-label="Collection layout">
        <button type="button" className="icon-btn" title="List view" aria-label="List view" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={16} /></button>
        <button type="button" className="icon-btn" title="Grid view" aria-label="Grid view" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><Grid2X2 size={15} /></button>
        </div>
        <button type="button" className="icon-btn" title="Select multiple notes" aria-label="Select multiple notes" aria-pressed={selectionMode} onClick={() => { setSelectionMode(!selectionMode); setChecked([]) }}><ListChecks size={17} /></button>
      </div>
    </div>
    {filtered && <p className="explorer-results" role="status">{visible.length} of {notes.length} notes</p>}
    <div className={'explorer-items' + (layout === 'grid' ? ' is-grid' : '')}>
      {visible.map(item => {
        const folder = folders.find(entry => entry.id === item.data.folderId)
        const tag = tags.find(entry => item.data.tagIds.includes(entry.id))
        return <div key={item.id} className="note-item" data-open={item.id === current} data-checked={checked.includes(item.id)}>
          {selectionMode && <input type="checkbox" className="note-select" checked={checked.includes(item.id)} aria-label={'Select ' + item.data.title} onChange={() => toggle(item.id)} />}
          <NoteRow note={item} selected={item.id === current} category={scope === 'all' ? folder?.data.name : undefined} tag={tag?.data.name}
            onClick={() => { if (selectionMode) toggle(item.id); else open(item.id) }}
            draggable={!selectionMode} onDragStart={event => event.dataTransfer.setData('application/noted-note', item.id)} />
          {!selectionMode && <ContextMenu label={'Actions for ' + item.data.title}>{noteActions(item)}</ContextMenu>}
        </div>
      })}
      {visible.length === 0 && (filtered ? <Empty icon={Search} title="No matching notes"><button type="button" className="btn subtle small" onClick={() => { setSearch(''); setTagId(''); setFavorites(false) }}>Clear filters</button></Empty> : empty)}
    </div>
    {selectionMode && <div className="explorer-bulk">
      <span aria-live="polite">{selected.length} selected</span>
      <button className="btn subtle small" type="button" disabled={!visible.length} onClick={() => setChecked(selected.length === visible.length ? [] : visible.map(item => item.id))}>{selected.length > 0 && selected.length === visible.length ? 'Clear' : 'Select all'}</button>
      {selected.length > 0 && <>
        <ContextMenu label="Selected note actions">
          {scope !== 'trash' && scope !== 'archived' && <button onClick={() => bulk(selected, { state: 'archived' }, complete)}>Archive selected</button>}
          {(scope === 'trash' || scope === 'archived') && <button onClick={() => bulk(selected, { state: 'active' }, complete)}>Restore selected</button>}
          {scope !== 'trash' && <button className="danger-text" onClick={() => bulk(selected, { state: 'trash' }, complete)}>Move selected to trash</button>}
          {scope !== 'trash' && <button onClick={() => bulk(selected, { favorite: !selected.every(item => item.data.favorite) }, complete)}>{selected.every(item => item.data.favorite) ? 'Remove favorites' : 'Add favorites'}</button>}
        </ContextMenu>
        {scope !== 'trash' && <label className="bulk-move"><FolderClosed size={13} /><select aria-label="Move selected notes" value="" onChange={event => bulk(selected, { folderId: event.target.value === 'root' ? '' : event.target.value }, complete)}><option value="" disabled>Move to…</option><option value="root">No notebook</option>{folders.map(folder => <option key={folder.id} value={folder.id}>{folder.data.name}</option>)}</select></label>}
      </>}
    </div>}
  </>
}
