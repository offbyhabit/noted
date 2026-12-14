import { useState, type RefObject } from 'react'
import { isolateHistory } from '@codemirror/commands'
import { EditorSelection, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, showTooltip, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxTree } from '@codemirror/language'
import { Bold, Code, CodeXml, Heading2, Image, Italic, Link2, List, ListChecks, ListOrdered, Minus, Quote, Sigma, Strikethrough, Table2, Workflow } from 'lucide-react'

import { codeLanguages } from './markdown-code'
import { existingTable, formatTable, type ExistingTable, type TableData } from './markdown-table'
import { TableEditor } from './TableEditor'
import { Modal } from './ui'

type Format = 'heading' | 'bold' | 'italic' | 'strike' | 'link' | 'bullet' | 'number' | 'task' | 'quote' | 'inline-code' | 'code' | 'table' | 'image' | 'rule' | 'math' | 'diagram'

function replace(view: EditorView, from: number, to: number, insert: string, start: number, end = start) {
  view.dispatch({
    changes: { from, to, insert },
    selection: EditorSelection.single(from + start, from + end),
    userEvent: 'input.format',
    annotations: isolateHistory.of('full'),
  })
  view.focus()
  return true
}

function insertBlock(view: EditorView, from: number, to: number, content: string, start = 0, end = start) {
  const doc = view.state.doc
  const before = doc.sliceString(Math.max(0, from - 2), from)
  const after = doc.sliceString(to, Math.min(doc.length, to + 2))
  const prefix = from === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const suffix = to === doc.length ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  return replace(view, from, to, prefix + content + suffix, prefix.length + start, prefix.length + end)
}

export function applyMarkdown(view: EditorView, action: Format, option = '') {
  if (view.state.readOnly) return false
  const selection = view.state.selection.main
  const doc = view.state.doc
  const { from, to } = selection
  const selected = doc.sliceString(from, to)
  const wrappers = { bold: '**', italic: '*', strike: '~~' }
  if (action === 'bold' || action === 'italic' || action === 'strike') {
    const mark = wrappers[action]
    if (selected.startsWith(mark) && selected.endsWith(mark) && selected.length > mark.length * 2) {
      const plain = selected.slice(mark.length, -mark.length)
      return replace(view, from, to, plain, 0, plain.length)
    }
    if (!selection.empty && from >= mark.length && doc.sliceString(from - mark.length, from) === mark &&
        doc.sliceString(to, to + mark.length) === mark) {
      return replace(view, from - mark.length, to + mark.length, selected, 0, selected.length)
    }
    return replace(view, from, to, mark + selected + mark, mark.length, mark.length + selected.length)
  }
  if (action === 'link' || action === 'image') {
    const label = (selected || (action === 'image' ? 'Alt text' : 'Link text')).replace(/[\[\]]/g, '\\$&')
    const prefix = (action === 'image' ? '!' : '') + '[' + label + ']('
    const url = 'https://example.com'
    return replace(view, from, to, prefix + url + ')', prefix.length, prefix.length + url.length)
  }
  if (action === 'inline-code' || action === 'code' || action === 'diagram') {
    const width = (selected.match(/\x60+/g) ?? []).reduce((size, run) => Math.max(size, run.length + 1), 1)
    const mark = '\x60'.repeat(action === 'inline-code' ? width : Math.max(3, width))
    if (action === 'inline-code') {
      const pad = /^\x60|\x60$|^ .* $/.test(selected) ? ' ' : ''
      const start = mark.length + pad.length
      return replace(view, from, to, mark + pad + selected + pad + mark, start, start + selected.length)
    }
    const prefix = mark + (action === 'diagram' ? 'mermaid' : option) + '\n'
    const content = selected || (action === 'diagram' ? 'flowchart LR\n  A[Start] --> B[Next step]' : '')
    return insertBlock(view, from, to, prefix + content + '\n' + mark, prefix.length, prefix.length + content.length)
  }
  if (action === 'math') {
    if (selected.includes('\n')) return insertBlock(view, from, to, '$$\n' + selected + '\n$$', 3, 3 + selected.length)
    return replace(view, from, to, '$' + selected + '$', 1, 1 + selected.length)
  }
  if (action === 'rule') return insertBlock(view, to, to, '---', 3)
  if (action === 'table') return false

  const first = doc.lineAt(from), last = doc.lineAt(to > from ? to - 1 : to)
  const lines = doc.sliceString(first.from, last.to).split('\n')
  const heading = /^[1-6]$/.test(option) ? Number(option) : 2
  const markers = {
    heading: /^( {0,3})#{1,6}[\t ]+/,
    bullet: /^([\t ]*)[-*+][\t ]+/,
    number: /^([\t ]*)\d+[.)][\t ]+/,
    task: /^([\t ]*)[-*+][\t ]+(?:\[[ xX]\][\t ]+)?/,
    quote: /^( {0,3})>[\t ]?/,
  }
  const prefixes = { heading: '#'.repeat(heading) + ' ', bullet: '- ', number: '1. ', task: '- [ ] ', quote: '> ' }
  const remove = lines.every(line => action === 'heading'
    ? line.trimStart().startsWith(prefixes.heading)
    : action === 'task' ? /^[\t ]*[-+*] \[[ xX]\] /.test(line) : markers[action].test(line))
  const content = lines.map((line, index) => {
    if (lines.length > 1 && !line.trim()) return line
    const marker = markers[action].exec(line)
    const indent = marker?.[1] ?? (/^[\t ]*/.exec(line)?.[0] ?? '')
    const prefix = action === 'number' ? (index + 1) + '. ' : prefixes[action]
    return indent + (remove ? '' : prefix) + line.slice(marker?.[0].length ?? indent.length)
  }).join('\n')
  return replace(view, first.from, last.to, content, selection.empty ? content.length : 0, content.length)
}

