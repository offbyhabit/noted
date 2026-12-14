import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import DOMPurify from 'dompurify'
import 'katex/dist/katex.min.css'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { searchKeymap } from '@codemirror/search'
import { tags } from '@lezer/highlight'
import { Columns2, FileCode2, BookOpen, SquarePen, Image as ImageIcon } from 'lucide-react'
import type { Mode } from './model'
import { applyMarkdown, floatingFormat, liveMarkdown } from './editor-tools'

const wiki = /\[\[([^\]\r\n]{1,300})\]\]/g
export function wikiTitles(markdown: string) {
  const source = markdown.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*/gm, '').replace(/`[^`\n]*`/g, '')
  return [...new Set(Array.from(source.matchAll(wiki), match => match[1].trim()).filter(Boolean))]
}

interface Tree { type: string; value?: string; url?: string; children?: Tree[] }
function remarkWiki() {
  return (tree: Tree) => {
    const visit = (node: Tree) => {
      if (!node.children || node.type === 'link' || node.type === 'linkReference') return
      node.children = node.children.flatMap(child => {
        if (child.type !== 'text' || !child.value) { visit(child); return [child] }
        let offset = 0
        const parts: Tree[] = []
        for (const match of child.value.matchAll(wiki)) {
          const index = match.index
          const title = match[1].trim()
          parts.push({ type: 'text', value: child.value.slice(offset, index) }, { type: 'link', url: '#note=' + encodeURIComponent(title), children: [{ type: 'text', value: title }] })
          offset = index + match[0].length
        }
        return [...parts, { type: 'text', value: child.value.slice(offset) }]
      })
    }
    visit(tree)
  }
}

export function safeUrl(value: string, key: string) {
  if (!value || /[\u0000-\u0020\u007f\\]/.test(value) || value.startsWith('//')) return ''
  if (key === 'src' && /^data:image\/(png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(value)) return value
  try {
    const parsed = new URL(value, location.origin)
    if (key === 'src') return parsed.origin === location.origin || parsed.protocol === 'https:' ? value : ''
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? value : ''
  } catch { return '' }
}

function MarkdownImage({ src, alt = '' }: { src?: string | Blob; alt?: string }) {
  const [allowed, setAllowed] = useState(false)
  if (typeof src !== 'string' || !src) return alt ? <span>{alt}</span> : null
  const remote = src.startsWith('https:') && new URL(src).origin !== location.origin
  if (remote && !allowed) return <button type="button" className="btn subtle image-consent" onClick={() => setAllowed(true)}><ImageIcon size={16} /> Load image{alt ? ' · ' + alt : ''}</button>
  return <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" />
}

let mermaidQueue = Promise.resolve()
function Mermaid({ source }: { source: string }) {
  const [svg, setSvg] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    mermaidQueue = mermaidQueue.then(async () => {
      if (cancelled || source.length > 12000) { if (!cancelled) setFailed(true); return }
      try {
        const { default: mermaid } = await import('mermaid')
        mermaid.initialize({
          startOnLoad: false, securityLevel: 'strict', htmlLabels: false, suppressErrorRendering: true,
          maxTextSize: 12000, maxEdges: 150, secure: ['securityLevel', 'htmlLabels', 'maxTextSize', 'maxEdges', 'theme', 'secure'],
          theme: 'neutral', flowchart: { htmlLabels: false },
        })
        const result = await mermaid.render('diagram-' + crypto.randomUUID(), source)
        if (!cancelled) setSvg(DOMPurify.sanitize(result.svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['style', 'a', 'image', 'foreignObject'], FORBID_ATTR: ['href', 'xlink:href'] }))
      } catch { if (!cancelled) setFailed(true) }
    })
    return () => { cancelled = true }
  }, [source])
  if (failed) return <div className="diagram-error"><p>Unable to render this diagram.</p><pre>{source}</pre></div>
  return svg ? <div className="diagram" role="img" aria-label="Mermaid diagram" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="muted">Rendering diagram…</div>
}

const schema = {
  ...defaultSchema,
  attributes: { ...defaultSchema.attributes, code: [['className', /^language-./, 'math-inline', 'math-display']] },
}

export function Markdown({ value, onWiki, className = '', publicView = false }: { value: string; onWiki?: (name: string) => void; className?: string; publicView?: boolean }) {
  const components = useMemo<Components>(() => ({
    a: ({ href, children }) => href?.startsWith('#note=')
      ? publicView ? <span className="public-wiki">{children}</span> : <button type="button" className="wiki-link" onClick={() => onWiki?.(decodeURIComponent(href.slice(6)))} disabled={!onWiki}>{children}</button>
      : href ? <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
    img: ({ src, alt }) => {
      if (publicView && typeof src === 'string' && !src.startsWith('data:') && new URL(src, location.origin).origin === location.origin) return <span>{alt}</span>
      return <MarkdownImage key={String(src)} src={src} alt={alt} />
    },
    pre: ({ node, children }) => {
      const code = node?.children[0]
      if (code?.type === 'element' && Array.isArray(code.properties.className) && code.properties.className.includes('language-mermaid')) {
        const source = code.children.filter(child => child.type === 'text').map(child => child.value).join('')
        return <Mermaid key={source} source={source} />
      }
      return <pre>{children}</pre>
    },
  }), [onWiki, publicView])
  return <div className={'markdown ' + className}><ReactMarkdown
    skipHtml urlTransform={safeUrl} remarkPlugins={[remarkGfm, remarkMath, remarkWiki]}
    rehypePlugins={[[rehypeSanitize, schema], [rehypeKatex, { trust: false, maxExpand: 100, maxSize: 20 }], [rehypeHighlight, { detect: false, plainText: ['mermaid'] }]]}
    components={components}>{value}</ReactMarkdown></div>
}

const highlighting = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--code-heading)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: [tags.link, tags.url, tags.keyword, tags.atom], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.inserted], color: 'var(--code-string)' },
  { tag: [tags.comment, tags.meta], color: 'var(--muted)' },
])
const editorTheme = EditorView.theme({
  '&': { minHeight: '100%', background: 'var(--surface)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', fontSize: 'max(13px, calc(var(--editor-size) - 1px))', lineHeight: 'var(--editor-line)' },
  '.cm-content': { padding: '6px 0 55px', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 7px' },
  '.cm-gutters': { background: 'var(--surface)', borderRight: '0', color: 'var(--muted)' },
  '.cm-activeLine': { background: 'color-mix(in srgb, var(--soft) 62%, transparent)' },
  '.cm-activeLineGutter': { color: 'var(--accent)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { background: 'var(--accent-soft) !important' },
})
export function SourceEditor({ value, onChange, readOnly = false, numbered = false, live = false, editorRef }: { value: string; onChange?: (value: string) => void; readOnly?: boolean; numbered?: boolean; live?: boolean; editorRef?: RefObject<EditorView | null> }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const callback = useRef(onChange)
  const updating = useRef(false)
  const configuration = useRef(new Compartment())
  const initial = useRef(value)
  callback.current = onChange
  useEffect(() => {
    if (!host.current) return
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: initial.current, extensions: [
        history(), markdown({ codeLanguages: languages }), syntaxHighlighting(highlighting), editorTheme, EditorView.lineWrapping,
        placeholder('Start writing in Markdown…'), keymap.of([{ key: 'Mod-b', run: view => applyMarkdown(view, 'bold') }, { key: 'Mod-i', run: view => applyMarkdown(view, 'italic') }, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        configuration.current.of([]),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown source' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !updating.current) callback.current?.(update.state.doc.toString())
        }),
      ] }),
    })
    view.current = editor
    if (editorRef) editorRef.current = editor
    return () => { editor.destroy(); view.current = null; if (editorRef) editorRef.current = null }
  }, [editorRef])
  useEffect(() => {
    view.current?.dispatch({ effects: configuration.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly), ...(numbered ? [lineNumbers()] : []), ...(live ? [liveMarkdown] : [highlightActiveLine()]), ...(!readOnly ? [floatingFormat] : [])]) })
  }, [readOnly, numbered, live])
  useEffect(() => {
    const editor = view.current
    if (editor && editor.state.doc.toString() !== value) {
      updating.current = true
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } })
      updating.current = false
    }
  }, [value])
  return <div ref={host} className={live ? "source-editor is-live" : "source-editor"} />
}
export function ModeSwitch({ mode, setMode }: { mode: Mode; setMode: (mode: Mode) => void }) {
  return <div className="segmented" role="group" aria-label="Editor mode">
    {([{ id: 'live', icon: SquarePen, label: 'Live' }, { id: 'source', icon: FileCode2, label: 'Source' }, { id: 'split', icon: Columns2, label: 'Split' }, { id: 'reading', icon: BookOpen, label: 'Read' }] as const).map(({ id, icon: Icon, label }) =>
      <button type="button" key={id} aria-pressed={mode === id} aria-label={label} onClick={() => setMode(id)} title={label}><Icon size={15} /><span>{label}</span></button>)}
  </div>
}
export function EditorBody({ mode, body, onChange, onWiki, editorRef }: { mode: Mode; body: string; onChange?: (body: string) => void; onWiki?: (name: string) => void; editorRef?: RefObject<EditorView | null> }) {
  return <div className={'editor-body mode-' + mode}>
    {mode !== 'reading' && <div className="source-pane"><SourceEditor value={body} onChange={onChange} readOnly={!onChange} numbered={mode === 'split'} live={mode === 'live'} editorRef={editorRef} /></div>}
    {(mode === 'reading' || mode === 'split') && <div className="reading-pane"><Markdown value={body} onWiki={onWiki} /></div>}
  </div>
}
