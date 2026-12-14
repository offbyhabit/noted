import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { ArrowDown, ArrowRight, ArrowUpRight, Cloud, CodeXml, Database, FileText, FolderClosed, GitFork, Laptop, Link2, Menu, Moon, Network, Plus, Server, Smartphone, Star, Sun, Wifi, WifiOff, X } from 'lucide-react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { AppearanceSample, appearancePresets, Surface } from './appearance'
import { EditorBody, Markdown, ModeSwitch } from './Markdown'
import { NoteDocument } from './NoteDocument'
import { SharedDocumentView } from './SharedNote'
import { defaults, download, fileName, newNote, uid, type Appearance, type Live, type Mode, type Note, type User } from './model'
import { sampleFolders, sampleMap, sampleTags, samples } from './sample'
import { Empty, Logo } from './ui'
import { NavigationItem, NoteRow, SyncIndicator } from './workspace-ui'

const MapCanvas = lazy(() => import('./MindMap').then(module => ({ default: module.MapCanvas })))
gsap.registerPlugin(ScrollTrigger)
const scenes = [
  { id: 'notes', name: 'Notes', icon: FileText },
  { id: 'maps', name: 'Mind maps', icon: Network },
  { id: 'sync', name: 'Sync', icon: Cloud },
] as const
type Scene = typeof scenes[number]['id']

function NoteDemo({ initialNote }: { initialNote: string }) {
  const [notes, setNotes] = useState(samples)
  const [noteId, setNoteId] = useState(initialNote || samples[0].id)
  const [filter, setFilter] = useState('all')
  const [mode, setMode] = useState<Mode>('reading')
  const [focus, setFocus] = useState(false)
  const [showSidebar, setShowSidebar] = useState(false)
  const note = notes.find(item => item.id === noteId)
  const title = sampleFolders.find(folder => folder.id === filter)?.data.name ?? (filter === 'favorite' ? 'Favorites' : 'All notes')
  const visibleNotes = notes.filter(item => filter === 'all' || (filter === 'favorite' ? item.data.favorite : item.data.folderId === filter))

  function selectFilter(next: string) {
    setFilter(next)
    setShowSidebar(false)
    setNoteId('')
  }

  function selectNote(id: string) {
    setNoteId(id)
    setShowSidebar(false)
  }

  function addNote() {
    const id = uid()
    const data = newNote('Untitled note', '', sampleFolders.some(folder => folder.id === filter) ? filter : '')
    setNotes(current => [{ kind: 'notes', id, revision: 1, updatedAt: Date.now(), data }, ...current])
    if (filter === 'favorite') setFilter('all')
    selectNote(id)
    setMode('source')
  }

  return <div className={`workspace demo-workspace ${note ? 'has-selection' : ''} ${focus ? 'focus-mode' : ''} ${showSidebar ? 'mobile-nav-open' : ''}`}>
    {showSidebar && <button type="button" className="sidebar-overlay" aria-label="Close preview navigation" onClick={() => setShowSidebar(false)} />}
    <aside className="workspace-sidebar" aria-label="Preview navigation">
      <div className="sidebar-brand"><Logo /><button type="button" className="icon-btn sidebar-mobile-close" aria-label="Close preview navigation" onClick={() => setShowSidebar(false)}><X size={17} /></button></div>
      <button type="button" className="btn subtle new-note" onClick={addNote}><Plus size={16} /> New note</button>
      <nav className="workspace-nav" aria-label="Example notebooks">
        <NavigationItem icon={FileText} tone="blue" selected={filter === 'all'} onClick={() => selectFilter('all')}>All notes</NavigationItem>
        <NavigationItem icon={Star} tone="amber" selected={filter === 'favorite'} onClick={() => selectFilter('favorite')}>Favorites</NavigationItem>
        <div className="sidebar-heading">Notebooks</div>
        {sampleFolders.map((folder, index) => <NavigationItem key={folder.id} icon={FolderClosed} tone={index === 0 ? 'blue' : index === 1 ? 'lavender' : 'green'} selected={filter === folder.id} onClick={() => selectFilter(folder.id)}>{folder.data.name}</NavigationItem>)}
      </nav>
      <div className="sidebar-footer demo-sidebar-footer"><SyncIndicator status="Synced" /><span>Example workspace</span></div>
    </aside>
    <div className="workspace-main">
      <header className="workspace-top"><button type="button" className="icon-btn" aria-label="Open preview navigation" onClick={() => setShowSidebar(true)}><FolderClosed size={17} /></button><span>{title}</span></header>
      <div className="workspace-content">
        <section className="notes-pane" aria-label={title}>
          <header className="notes-pane-header"><div><h2>{title}</h2><p>{visibleNotes.length} {visibleNotes.length === 1 ? 'note' : 'notes'}</p></div><button type="button" className="icon-btn" title="New sample note" aria-label="New sample note" onClick={addNote}><Plus size={18} /></button></header>
          {visibleNotes.map(item => <NoteRow key={item.id} note={item} selected={item.id === noteId} onClick={() => selectNote(item.id)} compact />)}
          {!visibleNotes.length && <Empty icon={Star} title="No favorites yet" />}
        </section>
        <section className="document-pane" aria-label="Example note">
          {note ? <NoteDocument key={note.id} note={note} notes={notes} folders={sampleFolders} tags={sampleTags} mode={mode} modeChange={setMode}
            onSave={async (data: Note) => { setNotes(current => current.map(item => item.id === note.id ? { ...item, data } : item)) }}
            openNote={selectNote} onBack={() => setNoteId('')} focus={focus} toggleFocus={() => setFocus(current => !current)}
            onWiki={name => { const match = notes.find(item => item.data.title === name); if (match) selectNote(match.id) }}
            actions={<button type="button" onClick={() => download(fileName(note.data.title) + '.md', note.data.body, 'text/markdown')}><CodeXml size={15} /> Export Markdown</button>}
          /> : <Empty icon={FileText} title="Select a note"><p>Choose an example or start a draft.</p></Empty>}
        </section>
      </div>
    </div>
  </div>
}