function applyTable(view: EditorView, data: TableData, table: ExistingTable | null) {
  if (view.state.readOnly) return false
  if (table) {
    if (view.state.doc.sliceString(table.from, table.to) !== table.source) return false
    return replace(view, table.from, table.to, formatTable(data, table.continuation), 2)
  }
  const position = view.state.selection.main.to
  return insertBlock(view, position, position, formatTable(data), 2, 2 + data.rows[0][0].length)
}

const formats = [[
  { id: 'heading', label: 'Heading', icon: Heading2 }, { id: 'bold', label: 'Bold', icon: Bold },
  { id: 'italic', label: 'Italic', icon: Italic }, { id: 'strike', label: 'Strikethrough', icon: Strikethrough },
], [
  { id: 'bullet', label: 'Bulleted list', icon: List },
  { id: 'number', label: 'Numbered list', icon: ListOrdered }, { id: 'task', label: 'Checklist', icon: ListChecks },
  { id: 'quote', label: 'Quote', icon: Quote },
], [
  { id: 'link', label: 'Insert link', icon: Link2 }, { id: 'inline-code', label: 'Inline code', icon: Code }, { id: 'code', label: 'Code block', icon: CodeXml },
  { id: 'table', label: 'Insert table', icon: Table2 }, { id: 'image', label: 'Insert image', icon: Image },
], [
  { id: 'rule', label: 'Horizontal rule', icon: Minus }, { id: 'math', label: 'Insert math', icon: Sigma }, { id: 'diagram', label: 'Mermaid diagram', icon: Workflow },
]] as const

export function FormatToolbar({ editor }: { editor: RefObject<EditorView | null> }) {
  const [dialog, setDialog] = useState<'table' | 'code' | 'heading' | null>(null)
  const [table, setTable] = useState<ExistingTable | null>(null)
  const [language, setLanguage] = useState('')
  const [heading, setHeading] = useState('2')
  const close = () => setDialog(null)

  function format(action: Format) {
    const view = editor.current
    if (!view || view.state.readOnly) return
    if (action === 'table') {
      setTable(existingTable(view.state))
      setDialog(action)
    } else if (action === 'code' || action === 'heading') setDialog(action)
    else applyMarkdown(view, action)
  }

  function finish(apply: boolean) {
    if (!apply) return
    close()
    requestAnimationFrame(() => editor.current?.focus())
  }

  return <div className="format-toolbar" role="group" aria-label="Markdown formatting">
    <div className="format-tools">{formats.map(group => <div className="format-group" key={group[0].id}>
      {group.map(({ id, label, icon: Icon }) => <button key={id} type="button" className="icon-btn" title={label} aria-label={label}
        onMouseDown={event => event.preventDefault()} onClick={() => format(id)}><Icon size={16} /></button>)}
    </div>)}</div>
    {dialog === 'table' && <TableEditor table={table} close={close} onApply={data => {
      const applied = Boolean(editor.current && applyTable(editor.current, data, table))
      finish(applied)
      return applied
    }} />}
    {dialog === 'code' && <Modal title="Insert code block" close={close}>
      <form onSubmit={event => {
        event.preventDefault()
        finish(Boolean(editor.current && applyMarkdown(editor.current, 'code', language)))
      }}>
        <label>Language<select value={language} onChange={event => setLanguage(event.target.value)}>
          <option value="">Plain text</option>
          {codeLanguages.map(([value, label]) => <option value={value === 'shellscript' ? 'bash' : value} key={value}>{label}</option>)}
        </select></label>
        <div className="dialog-actions"><button type="button" className="btn subtle" onClick={close}>Cancel</button><button className="btn primary">Insert code block</button></div>
      </form>
    </Modal>}
    {dialog === 'heading' && <Modal title="Apply heading" close={close}>
      <form onSubmit={event => {
        event.preventDefault()
        finish(Boolean(editor.current && applyMarkdown(editor.current, 'heading', heading)))
      }}>
        <label>Heading level<select value={heading} onChange={event => setHeading(event.target.value)}>
          {[1, 2, 3, 4, 5, 6].map(level => <option key={level} value={level}>Heading {level}</option>)}
        </select></label>
        <div className="dialog-actions"><button type="button" className="btn subtle" onClick={close}>Cancel</button><button className="btn primary">Apply heading</button></div>
      </form>
    </Modal>}
  </div>
}

