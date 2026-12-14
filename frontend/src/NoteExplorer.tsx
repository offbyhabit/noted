import { useMemo, useState, type DragEvent, type ReactNode } from 'react'
import { ArrowDownUp, Check, ChevronDown, ChevronRight, FolderClosed, FolderOpen, FolderPlus, FolderTree, Grid2X2, List, ListChecks, Search, Star, Tag, Trash2 } from 'lucide-react'
import type { Live, Note } from './model'
import { ContextMenu, Empty } from './ui'
import { NoteRow } from './workspace-ui'

type Sort = 'recent' | 'oldest' | 'title'
const sorts: { id: Sort; label: string }[] = [
  { id: 'recent', label: 'Recently modified' }, { id: 'oldest', label: 'Oldest modified' }, { id: 'title', label: 'Title A–Z' },
]

function groups<T>(items: T[], key: (item: T) => string) {
  const grouped = new Map<string, T[]>()
  for (const item of items) {
    const id = key(item)
    const group = grouped.get(id)
    if (group) group.push(item)
    else grouped.set(id, [item])
  }
  return grouped
}

export function NoteExplorer({ notes, folders, tags, current, open, noteActions, bulk, deleteNotes, empty, scope, browseRequest, drop, setDrop, dropTo, openFolder, newFolder, renameFolder, deleteFolder }: {
  notes: Live<'notes'>[]; folders: Live<'folders'>[]; tags: Live<'tags'>[]; current: string
  open: (id: string) => void; noteActions: (note: Live<'notes'>) => ReactNode; empty: ReactNode; scope: string
  bulk: (notes: Live<'notes'>[], change: Partial<Note>, complete: () => void) => void
  deleteNotes: (notes: Live<'notes'>[], complete?: () => void) => void
  browseRequest: number; drop: string; setDrop: (id: string) => void
  dropTo: (event: DragEvent, id: string) => void; openFolder: (id: string) => void; newFolder: (parent: string) => void
  renameFolder: (folder: Live<'folders'>) => void; deleteFolder: (folder: Live<'folders'>) => void
}) {
  const [sort, setSort] = useState<Sort>('recent')
  const [layout, setLayout] = useState<'list' | 'grid' | 'tree'>(browseRequest ? 'tree' : 'list')
  const [lastBrowseRequest, setLastBrowseRequest] = useState(browseRequest)
  const [closed, setClosed] = useState<string[]>([])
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
  if (lastBrowseRequest !== browseRequest) {
    setLastBrowseRequest(browseRequest)
    setLayout('tree')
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
  const folderID = scope.startsWith('folder:') ? scope.slice(7) : ''
  const parentID = folderID ? folders.find(folder => folder.id === folderID)?.data.parentId ?? '' : ''
  const parentName = parentID ? folders.find(folder => folder.id === parentID)?.data.name : ''
  const directory = scope === 'all' && layout === 'tree' && !filtered
  const grid = layout === 'grid'
  const foldersByParent = useMemo(() => groups(folders, folder => folder.data.parentId), [folders])
  const notesByFolder = useMemo(() => groups(visible, note => note.data.folderId), [visible])
  const toggle = (id: string) => setChecked(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id])
  const complete = () => { setChecked([]); setSelectionMode(false) }

  function file(item: Live<'notes'>) {
    const folder = grid && scope === 'all' ? folders.find(entry => entry.id === item.data.folderId) : undefined
    const tag = grid ? tags.find(entry => item.data.tagIds.includes(entry.id)) : undefined
    return <div key={item.id} className={'note-item' + (!selectionMode && scope === 'trash' ? ' trash-note-item' : '')} data-open={item.id === current} data-checked={checked.includes(item.id)}>
      {selectionMode && <input type="checkbox" className="note-select" checked={checked.includes(item.id)} aria-label={'Select ' + item.data.title} onChange={() => toggle(item.id)} />}
      <NoteRow note={item} selected={item.id === current} category={folder?.data.name} tag={tag?.data.name} compact={!grid}
        onClick={() => { if (selectionMode) toggle(item.id); else open(item.id) }}
        draggable={!selectionMode} onDragStart={event => event.dataTransfer.setData('application/noted-note', item.id)} />
      {!selectionMode && <ContextMenu label={'Actions for ' + item.data.title}>{noteActions(item)}</ContextMenu>}
      {!selectionMode && scope === 'trash' && <button type="button" className="icon-btn trash-row-delete danger-text" title="Delete permanently" aria-label={`Permanently delete ${item.data.title}`} onClick={() => deleteNotes([item])}><Trash2 size={15} /></button>}
    </div>
  }

  function directoryRows(parent: string, depth: number, nested: boolean): ReactNode {
    if (depth > 24) return null
    return (foldersByParent.get(parent) ?? []).map(folder => {
      const expanded = nested && !closed.includes(folder.id)
      const FolderIcon = expanded ? FolderOpen : FolderClosed
      return <div className="directory-group" key={folder.id}>
        <div className={'directory-row' + (drop === folder.id ? ' drop-target' : '')}
          draggable={!selectionMode} onDragStart={event => event.dataTransfer.setData('application/noted-folder', folder.id)}
          onDragOver={event => { event.preventDefault(); setDrop(folder.id) }} onDragLeave={() => setDrop('')} onDrop={event => dropTo(event, folder.id)}>
          {nested && <button type="button" className="icon-btn directory-toggle" aria-label={(expanded ? 'Collapse folder ' : 'Expand folder ') + folder.data.name} aria-expanded={expanded}
            onClick={() => setClosed(current => expanded ? [...current, folder.id] : current.filter(id => id !== folder.id))}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>}
          <button type="button" className="directory-open" onClick={() => openFolder(folder.id)}><FolderIcon size={17} /><span>{folder.data.name}</span></button>
          <ContextMenu label={'Folder actions for ' + folder.data.name}>
            <button onClick={() => newFolder(folder.id)}>New subfolder</button>
            <button onClick={() => renameFolder(folder)}>Rename notebook</button>
            <button className="danger-text" onClick={() => deleteFolder(folder)}>Delete notebook</button>
          </ContextMenu>
        </div>
        {expanded && <div className="directory-children">
          {directoryRows(folder.id, depth + 1, true)}
          {notesByFolder.get(folder.id)?.map(file)}
        </div>}
      </div>
    })
  }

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
        {scope === 'all' && <button type="button" className="icon-btn" title="Group by notebook" aria-label="Group by notebook" aria-pressed={layout === 'tree'} onClick={() => setLayout('tree')}><FolderTree size={16} /></button>}
        </div>
        <button type="button" className="icon-btn" title="Select multiple notes" aria-label="Select multiple notes" aria-pressed={selectionMode} onClick={() => { setSelectionMode(!selectionMode); setChecked([]) }}><ListChecks size={17} /></button>
      </div>
    </div>
    {filtered && <p className="explorer-results" role="status">{visible.length} of {notes.length} notes</p>}
    {folderID && <div className="directory-location">
      <button type="button" className="text-link" title="Browse parent directory" onClick={() => openFolder(parentID)}>{parentName || 'All notebooks'}</button>
      <button type="button" className="icon-btn" title="New subfolder" aria-label="Create subfolder here" onClick={() => newFolder(folderID)}><FolderPlus size={16} /></button>
    </div>}
    <div className={'explorer-items' + (grid ? ' is-grid' : '') + (directory ? ' is-directory' : '')}>
      {directory && <div className="directory-location"><span>Notebooks</span><button type="button" className="icon-btn" title="New notebook" aria-label="Create notebook from explorer" onClick={() => newFolder('')}><FolderPlus size={16} /></button></div>}
      {directory ? <>{directoryRows('', 0, true)}{notesByFolder.get('')?.map(file)}</> : <>
        {folderID && !filtered && <div className="directory-subfolders">{directoryRows(folderID, 0, false)}</div>}
        {visible.map(file)}
      </>}
      {visible.length === 0 && !(directory && folders.length > 0) && (filtered ? <Empty icon={Search} title="No matching notes"><button type="button" className="btn subtle small" onClick={() => { setSearch(''); setTagId(''); setFavorites(false) }}>Clear filters</button></Empty> : empty)}
    </div>
    {selectionMode && <div className="explorer-bulk">
      <span aria-live="polite">{selected.length} selected</span>
      <button className="btn subtle small" type="button" disabled={!visible.length} onClick={() => setChecked(selected.length === visible.length ? [] : visible.map(item => item.id))}>{selected.length > 0 && selected.length === visible.length ? 'Clear' : 'Select all'}</button>
      {selected.length > 0 && <>
        {scope === 'trash' && <button type="button" className="btn subtle small danger-text" onClick={() => deleteNotes(selected, complete)}>Delete permanently</button>}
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
