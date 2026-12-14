import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { EditorState, Compartment, Transaction } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers, placeholder } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { searchKeymap } from '@codemirror/search'
import { tags } from '@lezer/highlight'
import { Columns2, FileCode2, BookOpen, SquarePen } from 'lucide-react'
import type { Mode } from './model'
import { applyMarkdown, floatingFormat, liveMarkdown } from './editor-tools'
import { liveBlocks } from './markdown-live'

export { Markdown, wikiTitles } from './MarkdownView'
import { Markdown } from './MarkdownView'

const highlighting = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--code-heading)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: [tags.link, tags.url, tags.keyword, tags.atom, tags.number, tags.bool], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.inserted, tags.regexp], color: 'var(--code-string)' },
  { tag: [tags.function(tags.variableName), tags.typeName, tags.tagName], color: 'var(--accent-strong)' },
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
        history(), markdown({ base: markdownLanguage, codeLanguages: languages, completeHTMLTags: false }), syntaxHighlighting(highlighting), editorTheme, EditorView.lineWrapping,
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
    view.current?.dispatch({ effects: configuration.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly), ...(numbered ? [lineNumbers()] : []), ...(live ? [liveMarkdown, liveBlocks] : [highlightActiveLine()]), ...(!readOnly ? [floatingFormat] : [])]) })
  }, [readOnly, numbered, live])
  useEffect(() => {
    const editor = view.current
    const previous = editor?.state.doc.toString()
    if (editor && previous !== undefined && previous !== value) {
      let from = 0
      let end = previous.length, replacementEnd = value.length
      while (from < end && from < replacementEnd && previous[from] === value[from]) from++
      while (end > from && replacementEnd > from && previous[end - 1] === value[replacementEnd - 1]) {
        end--
        replacementEnd--
      }
      updating.current = true
      editor.dispatch({ changes: { from, to: end, insert: value.slice(from, replacementEnd) }, annotations: Transaction.addToHistory.of(false) })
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
  const host = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const localEditor = useRef<EditorView>(null)
  const editor = editorRef ?? localEditor
  const wikiHandler = useRef(onWiki)
  wikiHandler.current = onWiki
  const openWiki = useCallback((name: string) => wikiHandler.current?.(name), [])
  const [scrollLinked, setScrollLinked] = useState(true)
  const [splitSource, setSplitSource] = useState(body)
  useEffect(() => {
    if (mode !== 'split') return
    const timer = window.setTimeout(() => setSplitSource(body), body.length > 40_000 ? 240 : 80)
    return () => window.clearTimeout(timer)
  }, [body, mode])

  useEffect(() => {
    const source = host.current?.querySelector<HTMLElement>('.cm-scroller')
    const reading = preview.current
    if (mode !== 'split' || !scrollLinked || !source || !reading) return
    const expected = new WeakMap<HTMLElement, number>()
    function sync(from: HTMLElement, to: HTMLElement) {
      const last = expected.get(from)
      expected.delete(from)
      if (last !== undefined && Math.abs(from.scrollTop - last) < 2) return
      const distance = from.scrollHeight - from.clientHeight
      if (distance <= 0) return
      const top = (from.scrollTop / distance) * (to.scrollHeight - to.clientHeight)
      if (Math.abs(to.scrollTop - top) < 2) return
      expected.set(to, top)
      to.scrollTop = top
    }
    const fromSource = () => sync(source, reading)
    const fromReading = () => sync(reading, source)
    source.addEventListener('scroll', fromSource, { passive: true })
    reading.addEventListener('scroll', fromReading, { passive: true })
    return () => {
      source.removeEventListener('scroll', fromSource)
      reading.removeEventListener('scroll', fromReading)
    }
  }, [mode, scrollLinked])

  const toggleTask = useCallback((offset: number, checked: boolean, expected: string) => {
    const view = editor.current
    if (!view || view.state.readOnly || view.state.doc.toString() !== expected) return
    if (/^\[[ xX]\]$/.test(view.state.doc.sliceString(offset, offset + 3))) {
      view.dispatch({ changes: { from: offset, to: offset + 3, insert: checked ? '[x]' : '[ ]' }, userEvent: 'input' })
    }
  }, [editor])

  return <div className={'editor-body mode-' + mode} ref={host}>
    {mode === 'split' && <label className="split-scroll-control"><input type="checkbox" checked={scrollLinked} onChange={event => setScrollLinked(event.target.checked)} /> Sync scrolling</label>}
    <div className="source-pane" hidden={mode === 'reading'}><SourceEditor value={body} onChange={onChange} readOnly={!onChange} numbered={mode === 'split'} live={mode === 'live'} editorRef={editor} /></div>
    {(mode === 'reading' || mode === 'split') && <div className="reading-pane" ref={preview}><Markdown value={mode === 'split' ? splitSource : body} onWiki={onWiki ? openWiki : undefined} onTaskToggle={onChange && mode === 'split' ? toggleTask : undefined} /></div>}
  </div>
}