export const floatingFormat = showTooltip.compute(['selection'], state => {
  const from = state.selection.main.from
  if (state.readOnly || state.selection.main.empty || state.doc.lineAt(from).number !== state.doc.lineAt(state.selection.main.to).number) return null
  return {
    pos: from, end: state.selection.main.to, above: true, strictSide: false,
    create(view) {
      const menu = document.createElement('div')
      menu.className = 'cm-format-menu'
      menu.setAttribute('role', 'group')
      menu.setAttribute('aria-label', 'Format selection')
      for (const [action, text, label] of [['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['link', '↗', 'Insert link']] as const) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = text
        button.title = label
        button.setAttribute('aria-label', label + ' selection')
        button.addEventListener('mousedown', event => event.preventDefault())
        button.addEventListener('click', () => applyMarkdown(view, action))
        menu.append(button)
      }
      return { dom: menu }
    },
  }
})

class TaskBox extends WidgetType {
  constructor(readonly from: number, readonly checked: boolean) { super() }
  eq(other: TaskBox) { return this.from === other.from && this.checked === other.checked }
  toDOM(view: EditorView) {
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.className = 'cm-task-checkbox'
    input.checked = this.checked
    input.disabled = view.state.readOnly
    input.setAttribute('aria-label', this.checked ? 'Mark task incomplete' : 'Complete task')
    input.addEventListener('mousedown', event => event.stopPropagation())
    input.addEventListener('change', () => {
      const marker = view.state.doc.sliceString(this.from, this.from + 3)
      if (/^\[[ xX]\]$/.test(marker)) view.dispatch({ changes: { from: this.from, to: this.from + 3, insert: input.checked ? '[x]' : '[ ]' }, userEvent: 'input' })
    })
    return input
  }
}

const hiddenMarks = new Set(['HeaderMark', 'EmphasisMark', 'StrikethroughMark', 'CodeMark', 'QuoteMark'])
function decorate(view: EditorView): DecorationSet {
  const marks: Range<Decoration>[] = []
  const { doc, selection } = view.state
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({ from, to, enter(node) {
      const line = doc.lineAt(node.from)
      if (node.name === 'FencedCode') {
        let first = doc.lineAt(Math.max(from, node.from)).number
        const last = doc.lineAt(Math.min(to, node.to)).number
        for (; first <= last; first++) marks.push(Decoration.line({ class: 'cm-live-fenced' }).range(doc.line(first).from))
        return false
      }
      if (selection.ranges.some(range => range.from <= line.to && range.to >= line.from)) return
      if (node.to > line.to || node.from === node.to) return
      const name = node.name
      const heading = /^ATXHeading([1-6])$/.exec(name)
      if (heading) marks.push(Decoration.mark({ class: Number(heading[1]) < 3 ? 'cm-live-heading' : 'cm-live-heading2' }).range(node.from, node.to))
      else if (name === 'InlineCode') marks.push(Decoration.mark({ class: 'cm-live-code' }).range(node.from, node.to))
      else if (name === 'TaskMarker') marks.push(Decoration.replace({ widget: new TaskBox(node.from, /[xX]/.test(doc.sliceString(node.from, node.to))) }).range(node.from, node.to))
      else if (hiddenMarks.has(name)) {
        let end = node.to
        if ((name === 'HeaderMark' || name === 'QuoteMark') && doc.sliceString(end, end + 1) === ' ') end++
        if (name === 'QuoteMark') marks.push(Decoration.line({ class: 'cm-live-quote' }).range(line.from))
        marks.push(Decoration.replace({}).range(node.from, end))
      } else if (name === 'Link') {
        const source = doc.sliceString(node.from, node.to)
        const link = /^\[([^\[\]]+)\]\([^\s]+\)$/.exec(source)
        if (link) {
          const labelEnd = node.from + 1 + link[1].length
          marks.push(Decoration.replace({}).range(node.from, node.from + 1))
          marks.push(Decoration.mark({ class: 'cm-live-link' }).range(node.from + 1, labelEnd))
          marks.push(Decoration.replace({}).range(labelEnd, node.to))
          return false
        }
      }
    } })
  }
  return Decoration.set(marks, true)
}

export const liveMarkdown: Extension = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = decorate(view) }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = decorate(update.view)
  }
}, { decorations: plugin => plugin.decorations })

export function documentHeadings(body: string) {
  const headings: { title: string; level: number; position: number }[] = []
  markdownLanguage.parser.parse(body).iterate({ enter(node) {
    const match = /^(ATX|Setext)Heading([1-6])$/.exec(node.name)
    if (!match) return
    const raw = body.slice(node.from, node.to)
    const title = match[1] === 'ATX' ? raw.replace(/^#{1,6}\s*/, '').replace(/\s+#+\s*$/, '') : raw.split('\n').slice(0, -1).join(' ')
    headings.push({ title, level: Number(match[2]), position: node.from })
  } })
  return headings
}