function MapDemo({ onOpenNote, defer = false }: { onOpenNote: (id: string) => void; defer?: boolean }) {
  const [map, setMap] = useState(sampleMap)
  const [visible, setVisible] = useState(!defer)
  const host = useRef<HTMLElement>(null)
  useEffect(() => {
    if (visible || !host.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect() }
    }, { rootMargin: '300px' })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [visible])
  return <section ref={host} className="demo-map" aria-label="Example mind map editor">
    <div className="demo-panel-title"><Network size={17} /><h2>{map.title}</h2></div>
    {visible && <Suspense fallback={<p className="demo-loading">Opening mind map…</p>}>
      <MapCanvas value={map} change={setMap} notes={samples} openNote={onOpenNote} scrollZoom={false} />
    </Suspense>}
  </section>
}

function SyncDemo({ onWiki }: { onWiki: (title: string) => void }) {
  const [local, setLocal] = useState(samples.find(note => note.id === 'release')!.data.body)
  const [synced, setSynced] = useState(local)
  const [online, setOnline] = useState(true)
  function toggleNetwork() {
    if (!online) setSynced(local)
    setOnline(!online)
  }

  return <section className="demo-sync" aria-label="Example synchronization">
    <div className="demo-panel-title">
      <Cloud size={17} /><h2>Release checklist</h2>
      <button type="button" className="btn subtle small" onClick={toggleNetwork}>{online ? <WifiOff size={15} /> : <Wifi size={15} />}{online ? 'Go offline' : 'Reconnect'}</button>
    </div>
    <div className="demo-devices">
      <div><header><Laptop size={17} /><strong>Laptop</strong><SyncIndicator status={online ? 'Synced' : 'Offline'} /></header>
        <EditorBody mode="source" body={local} onChange={body => { setLocal(body); if (online) setSynced(body) }} />
      </div>
      <div><header><Smartphone size={17} /><strong>Phone</strong><SyncIndicator status="Synced" /></header>
        <div className="reading-pane"><Markdown value={synced} onWiki={onWiki} /></div>
      </div>
    </div>
  </section>
}

