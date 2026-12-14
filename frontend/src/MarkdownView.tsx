import { Component, createContext, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeKatex from 'rehype-katex'
import DOMPurify from 'dompurify'
import { markdownLanguage } from '@codemirror/lang-markdown'
import 'katex/dist/katex.min.css'
import { Image as ImageIcon } from 'lucide-react'
import { CodeBlock } from './markdown-code'

const wiki = /\[\[([^\]\r\n]{1,300})\]\]/g
export function wikiTitles(markdown: string) {
  if (!markdown.includes('[[')) return []
  const skipped: { from: number; to: number }[] = []
  markdownLanguage.parser.parse(markdown).iterate({ enter(node) {
    if (/^(FencedCode|CodeBlock|InlineCode|Link|HTMLBlock)$/.test(node.name)) {
      skipped.push({ from: node.from, to: node.to })
      return false
    }
  } })
  const titles = new Set<string>()
  let range = 0
  for (const match of markdown.matchAll(wiki)) {
    const from = match.index
    while (skipped[range]?.to <= from) range++
    if (skipped[range]?.from < from + match[0].length) continue
    const title = match[1].trim()
    if (title) titles.add(title)
  }
  return [...titles]
}

interface Tree { type: string; value?: string; url?: string; children?: Tree[] }

function limitMarkdownTree() {
  return (tree: Tree) => {
    let count = 0
    const pending = [{ node: tree, depth: 0 }]
    while (pending.length) {
      const { node, depth } = pending.pop()!
      if (++count > 60_000 || depth > 100) throw new Error('Markdown preview limit exceeded')
      for (const child of node.children ?? []) pending.push({ node: child, depth: depth + 1 })
    }
  }
}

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
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!host.current) return
    let cancelled = false
    async function render() {
      if (cancelled || source.length > 12000) { if (!cancelled) setFailed(true); return }
      try {
        const { default: mermaid } = await import('mermaid')
        mermaid.initialize({
          startOnLoad: false, securityLevel: 'strict', htmlLabels: false, suppressErrorRendering: true,
          maxTextSize: 12000, maxEdges: 150, secure: ['securityLevel', 'htmlLabels', 'maxTextSize', 'maxEdges', 'theme', 'secure'],
          theme: 'neutral', flowchart: { htmlLabels: false },
        })
        const result = await mermaid.render('diagram-' + crypto.randomUUID(), source)
        if (!cancelled) setSvg(DOMPurify.sanitize(result.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          FORBID_TAGS: ['style', 'a', 'image', 'feImage', 'foreignObject'],
          FORBID_ATTR: ['href', 'xlink:href', 'src', 'srcset'],
        }))
      } catch { if (!cancelled) setFailed(true) }
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        mermaidQueue = mermaidQueue.then(render)
      }
    }, { rootMargin: '240px' })
    observer.observe(host.current)
    return () => { cancelled = true; observer.disconnect() }
  }, [source])
  if (failed) return <div className="diagram-error"><p>Unable to render this diagram.</p><pre>{source}</pre></div>
  return svg ? <div className="diagram" role="img" aria-label="Mermaid diagram" dangerouslySetInnerHTML={{ __html: svg }} /> : <div ref={host} className="muted">Rendering diagram…</div>
}

const schema = {
  ...defaultSchema,
  attributes: { ...defaultSchema.attributes, code: [['className', /^language-./, 'math-inline', 'math-display']] },
  protocols: { ...defaultSchema.protocols, src: ['http', 'https', 'data'] },
}

type Element = {
  type: string
  tagName?: string
  value?: string
  position?: unknown
  properties?: Record<string, unknown>
  children?: Element[]
}

function headingSlug(title: string) {
  return title.normalize('NFKC').toLowerCase().trim()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '').replace(/\s+/g, '-') || 'section'
}

function headingAnchors() {
  function plainText(node: Element): string {
    return node.type === 'text' ? node.value ?? '' : (node.children ?? []).map(plainText).join('')
  }
  return (tree: Element) => {
    const counts = new Map<string, number>()
    const ids = new Set<string>()
    function visit(node: Element, inspect: (node: Element) => void) {
      inspect(node)
      node.children?.forEach(child => visit(child, inspect))
    }
    visit(tree, node => {
      if (node.type !== 'element' || !node.position || !/^h[1-6]$/.test(node.tagName ?? '') || node.properties?.id) return
      const base = 'heading-' + headingSlug(plainText(node))
      let index = counts.get(base) ?? 0
      let id = index ? `${base}-${index}` : base
      while (ids.has(id)) id = `${base}-${++index}`
      counts.set(base, index + 1)
      ids.add(id)
      node.properties = { ...node.properties, id }
    })
    visit(tree, ({ tagName, properties }) => {
      const href = properties?.href
      if (tagName !== 'a' || typeof href !== 'string' || !href.startsWith('#') || !properties) return
      try {
        const id = 'heading-' + decodeURIComponent(href.slice(1))
        if (ids.has(id)) properties.href = '#' + id
      } catch { /* Invalid URI fragments keep their original value. */ }
    })
  }
}

