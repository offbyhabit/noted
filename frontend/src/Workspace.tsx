import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type CSSProperties, type ReactNode } from 'react'
import { Archive, ArrowLeft, ChevronDown, ChevronRight, CircuitBoard, Cloud, CloudCheck, CloudOff, Command, Copy, Download, FileText, FlaskConical, FolderClosed, FolderPlus, FolderTree, GitBranch, History, ChevronUp, LogOut, Maximize2, Network, PanelLeft, PanelLeftClose, PanelLeftOpen, Plus, Radio, RefreshCw, Search, Settings, Star, Tag, UserRound, Trash2, Upload, WifiOff, X } from 'lucide-react'
import { api } from './api'
import { Account } from './Account'
import { AppearanceSettings, defaultLocalAppearance, Surface, validLocalAppearance } from './appearance'
import { NoteDocument } from './NoteDocument'
import { NoteExplorer } from './NoteExplorer'
import { ShareDialog } from './ShareDialog'
import { SearchDiagnostics } from './SearchDiagnostics'
import type { LocalAIConfig } from './ProviderSettings'
import type { Ref as SourceRef } from './ai-client'
import { copyGraph, emptyGraph, fromMindMap, importGraph, type KnowledgeGraph } from './knowledge'
import { defaultPaneLayout, useDevicePreference, validPaneLayout } from './device-preferences'
import { NavigationItem, PaneResizer, SyncIndicator } from './workspace-ui'
import { defaults, download, fileName, newNote, recordKey, uid, type Appearance, type Data, type Entry, type Kind, type Live, type MindMap, type Mode, type Mutation, type Note, type User } from './model'
import { live, SyncClient, type Conflict } from './sync'
import { ContextMenu, Empty, Logo, Modal, nameInitial } from './ui'

const MapCanvas = lazy(() => import('./MindMap').then(module => ({ default: module.MapCanvas })))
const LocalProviders = lazy(() => import('./ProviderSettings').then(module => ({ default: module.ProviderSettings })))
const GraphEditor = lazy(() => import('./KnowledgeGraphEditor').then(module => ({ default: module.KnowledgeGraphEditor })))
const LocalAI = lazy(() => import('./AIWorkspace').then(module => ({ default: module.AIWorkspace })))
const Playground = lazy(() => import('./ContextPlayground').then(module => ({ default: module.ContextPlayground })))
const Tokens = lazy(() => import('./TokenSettings').then(module => ({ default: module.TokenSettings })))
type View = 'graphs' | 'shared' | 'all' | 'favorites' | 'recent' | 'archived' | 'trash' | 'maps' | 'settings' | 'ai' | 'playground' | `folder:${string}` | `tag:${string}`
type Prompt = { title: string; label?: string; value?: string; text?: string; confirmLabel?: string; action: (value: string) => void; destructive?: boolean }
const navigation = [
  ['all', 'All notes', FileText, 'blue'], ['favorites', 'Favorites', Star, 'amber'], ['recent', 'Recently edited', History, 'teal'],
  ['archived', 'Archive', Archive, 'slate'], ['trash', 'Trash', Trash2, 'red'],
] as const

const features = [
  ['maps', 'Mind maps', Network, 'lavender'], ['graphs', 'Knowledge graphs', GitBranch, 'teal'], ['shared', 'Shared notes', Radio, 'blue'],
  ['ai', 'Local AI', CircuitBoard, 'lavender'], ['playground', 'Context Playground', FlaskConical, 'teal'],
] as const
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