const writingSample = `## Ship with a rollback plan

Use one versioned Docker image for staging and production. Record the current image before you deploy.

- [x] Run the migration against a backup
- [ ] Confirm readiness after deployment
- [ ] Check the application logs

\x60\x60\x60sh
curl --fail https://notes.example.com/readyz
\x60\x60\x60

> Keep the previous image until the rollout is healthy.`

function WritingDemo() {
  const [mode, setMode] = useState<Mode>(() => matchMedia('(max-width: 510px)').matches ? 'reading' : 'split')
  const [body, setBody] = useState(writingSample)
  return <Surface appearance={{ ...defaults, theme: 'dark', fontSize: 16 }} className="feature-window writing-demo">
    <header className="demo-panel-title"><FileText size={17} /><h3>Deployment runbook</h3><ModeSwitch mode={mode} setMode={setMode} /></header>
    <div className="writing-body"><EditorBody mode={mode} body={body} onChange={setBody} /></div>
  </Surface>
}

function AppearanceDemo() {
  const featuredPresets = [appearancePresets[1], appearancePresets[0], appearancePresets[3]]
  const [preset, setPreset] = useState(featuredPresets[0])
  return <div className="appearance-demo">
    <div className="appearance-demo-choices" role="group" aria-label="Preview workspace appearances">
      {featuredPresets.map(option => <button type="button" key={option.name} aria-pressed={preset === option} onClick={() => setPreset(option)}>
        <span className="appearance-chip" data-preset={option.name} aria-hidden="true" />{option.name}
      </button>)}
    </div>
    <AppearanceSample value={preset.appearance} local={{ light: preset.appearance.theme === 'light' ? preset.paint : {}, dark: preset.appearance.theme === 'dark' ? preset.paint : {} }} />
  </div>
}

function ShareDemo() {
  const [full, setFull] = useState(true)
  const note = samples.find(item => item.id === 'architecture-note')!
  return <Surface appearance={{ ...defaults, theme: 'dark' }} className="publication-preview">
    <div className="publication-controls"><span><Link2 size={16} /> Link visibility</span>
      <div className="segmented" role="group" aria-label="Example link visibility">
        <button type="button" aria-pressed={full} onClick={() => setFull(true)}>Full note</button>
        <button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Title only</button>
      </div>
    </div>
    <SharedDocumentView note={{ title: note.data.title, body: full ? note.data.body : undefined }} example />
  </Surface>
}