const TaskToggle = createContext<((checked: boolean) => void) | null>(null)
function TaskCheckbox({ checked }: { checked?: boolean }) {
  const toggle = useContext(TaskToggle)
  return <input type="checkbox" checked={Boolean(checked)} disabled={!toggle} aria-label={checked ? 'Mark task incomplete' : 'Complete task'}
    onChange={event => toggle?.(event.target.checked)} />
}

interface MarkdownProps {
  value: string
  onWiki?: (name: string) => void
  onTaskToggle?: (offset: number, checked: boolean, source: string) => void
  className?: string
  publicView?: boolean
}

const remarkPlugins = [remarkGfm, remarkMath, limitMarkdownTree, remarkWiki]
const rehypePlugins = [[rehypeSanitize, schema], headingAnchors, [rehypeKatex, { trust: false, maxExpand: 100, maxSize: 20 }]] satisfies Parameters<typeof ReactMarkdown>[0]['rehypePlugins']

class PreviewBoundary extends Component<{ source: string; children: ReactNode }, { source: string; failed: boolean }> {
  state = { source: this.props.source, failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  static getDerivedStateFromProps(props: { source: string }, state: { source: string }) {
    return props.source === state.source ? null : { source: props.source, failed: false }
  }
  render() {
    if (this.state.failed) return <p className="muted">This Markdown couldn’t be previewed. Its source is still available in the editor.</p>
    return this.props.children
  }
}

export const Markdown = memo(function Markdown({ value, onWiki, onTaskToggle, className = '', publicView = false }: MarkdownProps) {
  const components = useMemo<Components>(() => ({
    a: ({ href, children }) => href?.startsWith('#note=')
      ? publicView ? <span className="public-wiki">{children}</span> : <button type="button" className="wiki-link" onClick={() => {
        try { onWiki?.(decodeURIComponent(href.slice(6))) } catch { /* Malformed wiki links are inert. */ }
      }} disabled={!onWiki}>{children}</button>
      : href ? <a href={href} target={href.startsWith('#') ? undefined : '_blank'} rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
    img: ({ src, alt }) => {
      if (publicView && typeof src === 'string' && !src.startsWith('data:') && new URL(src, location.origin).origin === location.origin) return <span>{alt}</span>
      return <MarkdownImage key={String(src)} src={src} alt={alt} />
    },
    table: ({ node: _, ...props }) => <div className="markdown-table" role="region" aria-label="Markdown table" tabIndex={0}><table {...props} /></div>,
    pre: ({ node, children }) => {
      const code = node?.children.find(child => child.type === 'element' && child.tagName === 'code')
      if (!code || code.type !== 'element') return <pre>{children}</pre>
      const classNames = Array.isArray(code.properties.className) ? code.properties.className : []
      const info = classNames.find(value => typeof value === 'string' && value.startsWith('language-'))
      const language = typeof info === 'string' ? info.slice(9) : ''
      const source = code.children.flatMap(child => child.type === 'text' ? [child.value] : []).join('')
      return language.toLowerCase() === 'mermaid' ? <Mermaid key={source} source={source} /> : <CodeBlock source={source} info={language} />
    },
    li: ({ node, ...props }) => {
      const start = node?.position?.start.offset
      const marker = start !== undefined && !publicView && onTaskToggle
        ? /^(?:[-+*]|\d{1,9}[.)])[\t ]+(?=\[[ xX]\])/.exec(value.slice(start, start + 128))
        : null
      if (!marker || start === undefined || !onTaskToggle) return <li {...props} />
      return <li {...props}><TaskToggle.Provider value={checked => onTaskToggle(start + marker[0].length, checked, value)}>
        {props.children}
      </TaskToggle.Provider></li>
    },
    input: ({ type, checked }) => type === 'checkbox' ? <TaskCheckbox checked={checked} /> : null,
  }), [onWiki, onTaskToggle, publicView, value])
  if (value.length > 1_048_576) return <p className="muted">This document is too large to preview. Its Markdown source is still available.</p>
  return <div className={'markdown ' + className}><PreviewBoundary source={value}><ReactMarkdown
    skipHtml urlTransform={safeUrl} remarkPlugins={remarkPlugins}
    rehypePlugins={rehypePlugins}
    components={components}>{value}</ReactMarkdown></PreviewBoundary></div>
})