export function Workspace({ user, update, leave, expired, graphsEnabled }: { user: User; graphsEnabled: boolean; update: (user: User) => void; leave: () => void; expired: () => void }) {
  const client = useMemo(() => new SyncClient(user.id, expired), [user.id, expired])
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot)
  useEffect(() => { client.start(); return () => client.stop() }, [client])
  const notes = useMemo(() => live(state.records, 'notes').sort((a, b) => b.updatedAt - a.updatedAt), [state.records])
  const folders = useMemo(() => live(state.records, 'folders').sort((a, b) => a.data.name.localeCompare(b.data.name)), [state.records])
  const tags = useMemo(() => live(state.records, 'tags').sort((a, b) => a.data.name.localeCompare(b.data.name)), [state.records])
  const maps = useMemo(() => live(state.records, 'mindmaps').sort((a, b) => b.updatedAt - a.updatedAt), [state.records])
  const graphs = useMemo(() => live(state.records, 'knowledgegraphs').sort((a, b) => b.updatedAt - a.updatedAt), [state.records])
  const appearance = live(state.records, 'settings')[0]?.data ?? defaults
  const [localAppearance, saveLocalAppearance] = useDevicePreference(user.id, 'custom-colors', defaultLocalAppearance, validLocalAppearance)
  const [view, setView] = useState<View>('all')
  const [noteId, setNoteId] = useState('')
  const [mapId, setMapId] = useState('')
  const [graphId, setGraphId] = useState('')
  const [sourceNode, setSourceNode] = useState('')
  const [featuresOpen, setFeaturesOpen] = useDevicePreference(user.id, 'features-open', true, isBoolean)
  const [sharedNoteIds, setSharedNoteIds] = useState<string[] | null>(null)
  const [sharedError, setSharedError] = useState('')
  const [sharedRefresh, setSharedRefresh] = useState(0)
  const [mode, setMode] = useState<Mode>('source')
  const [layout, setLayout] = useDevicePreference(user.id, 'pane-layout', defaultPaneLayout, validPaneLayout)
  const { navigationCollapsed: collapsed, explorerCollapsed } = layout
  const toggleNavigation = () => setLayout(current => ({ ...current, navigationCollapsed: !current.navigationCollapsed }))
  const toggleExplorer = () => setLayout(current => ({ ...current, explorerCollapsed: !current.explorerCollapsed }))
  const [mobileNav, setMobileNav] = useState(false)
  const [focus, setFocus] = useState(false)
  const [palette, setPalette] = useState(false)
  const [conflicts, setConflicts] = useState(false)
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [history, setHistory] = useState<Live<'notes'> | null>(null)
  const [shareNote, setShareNote] = useState<Live<'notes'> | null>(null)
  const [browseRequest, setBrowseRequest] = useState(0)
  const [notice, setNotice] = useState('')
  const [settings, setSettings] = useState<'appearance' | 'account' | 'search' | 'providers' | 'tokens'>('appearance')
  const [localAI, setLocalAI] = useState<LocalAIConfig | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void api<LocalAIConfig>('/local-ai/config', { account: user.id, signal: controller.signal })
      .then(config => { if (!controller.signal.aborted) setLocalAI(config) }).catch(() => {})
    return () => controller.abort()
  }, [user.id])
  const [closedFolders, setClosedFolders] = useState<string[]>([])
  const [drop, setDrop] = useState('')
  const note = notes.find(item => item.id === noteId)
  const map = maps.find(item => item.id === mapId)
  const graph = graphs.find(item => item.id === graphId)
  const localFile = useRef<HTMLInputElement>(null)
  const graphFile = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (view !== 'shared') return
    const controller = new AbortController()
    async function loadShares() {
      try {
        const ids = await api<string[]>('/notes/shared', { account: user.id, signal: controller.signal })
        if (!controller.signal.aborted) { setSharedNoteIds(ids); setSharedError('') }
      } catch (error) {
        if (!controller.signal.aborted) setSharedError(error instanceof Error ? error.message : 'Could not load shared notes.')
      }
    }
    void loadShares()
    const timer = window.setInterval(() => void loadShares(), 15_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [view, user.id, sharedRefresh])
  const lastCreatedFolder = view.startsWith('folder:') ? view.slice(7) : ''
  const capture = useCallback((error: unknown) => setNotice(error instanceof Error ? error.message : 'Your changes could not be saved.'), [])
  const save = useCallback(<K extends Kind>(kind: K, id: string, data: Data[K], base?: number) => client.save(kind, id, data, base).catch(error => { capture(error); throw error }), [client, capture])
  const quietly = useCallback(<K extends Kind>(kind: K, id: string, data: Data[K], base?: number) => { void save(kind, id, data, base).catch(() => {}) }, [save])
  const remove = (kind: Kind, id: string) => { void client.remove(kind, id).catch(capture) }
  const switchView = (next: View) => {
    setView(next); setNoteId(''); setMapId(''); setGraphId(''); setSourceNode(''); setMobileNav(false); setFocus(false)
    if (next === 'ai' || next === 'playground') setNotice('')
  }
  const openNote = useCallback((id: string) => { setNoteId(id); setMobileNav(false); setMapId(''); setGraphId('') }, [])
  function openSource(source: SourceRef) {
    if (source.kind === 'note') { switchView('all'); openNote(source.id); return }
    const id = source.kind === 'graph' ? source.id : source.graphId
    if (!id) return
    switchView('graphs'); setGraphId(id); setSourceNode(source.kind === 'node' ? source.id : '')
  }
  function newWorkspaceNote(title?: string, body?: string, folderId = lastCreatedFolder) {
    const id = uid()
    const data = newNote(title, body, folderId)
    if (view.startsWith('tag:')) data.tagIds = [view.slice(4)]
    quietly('notes', id, data)
    if (view === 'graphs' || view === 'shared' || view === 'maps' || view === 'settings' || view === 'trash' || view === 'archived' || view === 'favorites' || view === 'ai' || view === 'playground') setView('all')
    openNote(id); setMode('source')
    return id
  }
  function makeMap() {
    const id = uid()
    quietly('mindmaps', id, { title: 'Untitled mind map', nodes: [{ id: uid(), label: 'Main idea', color: 'mint', noteId: '', x: 0, y: 0 }], edges: [] })
    switchView('maps'); setMapId(id)
  }
  function openGraph(data = emptyGraph()) {
    const id = uid()
    quietly('knowledgegraphs', id, data)
    switchView('graphs')
    setGraphId(id)
  }
  function newGraph() {
    setPrompt({ title: 'New knowledge graph', label: 'Name', value: 'Untitled knowledge graph', confirmLabel: 'Create graph', action: name => openGraph(emptyGraph(name)) })
  }
  async function importKnowledge(file?: File) {
    if (!file) return
    const result = await importGraph(file, new Set(notes.map(note => note.id)), new Set(tags.map(tag => tag.id)))
    openGraph(result.graph)
    if (result.unresolved) setNotice(result.unresolved + (result.unresolved === 1 ? ' source link was unavailable.' : ' source links were unavailable.'))
  }
  function convertMap(map: MindMap) {
    openGraph(fromMindMap(map, new Set(notes.map(note => note.id))))
  }
  async function createFromGraph(title: string, body: string) {
    const id = uid()
    await save('notes', id, newNote(title, body))
    return id
  }
  function folderPrompt(parentId: string) {
    setPrompt({ title: parentId ? 'New subfolder' : 'New notebook', label: 'Name', action: name => {
      const id = uid()
      quietly('folders', id, { name, parentId })
      setClosedFolders(current => current.filter(item => item !== parentId))
      switchView(`folder:${id}`)
    } })
  }
  function tagPrompt() {
    setPrompt({ title: 'New tag', label: 'Tag name', action: name => {
      const id = uid()
      quietly('tags', id, { name })
      switchView(`tag:${id}`)
    } })
  }
  function editFolder(folder: Live<'folders'>) {
    setPrompt({ title: 'Rename notebook', label: 'Name', value: folder.data.name, action: name => quietly('folders', folder.id, { ...folder.data, name }) })
  }
  function editTag(tag: Live<'tags'>) {
    setPrompt({ title: 'Rename tag', label: 'Name', value: tag.data.name, action: name => quietly('tags', tag.id, { name }) })
  }
  function deleteFolder(folder: Live<'folders'>) {
    if (folders.some(item => item.data.parentId === folder.id) || notes.some(item => item.data.folderId === folder.id)) { setNotice('Move the notes and subfolders out of this notebook before deleting it.'); return }
    setPrompt({ title: 'Delete notebook?', text: `Delete “${folder.data.name}” from your workspace?`, destructive: true, action: () => { remove('folders', folder.id); switchView('all') } })
  }
  function deleteTag(tag: Live<'tags'>) {
    setPrompt({ title: 'Delete tag?', text: `Remove “${tag.data.name}” from your notes and workspace?`, destructive: true, action: () => {
      void (async () => {
        for (const note of notes.filter(item => item.data.tagIds.includes(tag.id))) await save('notes', note.id, { ...note.data, tagIds: note.data.tagIds.filter(id => id !== tag.id) })
        await client.remove('tags', tag.id)
        switchView('all')
      })().catch(capture)
    } })
  }
  function dropTo(event: DragEvent, id: string) {
    event.preventDefault(); setDrop('')
    const note = notes.find(item => item.id === event.dataTransfer.getData('application/noted-note'))
    if (note) quietly('notes', note.id, { ...note.data, folderId: id })
    const folder = folders.find(item => item.id === event.dataTransfer.getData('application/noted-folder'))
    if (folder && folder.id !== id) {
      for (let parent = id; parent;) {
        if (parent === folder.id) { setNotice('A notebook cannot be moved inside itself.'); return }
        parent = folders.find(item => item.id === parent)?.data.parentId ?? ''
      }
      quietly('folders', folder.id, { ...folder.data, parentId: id })
    }
  }
  function onWiki(title: string) {
    const target = notes.find(item => item.data.title.toLowerCase() === title.toLowerCase() && item.data.state !== 'trash')
    if (target) openNote(target.id)
    else setPrompt({ title: 'Create linked note?', text: `Create a note titled “${title}”?`, action: () => newWorkspaceNote(title) })
  }
  function duplicate(item: Live<'notes'>) {
    const id = uid()
    quietly('notes', id, { ...item.data, title: item.data.title.slice(0, 270) + ' (copy)', state: 'active' })
    if (view === 'archived' || view === 'trash') setView('all')
    openNote(id)
  }
  function noteState(item: Live<'notes'>, next: Note['state']) {
    quietly('notes', item.id, { ...item.data, state: next })
    setNoteId('')
  }
  async function importMarkdown(files: FileList | null) {
    if (!files) return
    for (const file of files) {
      if (file.size > 1024 * 1024) { setNotice(file.name + ' exceeds the 1 MiB note limit.'); continue }
      newWorkspaceNote(fileName(file.name.replace(/\.(md|markdown|txt)$/i, '')), await file.text())
    }
  }
  function signOut() {
    const finish = () => { void api('/auth/logout', { method: 'POST', account: user.id }).then(leave).catch(capture) }
    if (state.pending > 0) setPrompt({ title: 'Sign out with pending changes?', text: 'Your pending changes stay in this browser under your account. Sign back in on this browser to continue syncing.', action: finish })
    else finish()
  }
  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPalette(value => !value) }
      if ((event.metaKey || event.ctrlKey) && event.altKey && event.key.toLowerCase() === 'n') { event.preventDefault(); newWorkspaceNote() }
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'b') { event.preventDefault(); toggleNavigation() }
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'e') { event.preventDefault(); toggleExplorer() }
      if (event.key === 'Escape' && mobileNav) setMobileNav(false)
      if (event.key === 'Escape' && focus) setFocus(false)
    }
    addEventListener('keydown', shortcuts)
    return () => removeEventListener('keydown', shortcuts)
  })
  const visibleNotes = notes.filter(item => {
    if (view === 'trash') return item.data.state === 'trash'
    if (view === 'archived') return item.data.state === 'archived'
    if (item.data.state !== 'active') return false
    if (view === 'favorites') return item.data.favorite
    if (view === 'shared') return sharedNoteIds?.includes(item.id) ?? false
    if (view.startsWith('folder:')) return item.data.folderId === view.slice(7)
    if (view.startsWith('tag:')) return item.data.tagIds.includes(view.slice(4))
    return true
  }).slice(0, view === 'recent' ? 30 : undefined)
  const viewTitle = navigation.find(item => item[0] === view)?.[1] ?? features.find(item => item[0] === view)?.[1] ?? folders.find(item => view === 'folder:' + item.id)?.data.name ?? tags.find(item => view === 'tag:' + item.id)?.data.name ?? 'Settings'
  const folderRows = (parent = '', depth = 0): ReactNode => depth > 24 ? null : folders.filter(folder => folder.data.parentId === parent).map(folder => {
    const expanded = !closedFolders.includes(folder.id)
    const children = folders.some(item => item.data.parentId === folder.id)
    return <div key={folder.id}>
      <div className={'sidebar-folder ' + (view === 'folder:' + folder.id ? 'selected' : '') + (drop === folder.id ? ' drop-target' : '')}
        style={{ paddingInlineStart: depth * 10 }} draggable onDragStart={event => event.dataTransfer.setData('application/noted-folder', folder.id)}
        onDragOver={event => { event.preventDefault(); setDrop(folder.id) }} onDragLeave={() => setDrop('')} onDrop={event => dropTo(event, folder.id)}>
        {children ? <button className="icon-btn tree-toggle" aria-label={(expanded ? 'Collapse ' : 'Expand ') + folder.data.name} aria-expanded={expanded} onClick={() => setClosedFolders(current => expanded ? [...current, folder.id] : current.filter(id => id !== folder.id))}>{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button> : <span className="tree-spacer" />}
        <button className="sidebar-folder-title" onClick={() => switchView(`folder:${folder.id}`)}><FolderClosed size={16} /><span>{folder.data.name}</span></button>
        <ContextMenu label={'Notebook actions for ' + folder.data.name}><button onClick={() => folderPrompt(folder.id)}>New subfolder</button><button onClick={() => editFolder(folder)}>Rename</button>{folder.data.parentId && <button onClick={() => quietly('folders', folder.id, { ...folder.data, parentId: '' })}>Move to top level</button>}<button className="danger-text" onClick={() => deleteFolder(folder)}>Delete notebook</button></ContextMenu>
      </div>
      {expanded && folderRows(folder.id, depth + 1)}
    </div>
  })
  function confirmDelete(items: Live<'notes'>[], complete?: () => void, emptyTrash = false) {
    if (!items.length) return
    const ids = new Set(items.map(item => item.id))
    const single = items.length === 1
    const subject = single ? `“${items[0].data.title}” and its saved revisions` : `${items.length} notes and their saved revisions`
    setPrompt({
      title: emptyTrash ? 'Empty trash?' : single ? 'Delete note permanently?' : 'Delete selected notes permanently?',
      text: `Permanently delete ${subject}? The server removes the data when synchronization completes.`,
      destructive: true,
      confirmLabel: emptyTrash ? 'Empty trash' : single ? 'Delete' : 'Delete notes',
      action: () => {
        const trashed = live(client.getSnapshot().records, 'notes').filter(item => ids.has(item.id) && item.data.state === 'trash')
        if (!trashed.length) { setNotice('Those notes are no longer in Trash.'); return }
        void client.removeMany('notes', trashed).then(() => {
          setNoteId(current => trashed.some(item => item.id === current) ? '' : current)
          complete?.()
          setNotice(navigator.onLine ? 'Permanent deletion queued for sync.' : 'Deletion will sync when you reconnect.')
        }).catch(capture)
      },
    })
  }
  function noteActions(item: Live<'notes'>) {
    return <>
      <button onClick={() => duplicate(item)}><Copy size={15} /> Duplicate</button>
      <button onClick={() => download(fileName(item.data.title) + '.md', item.data.body, 'text/markdown')}><Download size={15} /> Export Markdown</button>
      <button onClick={() => setHistory(item)}><History size={15} /> Revision history</button>
      {item.data.state === 'active' && <button onClick={() => noteState(item, 'archived')}><Archive size={15} /> Archive</button>}
      {item.data.state !== 'active' && <button onClick={() => noteState(item, 'active')}><ArrowLeft size={15} /> Restore</button>}
      {item.data.state !== 'trash' ? <button className="danger-text" onClick={() => noteState(item, 'trash')}><Trash2 size={15} /> Move to trash</button>
        : <button className="danger-text" onClick={() => confirmDelete([item])}><Trash2 size={15} /> Delete permanently</button>}
    </>
  }
  function changeSelected(items: Live<'notes'>[], change: Partial<Note>, complete: () => void) {
    void (async () => {
      for (const item of items) await save('notes', item.id, { ...item.data, ...change })
      if ((change.state || change.folderId !== undefined) && items.some(item => item.id === noteId)) setNoteId('')
      complete()
      setNotice(items.length + (items.length === 1 ? ' note updated.' : ' notes updated.'))
    })().catch(capture)
  }
  const activeConflicts = Object.entries(state.conflicts)
  const StatusIcon = state.status === 'Synced' ? CloudCheck : state.status === 'Offline' ? WifiOff : state.status === 'Synchronization failed' ? CloudOff : Cloud
  const settingsPage = view === 'settings'
  const mapPage = view === 'maps'
  const graphPage = view === 'graphs'
  const sharedPage = view === 'shared'
  const aiPage = view === 'ai' || view === 'playground'
  const assistantProps = { account: user.id, allowed: !!localAI?.manage, options: { graphs, notes, tags, folders }, onOpenSource: openSource,
    onSettings: () => { setSettings('providers'); switchView('settings') } }
  const paneVariables = { '--sidebar-width': layout.navigationWidth + 'px', '--explorer-width': layout.explorerWidth + 'px' } as CSSProperties
  return <Surface appearance={appearance} local={localAppearance} variables={paneVariables} className={`workspace ${collapsed ? 'sidebar-collapsed' : ''} ${explorerCollapsed ? 'explorer-collapsed' : ''} ${mobileNav ? 'mobile-nav-open' : ''} ${focus ? 'focus-mode' : ''} ${note || map || graph ? 'has-selection' : ''} ${settingsPage ? 'settings-view' : ''} ${aiPage ? 'ai-view' : ''}`}>
    <a className="skip-link" href="#workspace-main">Skip to workspace</a>
    {mobileNav && <button className="sidebar-overlay" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}
    <aside className="workspace-sidebar" id="workspace-navigation">
      <div className="sidebar-brand"><Logo /><button className="icon-btn sidebar-collapse" title={collapsed ? 'Expand navigation' : 'Collapse navigation'} aria-label={collapsed ? 'Open navigation' : 'Collapse navigation'} aria-expanded={!collapsed} onClick={toggleNavigation}><PanelLeft size={17} /></button><button className="icon-btn sidebar-mobile-close" aria-label="Close navigation" onClick={() => setMobileNav(false)}><X size={19} /></button></div>
      <button className="workspace-search" title="Search and commands" aria-label="Search notes" onClick={() => setPalette(true)}><Search size={17} /><span>Search notes</span><kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></button>
      <button className="btn primary new-note" title="New note" aria-label="New note" onClick={() => newWorkspaceNote()}><Plus size={19} /><span>New note</span></button>
      <nav aria-label="Workspace navigation" className="workspace-nav">
        {navigation.map(([id, label, Icon, tone]) => <NavigationItem key={id} icon={Icon} tone={tone} selected={view === id} onClick={() => switchView(id)} onDragOver={id === 'all' ? event => { event.preventDefault(); setDrop('all') } : undefined} onDragLeave={() => setDrop('')} onDrop={id === 'all' ? event => dropTo(event, '') : undefined} data-drop={id === 'all' && drop === 'all'}>{label}</NavigationItem>)}
        <div className="sidebar-features">
          <button type="button" className="sidebar-feature-toggle" aria-controls="workspace-features" aria-expanded={featuresOpen} onClick={() => setFeaturesOpen(value => !value)}>
            Features{featuresOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <div id="workspace-features" className={featuresOpen ? 'feature-actions' : 'feature-actions feature-actions-closed'}>
            {features.filter(([id]) => id !== 'graphs' || graphsEnabled).map(([id, label, Icon, tone]) =>
              <NavigationItem key={id} icon={Icon} tone={tone} selected={view === id} onClick={() => switchView(id)}>{label}</NavigationItem>)}
            <NavigationItem icon={Search} tone="neutral" selected={settingsPage && settings === 'search'} onClick={() => { setSettings('search'); switchView('settings') }}>Search diagnostics</NavigationItem>
          </div>
        </div>
        <div className="rail-notebooks"><NavigationItem icon={FolderTree} tone="neutral" selected={view.startsWith('folder:')} onClick={() => { switchView('all'); setBrowseRequest(value => value + 1); if (explorerCollapsed) toggleExplorer() }}>Browse notebooks</NavigationItem></div>
        <div className="sidebar-library">
        <div className="sidebar-heading"><span>Notebooks</span><button className="icon-btn" title="New notebook" aria-label="New notebook" onClick={() => folderPrompt('')}><FolderPlus size={16} /></button></div>
        {folderRows()}
        <div className="sidebar-heading"><span>Tags</span><button className="icon-btn" title="New tag" aria-label="New tag" onClick={tagPrompt}><Plus size={16} /></button></div>
        {tags.map(tag => <div key={tag.id} className={'sidebar-folder tag-row ' + (view === 'tag:' + tag.id ? 'selected' : '')}><button className="sidebar-folder-title" onClick={() => switchView(`tag:${tag.id}`)}><Tag size={15} /><span>{tag.data.name}</span></button><ContextMenu label={'Tag actions for ' + tag.data.name}><button onClick={() => editTag(tag)}>Rename</button><button className="danger-text" onClick={() => deleteTag(tag)}>Delete tag</button></ContextMenu></div>)}
        </div>
      </nav>
      <div className="sidebar-footer">
        <NavigationItem icon={Settings} tone="neutral" selected={settingsPage} onClick={() => switchView('settings')}>Settings</NavigationItem>
        <SyncIndicator status={state.status} issues={activeConflicts.length} onClick={() => setConflicts(true)} />
        <div className="profile-row"><ContextMenu label="Account menu" className="account-menu" trigger={<><span className="profile-avatar">{nameInitial(user.name)}</span><span className="account-copy"><strong>{user.name}</strong><small>{state.status === 'Offline' ? 'Offline workspace' : 'Personal workspace'}</small></span><ChevronUp size={14} /></>}>
          <button onClick={() => { setSettings('account'); switchView('settings') }}><UserRound size={15} /> Account settings</button>
          <button onClick={() => { setSettings('appearance'); switchView('settings') }}><Settings size={15} /> Appearance</button>
          <button onClick={() => setConflicts(true)}><Cloud size={15} /> Synchronization</button>
          <button onClick={signOut}><LogOut size={15} /> Sign out</button>
        </ContextMenu></div>
      </div>
      <PaneResizer label="Resize navigation" controls="workspace-navigation" min={180} max={390} value={layout.navigationWidth} resize={navigationWidth => setLayout(current => ({ ...current, navigationWidth }))} />
    </aside>
    <div className="workspace-main" id="workspace-main" tabIndex={-1}>
      <header className="workspace-top"><button className="icon-btn open-sidebar" aria-label="Open navigation" onClick={() => { if (innerWidth <= 780) setMobileNav(true); else toggleNavigation() }}><PanelLeft size={19} /></button>{!aiPage && <button type="button" className="icon-btn open-explorer" title="Show note explorer" aria-label="Show note explorer" onClick={toggleExplorer}><PanelLeftOpen size={17} /></button>}<div className="mobile-brand"><Logo /></div><span className="workspace-location">{settingsPage ? 'Settings' : viewTitle}</span>
        <button className="icon-btn mobile-search" aria-label="Search and commands" onClick={() => setPalette(true)}><Search size={19} /></button><button className="icon-btn mobile-sync" title={state.status} aria-label={state.status} onClick={() => setConflicts(true)}><StatusIcon size={18} /></button></header>
      {!state.ready ? <Empty icon={Cloud} title="Opening your workspace…" /> : settingsPage ? <div className="settings-page"><h1>Settings</h1><div className="settings-tabs" role="group" aria-label="Settings section"><button aria-pressed={settings === 'appearance'} onClick={() => setSettings('appearance')}>Appearance</button><button aria-pressed={settings === 'account'} onClick={() => setSettings('account')}>Account</button><button aria-pressed={settings === 'search'} onClick={() => setSettings('search')}>Search</button><button aria-pressed={settings === 'tokens'} onClick={() => setSettings('tokens')}>API tokens</button>{localAI?.manage && <button aria-pressed={settings === 'providers'} onClick={() => setSettings('providers')}>Local AI</button>}</div>
        {settings === 'appearance' ? <AppearanceSettings value={appearance} local={localAppearance} saveLocal={saveLocalAppearance} save={(value: Appearance) => quietly('settings', 'appearance', value)} /> : settings === 'search' ? <SearchDiagnostics key={user.id} account={user.id} />
        : settings === 'providers' && localAI?.manage ? <Suspense fallback={<Empty icon={Cloud} title="Loading local providers…" />}><LocalProviders key={user.id} account={user.id} config={localAI} /></Suspense>
        : settings === 'tokens' ? <Suspense fallback={<Empty icon={Cloud} title="Loading API tokens…" />}><Tokens key={user.id} account={user.id} options={assistantProps.options} canChat={!!localAI?.manage} /></Suspense>
        : <Account user={user} update={update} leave={leave} pending={state.pending} localExport={() => client.localExport()} clearLocal={() => client.clearLocal()} />}</div>
        : aiPage ? <Suspense fallback={<Empty icon={CircuitBoard} title="Opening local AI…" />}>
          {view === 'ai' ? <LocalAI key={user.id} {...assistantProps} onSave={(title, markdown) => { newWorkspaceNote(title, markdown); setNotice('Response saved as a Markdown note.') }} />
            : <Playground key={user.id} {...assistantProps} />}
        </Suspense> : <div className="workspace-content">
          <section className="notes-pane" id="workspace-explorer" aria-label={viewTitle}>
            <header className={graphPage ? "notes-pane-header graph-library-header" : "notes-pane-header"}><div><h1>{viewTitle}</h1><p>{graphPage ? graphs.length + (graphs.length === 1 ? ' graph' : ' graphs') : mapPage ? maps.length + (maps.length === 1 ? ' map' : ' maps') : visibleNotes.length + (visibleNotes.length === 1 ? ' note' : ' notes')}</p></div>
              <div className="explorer-header-tools">
                {view === 'trash' ? <button type="button" className="btn subtle small trash-danger" disabled={visibleNotes.length === 0} onClick={() => confirmDelete(visibleNotes, undefined, true)}>Empty trash</button>
                  : graphPage ? <><button type="button" className="icon-btn" aria-label="New knowledge graph" title="New knowledge graph" onClick={newGraph}><Plus size={18} /></button>
                    <button type="button" className="icon-btn" aria-label="Import graph JSON" title="Import graph JSON" onClick={() => graphFile.current?.click()}><Upload size={16} /></button></>
                  : sharedPage ? <button type="button" className="icon-btn" aria-label="Refresh shared notes" title="Refresh shared notes" onClick={() => setSharedRefresh(value => value + 1)}><RefreshCw size={16} /></button>
                  : mapPage ? <button className="icon-btn" aria-label="New mind map" title="New mind map" onClick={makeMap}><Plus size={18} /></button>
                  : <button className="icon-btn" aria-label="Import Markdown" title="Import Markdown" onClick={() => localFile.current?.click()}><Upload size={16} /></button>}
                <button type="button" className="icon-btn explorer-collapse" aria-label="Collapse note explorer" title="Collapse note explorer" onClick={toggleExplorer}><PanelLeftClose size={17} /></button>
              </div>
            </header>
            {graphPage ? <div className="explorer-items">{graphs.length ? graphs.map(item => <button type="button" key={item.id} aria-current={graphId === item.id ? 'true' : undefined} className={'note-row ' + (graphId === item.id ? 'selected' : '')} onClick={() => { setSourceNode(''); setGraphId(item.id) }}>
              <span className="soft-icon"><GitBranch size={16} /></span><span><strong>{item.data.title}</strong><small>{item.data.nodes.length} nodes</small></span>
            </button>) : <Empty icon={GitBranch} title="No knowledge graphs yet"><button className="btn subtle small" onClick={newGraph}>Create a graph</button></Empty>}</div>
            : mapPage ? <div className="explorer-items">{maps.length > 0 ? maps.map(item => <button key={item.id} className={'note-row ' + (mapId === item.id ? 'selected' : '')} onClick={() => setMapId(item.id)}><span className="soft-icon"><Network size={16} /></span><span><strong>{item.data.title}</strong><small>{item.data.nodes.length} nodes</small></span></button>) : <Empty icon={Network} title="No mind maps yet"><button className="btn subtle small" onClick={makeMap}>Create a mind map</button></Empty>}</div>
              : <NoteExplorer notes={visibleNotes} folders={folders} tags={tags} current={noteId} open={openNote} noteActions={noteActions} bulk={changeSelected} deleteNotes={confirmDelete} scope={view}
                browseRequest={browseRequest} drop={drop} setDrop={setDrop} dropTo={dropTo} openFolder={id => switchView(id ? `folder:${id}` : 'all')}
                newFolder={folderPrompt} renameFolder={editFolder} deleteFolder={deleteFolder}
                empty={sharedPage ? <Empty icon={Radio} title={sharedError ? 'Shared notes unavailable' : sharedNoteIds === null ? 'Loading shared notes…' : 'No shared notes'}>
                  {sharedError ? <p>{sharedError}</p> : sharedNoteIds !== null ? <p>Notes appear here when you enable their public link.</p> : null}
                </Empty> : <Empty icon={view === 'trash' ? Trash2 : view === 'favorites' ? Star : FileText} title={view === 'trash' ? 'Trash is empty' : view === 'favorites' ? 'No favorites yet' : 'No notes here yet'}>{view !== 'trash' && view !== 'archived' && view !== 'favorites' && <button className="btn subtle small" onClick={() => newWorkspaceNote()}>Create a note</button>}</Empty>} />}
            <PaneResizer label="Resize note explorer" controls="workspace-explorer" min={210} max={490} value={layout.explorerWidth} resize={explorerWidth => setLayout(current => ({ ...current, explorerWidth }))} />
          </section>
          <section className="document-pane" aria-label={graphPage ? 'Knowledge graph editor' : mapPage ? 'Mind map editor' : 'Note editor'}>
            {graphPage ? graph ? <Suspense fallback={<Empty icon={GitBranch} title="Loading knowledge graph…" />}>
              <GraphEditor key={graph.id + '/' + sourceNode} entry={graph} account={user.id} appearance={appearance} initialNodeId={sourceNode} notes={notes.filter(item => item.data.state !== 'trash')} tags={tags}
                save={(data, base) => save('knowledgegraphs', graph.id, data, base)} createNote={createFromGraph}
                openNote={id => { switchView('all'); openNote(id) }} duplicate={() => openGraph(copyGraph(graph.data, graph.data.title + ' copy'))}
                remove={() => setPrompt({ title: 'Delete knowledge graph?', text: `Delete “${graph.data.title}” and its relationships?`, destructive: true, action: () => { remove('knowledgegraphs', graph.id); setGraphId('') } })}
                back={() => setGraphId('')} />
            </Suspense> : <Empty icon={GitBranch} title="Open a knowledge graph"><p>Connect concepts, link notes, and trace relationships.</p><button className="btn primary" onClick={newGraph}><Plus size={17} /> New knowledge graph</button></Empty>
            : mapPage ? map ? <>
              <div className="document-toolbar"><button className="icon-btn mobile-back" aria-label="Back to maps" onClick={() => setMapId('')}><ArrowLeft size={18} /></button><input aria-label="Mind map title" maxLength={300} key={map.id} defaultValue={map.data.title} onBlur={event => quietly('mindmaps', map.id, { ...map.data, title: event.target.value.trim() || 'Untitled mind map' })} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />{graphsEnabled && <button className="icon-btn" type="button" title="Convert mind map to knowledge graph" aria-label="Convert mind map to knowledge graph" onClick={() => convertMap(map.data)}><GitBranch size={17} /></button>}<button className="icon-btn danger-text" aria-label="Delete mind map"  onClick={() => setPrompt({ title: 'Delete mind map?', text: `Delete “${map.data.title}” permanently?`, destructive: true, action: () => { remove('mindmaps', map.id); setMapId('') } })}><Trash2 size={17} /></button></div>
              <Suspense fallback={<Empty icon={Network} title="Loading mind map…" />}><MapCanvas key={map.id} value={map.data} change={(value: MindMap) => quietly('mindmaps', map.id, value)} notes={notes.filter(item => item.data.state !== 'trash')} openNote={id => { setView('all'); openNote(id) }} makeNote={title => { const id = uid(); quietly('notes', id, newNote(title)); return id }} canvas={appearance.canvas} /></Suspense>
            </> : <Empty icon={Network} title="Open a mind map"><p>Connect ideas and link them to your notes.</p><button className="btn primary" onClick={makeMap}><Plus size={17} /> New mind map</button></Empty>
            : note ? <NoteDocument key={note.id} note={note} mode={mode} modeChange={setMode} folders={folders} tags={tags} notes={notes}
              onSave={data => save('notes', note.id, data)} onWiki={onWiki} openNote={openNote}
              onBack={() => setNoteId('')} focus={focus} toggleFocus={() => setFocus(!focus)}
              status={state.status} actions={noteActions(note)} onShare={note.data.state === 'active' ? () => setShareNote(note) : undefined}
              trashActions={note.data.state === 'trash' && <div className="trash-note-actions" role="group" aria-label="Trashed note actions">
                <span>In Trash</span>
                <button type="button" className="btn subtle small" onClick={() => noteState(note, 'active')}>Restore</button>
                <button type="button" className="btn subtle small trash-danger" onClick={() => confirmDelete([note])}>Delete permanently</button>
              </div>} />
            : <div className="editor-start"><FileText size={25} aria-hidden="true" /><h2>{visibleNotes.length ? 'Choose a note' : 'Start writing'}</h2>
              <p>{visibleNotes.length ? 'Open a file from the collection or search across your notebooks.' : 'Create a Markdown note or bring in one from your device.'}</p>
              <div className="editor-start-actions"><button className="btn primary" onClick={() => newWorkspaceNote()}><Plus size={17} /> New note</button>
                {visibleNotes.length ? <button className="btn subtle" onClick={() => setPalette(true)}><Search size={15} /> Find a note</button> : <button className="btn subtle" onClick={() => localFile.current?.click()}><Upload size={15} /> Import a file</button>}
              </div>
            </div>}
          </section>
        </div>}
    </div>
    <input className="visually-hidden" tabIndex={-1} type="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain" ref={localFile} onChange={event => { void importMarkdown(event.target.files).catch(capture); event.target.value = '' }} />
    {graphsEnabled && <input className="visually-hidden" aria-label="Knowledge graph JSON file" tabIndex={-1} type="file" accept=".json,application/json" ref={graphFile} onChange={event => { void importKnowledge(event.target.files?.[0]).catch(capture); event.target.value = '' }} />}
    {notice && <div className="toast" role="status">{notice}<button className="icon-btn" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={17} /></button></div>}
    {prompt && <Modal title={prompt.title} close={() => setPrompt(null)}><form onSubmit={event => { event.preventDefault(); const value = String(new FormData(event.currentTarget).get('value') ?? '').trim(); if (prompt.label && !value) return; prompt.action(value); setPrompt(null) }}>
      {prompt.text && <p>{prompt.text}</p>}{prompt.label && <label>{prompt.label}<input autoFocus name="value" required defaultValue={prompt.value} maxLength={prompt.label === 'Tag name' ? 80 : 120} /></label>}
      <div className="dialog-actions"><button className="btn subtle" type="button" onClick={() => setPrompt(null)}>Cancel</button><button className={'btn ' + (prompt.destructive ? 'danger' : 'primary')}>{prompt.confirmLabel ?? (prompt.destructive ? 'Delete' : prompt.label ? 'Save' : 'Continue')}</button></div>
    </form></Modal>}
    {palette && <Palette account={user.id} notes={notes} close={() => setPalette(false)} onNote={id => { switchView('all'); openNote(id) }} commands={[
      { label: 'New note', run: () => newWorkspaceNote(), icon: <Plus size={17} /> }, { label: 'New mind map', run: makeMap, icon: <Network size={17} /> },
      { label: 'New notebook', run: () => folderPrompt(''), icon: <FolderPlus size={17} /> }, { label: 'Import Markdown', run: () => localFile.current?.click(), icon: <Upload size={17} /> },
      { label: 'Appearance settings', run: () => { setSettings('appearance'); switchView('settings') }, icon: <Settings size={17} /> },
      ...(graphsEnabled ? [{ label: 'New knowledge graph', run: newGraph, icon: <GitBranch size={17} /> }] : []),
      { label: 'Search diagnostics', run: () => { setSettings('search'); switchView('settings') }, icon: <Search size={17} /> },
      { label: 'Local AI', run: () => switchView('ai'), icon: <CircuitBoard size={17} /> }, { label: 'Context Playground', run: () => switchView('playground'), icon: <FlaskConical size={17} /> },
      { label: 'Distraction-free writing', run: () => setFocus(!focus), icon: <Maximize2 size={17} /> },
    ]} />}
    {conflicts && <Modal title="Synchronization" close={() => setConflicts(false)} className="wide-dialog"><p className="muted">{state.status}{state.pending ? ' · ' + state.pending + ' pending' : ''}</p>
      {activeConflicts.length === 0 ? <p>{state.status === 'Offline' ? 'Changes are saved in this browser and will sync when you reconnect.' : 'This workspace checks for updates from your other devices automatically.'}</p>
        : activeConflicts.map(([key, item]) => <ConflictCard key={key} item={item} latestLocal={state.conflictDrafts[key]} resolve={choice => { void client.resolve(key, choice).catch(capture) }} />)}
      <div className="dialog-actions"><button className="btn subtle" onClick={() => void client.localExport().then(result => download('noted-local-changes.json', JSON.stringify(result, null, 2), 'application/json')).catch(capture)}><Download size={16} /> Export local cache</button></div>
    </Modal>}
    {shareNote && <ShareDialog key={shareNote.id} id={shareNote.id} title={shareNote.data.title} account={user.id} close={() => { setShareNote(null); setSharedRefresh(value => value + 1) }} />}
    {history && <Revisions account={user.id} note={history} close={() => setHistory(null)} restore={entry => { const current = notes.find(item => item.id === entry.id); if (current) quietly('notes', entry.id, { ...current.data, title: entry.data.title, body: entry.data.body }); setHistory(null) }} />}
  </Surface>
}

function Palette({ account, notes, close, onNote, commands }: {
  account: string; notes: Live<'notes'>[]; close: () => void; onNote: (id: string) => void
  commands: { label: string; run: () => void; icon: ReactNode }[]
}) {
  const [query, setQuery] = useState('')
  const [remote, setRemote] = useState<Entry<'notes'>[]>([])
  const [selected, setSelected] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()
  useEffect(() => {
    if (!q || !navigator.onLine) return
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      void api<Entry<'notes'>[]>('/search?' + new URLSearchParams({ q }), { account, signal: controller.signal }).then(setRemote).catch(() => {})
    }, 180)
    return () => { clearTimeout(timeout); controller.abort() }
  }, [q, account])
  const tokens = q.split(/\s+/).filter(Boolean)
  const matches = notes.filter(note => note.data.state === 'active' && tokens.every(token => (note.data.title + '\n' + note.data.body).toLowerCase().includes(token)))
  const notesByID = new Map(notes.map(note => [note.id, note]))
  const ranked = q ? remote.flatMap(result => {
    const note = notesByID.get(result.id)
    return note?.data.state === 'active' && note.revision === result.revision ? [note] : []
  }) : []
  const rankedIDs = new Set(ranked.map(note => note.id))
  const candidates = [...ranked, ...matches.filter(note => !rankedIDs.has(note.id))]
  const items = [...commands.filter(command => !q || command.label.toLowerCase().includes(q)), ...candidates.slice(0, 24).map(note => ({ label: note.data.title, icon: <FileText size={17} />, run: () => onNote(note.id) }))]
  function run(index: number) { if (items[index]) { close(); items[index].run() } }
  return <Modal title="Search and commands" close={close}><label className="palette-search"><Search size={20} /><input aria-label="Search notes and commands" autoFocus value={query} placeholder="Find a note or command…" onChange={event => { setQuery(event.target.value.slice(0, 400)); setSelected(0); setRemote([]) }} onKeyDown={event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!items.length) return
      const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      setSelected(next); list.current?.children[next]?.scrollIntoView({ block: 'nearest' })
    }
    if (event.key === 'Enter') { event.preventDefault(); run(selected) }
  }} /></label><div className="palette-results" ref={list}>{items.map((item, index) => <button className={selected === index ? 'selected' : ''} key={index} onMouseEnter={() => setSelected(index)} onClick={() => run(index)}>{item.icon}<span>{item.label}</span>{index === selected && <kbd aria-hidden="true">↵</kbd>}</button>)}
    {!items.length && <p className="muted">No matches found.</p>}</div><div className="palette-help"><Command size={14} /> Ctrl or ⌘ + K <span>↑ ↓ to navigate</span><span>Esc to close</span></div></Modal>
}
function Revisions({ account, note, close, restore }: { account: string; note: Live<'notes'>; close: () => void; restore: (entry: Live<'notes'>) => void }) {
  const [revisions, setRevisions] = useState<Live<'notes'>[]>([])
  const [selected, setSelected] = useState<Live<'notes'> | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  const fetchPage = useCallback(async (before: number, signal?: AbortSignal) => {
    setBusy(true); setError('')
    try {
      const page = await api<Live<'notes'>[]>(`/notes/${note.id}/revisions?limit=25&before=${before}`, { account, signal })
      setRevisions(previous => before ? [...previous, ...page] : page)
      setMore(page.length === 25)
    } catch (err) { if (!signal?.aborted) setError(err instanceof Error ? err.message : 'Could not load revisions.') }
    finally { if (!signal?.aborted) setBusy(false) }
  }, [account, note.id])
  useEffect(() => { const controller = new AbortController(); void fetchPage(0, controller.signal); return () => controller.abort() }, [fetchPage])
  return <Modal title="Revision history" close={close} className="wide-dialog"><p className="muted">{note.data.title}</p>{error && <p className="inline-error" role="alert">{error}</p>}
    {busy && <p>Loading revisions…</p>}
    {selected ? <div className="revision-preview"><button className="btn subtle small" onClick={() => setSelected(null)}><ArrowLeft size={15} /> All revisions</button><h3>{selected.data.title}</h3><pre>{selected.data.body}</pre><button className="btn primary" onClick={() => restore(selected)}>Restore this revision</button></div>
      : <div className="revision-list">{revisions.map(item => <button key={item.revision} onClick={() => setSelected(item)}><History size={17} /><span>Revision {item.revision}</span><time>{new Date(item.updatedAt).toLocaleString()}</time></button>)}{more && <button disabled={busy} onClick={() => void fetchPage(revisions.at(-1)?.revision ?? 0)}>Load older revisions</button>}</div>}
  </Modal>
}
function ConflictCard({ item, latestLocal, resolve }: { item: Conflict; latestLocal?: Mutation; resolve: (choice: 'remote' | 'local' | 'both') => void }) {
  const latest = latestLocal?.data ?? item.local.mutation.data
  function summarize(data: Data[Kind] | undefined, deleted?: boolean) {
    if (deleted) return 'Deleted'
    if (!data) return 'No saved version'
    if ('body' in data) return data.title + '\n\n' + data.body
    return JSON.stringify(data, null, 2)
  }
  return <article className="conflict-card"><strong>{item.reason ? 'Change needs attention' : 'Concurrent edits'}</strong>{item.reason && <p className="inline-error">{item.reason}</p>}
    <div className="conflict-versions"><div><span>This browser</span><pre>{summarize(latest, latestLocal?.delete)}</pre></div><div><span>Server revision {item.remote.revision}</span><pre>{summarize(item.remote.data, item.remote.deleted)}</pre></div></div>
    <div className="dialog-actions"><button className="btn subtle small" onClick={() => resolve('remote')}>Keep server version</button>
      {!item.remote.deleted && <button className="btn subtle small" onClick={() => resolve('local')}>{item.reason ? 'Retry local change' : 'Keep my version'}</button>}
      {latest && item.local.mutation.kind !== 'settings' && <button className="btn primary small" onClick={() => resolve('both')}>{item.remote.deleted ? 'Save local copy' : 'Keep both'}</button>}
    </div>
  </article>
}