export function Landing({ user, registration }: { user: User | null; registration: boolean }) {
  const [menu, setMenu] = useState(false)
  const [scene, setScene] = useState<Scene>('notes')
  const [theme, setTheme] = useState<Appearance['theme']>('dark')
  const [linkedNote, setLinkedNote] = useState('')
  const menuButton = useRef<HTMLButtonElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const target = user ? '/app' : registration ? '/register' : '/login'
  const cta = user ? 'Open workspace' : registration ? 'Create account' : 'Sign in'
  const darkPreview = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  const caption: Record<Scene, string> = {
    notes: 'Edit a sample note, switch to Markdown source, or follow a link.',
    maps: 'Drag nodes, draw connections, or open a linked note.',
    sync: 'Try an offline edit on the laptop, then reconnect to update the phone.',
  }

  useLayoutEffect(() => {
    const motion = gsap.matchMedia(page.current!)
    motion.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.timeline({ defaults: { ease: 'power2.out' } })
        .from('.landing-intro h1 > span', { y: 20, opacity: 0, duration: 0.78, stagger: 0.11, clearProps: 'transform,opacity' })
        .from('.landing-intro-details', { y: 10, opacity: 0, duration: 0.53, clearProps: 'transform,opacity' }, '-=0.57')
        .from('.preview-stage', { clipPath: 'inset(0% 0% 13% 0% round 16px)', opacity: 0.7, duration: 0.69, clearProps: 'clipPath,opacity' }, '-=0.35')
      gsap.from('.share-feature .publication-preview', {
        scrollTrigger: { trigger: '.share-feature', start: 'top 82%', once: true },
        y: 20, opacity: 0.55, duration: 0.8, ease: 'power2.out', clearProps: 'transform,opacity',
      })
    })
    return () => motion.revert()
  }, [])

  function preview(event: MouseEvent<HTMLAnchorElement>, next: Scene) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    setScene(next)
    setMenu(false)
  }

  function openLinkedNote(id: string) {
    setLinkedNote(id)
    setScene('notes')
    document.getElementById('workspace')?.scrollIntoView({ block: 'start' })
    document.getElementById('preview-notes')?.focus({ preventScroll: true })
  }

  function openNoteByTitle(title: string) {
    const note = samples.find(item => item.data.title.toLowerCase() === title.toLowerCase())
    if (note) openLinkedNote(note.id)
  }

  return <div className="landing" ref={page}>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="landing-nav site-grid" onKeyDown={event => {
      if (event.key === 'Escape' && menu) { setMenu(false); menuButton.current?.focus() }
    }}>
      <Logo />
      <nav id="landing-navigation" aria-label="Main navigation" className={menu ? 'open' : ''}>
        <a href="#workspace" onClick={event => preview(event, 'notes')}>Workspace</a>
        <a href="#writing" onClick={() => setMenu(false)}>Markdown</a>
        <a href="#mind-maps" onClick={() => setMenu(false)}>Mind maps</a>
        <a href="#sharing" onClick={() => setMenu(false)}>Sharing</a>
        <a href="#self-hosting" onClick={() => setMenu(false)}>Self-hosting</a>
        {!user && registration && <a className="nav-mobile-signin" href="/login">Sign in</a>}
      </nav>
      <div className="landing-actions">
        {!user && registration && <a className="nav-signin" href="/login">Sign in</a>}
        <a className="btn subtle nav-cta" href={target}>{user ? 'Open workspace' : registration ? 'Create account' : 'Sign in'} <ArrowRight size={15} /></a>
        <button ref={menuButton} className="icon-btn nav-menu" type="button" aria-label="Toggle navigation" aria-controls="landing-navigation" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X size={21} /> : <Menu size={21} />}</button>
      </div>
    </header>
    <main id="main">
      <section className="landing-intro site-grid" aria-labelledby="landing-heading">
        <h1 id="landing-heading"><span className="intro-line">Write it down.</span><span className="intro-accent">Connect it.</span></h1>
        <div className="landing-intro-details">
          <p>Markdown notes and mind maps in a workspace you host. Share the pages you choose.</p>
          <div className="intro-actions"><a href={target} className="btn primary">{cta}<ArrowRight size={16} /></a><a className="text-link preview-link" href="#workspace">Explore the workspace <ArrowDown size={15} /></a></div>
        </div>
      </section>

      <section id="workspace" className="preview-section site-grid" aria-label="Interactive product preview">
        <div className="preview-stage">
          <div className="preview-controls">
            <div className="preview-tabs" role="tablist" aria-label="Workspace preview">
              {scenes.map(({ id, name, icon: Icon }, index) => <button type="button" key={id} role="tab" id={'preview-' + id} aria-controls="preview-panel" aria-selected={scene === id} tabIndex={scene === id ? 0 : -1}
                onClick={() => setScene(id)} onKeyDown={event => {
                  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
                  if (!keys.includes(event.key)) return
                  event.preventDefault()
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? scenes.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + scenes.length) % scenes.length
                  setScene(scenes[next].id)
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                }}><Icon size={16} /> {name}</button>)}
            </div>
            <button type="button" className="icon-btn preview-theme" aria-label={darkPreview ? 'Use light preview' : 'Use dark preview'} title={darkPreview ? 'Use light preview' : 'Use dark preview'} onClick={() => setTheme(darkPreview ? 'light' : 'dark')}>{darkPreview ? <Sun size={16} /> : <Moon size={16} />}</button>
          </div>
          <div id="preview-panel" role="tabpanel" aria-labelledby={'preview-' + scene}>
            <Surface appearance={{ ...defaults, theme, fontSize: 14 }} className="preview-surface">
              {scene === 'notes' && <NoteDemo key={linkedNote} initialNote={linkedNote} />}
              {scene === 'maps' && <MapDemo onOpenNote={openLinkedNote} />}
              {scene === 'sync' && <SyncDemo onWiki={openNoteByTitle} />}
            </Surface>
          </div>
        </div>
        <p className="preview-caption">{caption[scene]}</p>
      </section>

      <section id="writing" className="site-feature writing-feature site-grid" aria-labelledby="writing-heading">
        <div className="feature-intro">
          <h2 id="writing-heading">Write in Markdown.<br />See it take shape.</h2>
          <p>Edit the runbook below. Switch between Markdown source, live formatting, a split view, and a clean reading view.</p>
        </div>
        <WritingDemo />
      </section>

      <section id="mind-maps" className="site-feature maps-feature" aria-labelledby="maps-heading">
        <div className="site-grid maps-grid">
          <div className="feature-intro">
            <h2 id="maps-heading">See how ideas connect.</h2>
            <p>Sketch a system, trace a line of research, or plan a project. Drag a node on the canvas, or double-click a linked node to open its note.</p>
          </div>
          <Surface appearance={{ ...defaults, theme: 'dark' }} className="feature-window">
            <MapDemo onOpenNote={openLinkedNote} defer />
          </Surface>
        </div>
      </section>

      <section id="sync" className="site-feature sync-feature site-grid" aria-labelledby="sync-heading">
        <div className="feature-intro">
          <h2 id="sync-heading">Your notes,<br />in sync.</h2>
          <p>Your notes sync across devices through your server. Try editing the laptop draft offline, then reconnect to send the changes to the phone.</p>
        </div>
        <Surface appearance={{ ...defaults, theme: 'dark', fontSize: 15 }} className="feature-window">
          <SyncDemo onWiki={openNoteByTitle} />
        </Surface>
      </section>

      <section id="sharing" className="site-feature share-feature" aria-labelledby="sharing-heading">
        <div className="site-grid share-feature-grid">
          <div className="feature-intro">
            <h2 id="sharing-heading">Share a single note.</h2>
            <p>Send a read-only link to the title or full note. See how many viewers are connected, and turn off access whenever you need to.</p>
          </div>
          <ShareDemo />
        </div>
      </section>

      <section id="appearance" className="site-feature appearance-feature site-grid" aria-labelledby="appearance-heading">
        <AppearanceDemo />
        <div className="feature-intro">
          <h2 id="appearance-heading">Make room<br />for your style.</h2>
          <p>Set the type, line length, interface density, and colors. Choose a preset to see how the same document reads in a different workspace.</p>
        </div>
      </section>

      <section id="self-hosting" className="site-feature hosting-section site-grid" aria-labelledby="hosting-heading">
        <div className="feature-intro">
          <h2 id="hosting-heading">Run noted<br />on your server.</h2>
          <p>Run noted on a machine you manage. The server stores the workspace in SQLite, and you can export notes as plain Markdown.</p>
          <a className="text-link" href="https://github.com/offbyhabit/noted/blob/main/DEPLOYMENT.md">Deployment guide <ArrowUpRight size={16} /></a>
        </div>
        <dl className="hosting-specs">
          <div><dt><Server size={19} /> Runtime</dt><dd>One Docker container</dd></div>
          <div><dt><Database size={19} /> Storage</dt><dd>SQLite on your own disk</dd></div>
          <div><dt><CodeXml size={19} /> Export</dt><dd>Original Markdown files</dd></div>
          <div><dt><GitFork size={19} /> Source</dt><dd><a href="https://github.com/offbyhabit/noted">View on GitHub <ArrowUpRight size={14} /></a></dd></div>
        </dl>
      </section>
    </main>
    <footer className="landing-footer site-grid"><Logo /><span>Self-hosted notes and mind maps.</span><a className="text-link" href={target}>{cta}<ArrowRight size={15} /></a></footer>
  </div>
}
