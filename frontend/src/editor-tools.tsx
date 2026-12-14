import { EditorSelection, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, showTooltip, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxTree } from '@codemirror/language'
import { Bold, CodeXml, Heading2, Image, Italic, Link2, List, ListChecks, ListOrdered, Quote, Strikethrough, Table2 } from 'lucide-react'

type Format = 'heading' | 'bold' | 'italic' | 'strike' | 'link' | 'bullet' | 'number' | 'task' | 'quote' | 'code' | 'table' | 'image'

export function applyMarkdown(view: EditorView, action: Format) {
  if (view.state.readOnly) return false
  const selection = view.state.selection.main
  const doc = view.state.doc
  const selected = doc.sliceString(selection.from, selection.to)
  const replace = (from: number, to: number, insert: string, start: number, end = start) => {
    view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.single(from + start, from + end), userEvent: 'input' })
    view.focus()
    return true
  }
  const wrappers = { bold: '**', italic: '*', strike: '~~' }
  if (action === 'bold' || action === 'italic' || action === 'strike') {
    const mark = wrappers[action]
    if (selected.startsWith(mark) && selected.endsWith(mark) && selected.length > mark.length * 2) {
      const plain = selected.slice(mark.length, -mark.length)
      return replace(selection.from, selection.to, plain, 0, plain.length)
    }
    return replace(selection.from, selection.to, mark + selected + mark, mark.length, mark.length + selected.length)
  }
  if (action === 'link' || action === 'image') {
    const label = selected || (action === 'image' ? 'Alt text' : 'Link text')
    const prefix = (action === 'image' ? '!' : '') + '[' + label + ']('
    return replace(selection.from, selection.to, prefix + 'https://example.com' + ')', prefix.length, prefix.length + 19)
  }
  const first = doc.lineAt(selection.from), last = doc.lineAt(selection.to > selection.from ? selection.to - 1 : selection.to)
  const block = doc.sliceString(first.from, last.to)
  if (action === 'code' || action === 'table') {
    const before = first.from === 0 || doc.line(first.number - 1).text.trim() === '' ? '' : '\n'
    const after = last.to === doc.length || doc.line(last.number + 1).text.trim() === '' ? '\n' : '\n\n'
    const content = action === 'code'
      ? '```\n' + block + '\n```'
      : (block.trim() ? block + '\n\n' : '') + '| Column 1 | Column 2 |\n| --- | --- |\n| Value | Value |'
    const cursor = action === 'code' ? before.length + 4 : before.length + (block.trim() ? block.length + 2 : 0) + 2
    return replace(first.from, last.to, before + content + after, cursor, action === 'table' ? cursor + 8 : cursor)
  }
  const markers = { heading: /^#{1,6}\s+/, bullet: /^[-*+]\s+/, number: /^\d+[.)]\s+/, task: /^[-*+]\s+\[[ xX]\]\s+/, quote: /^>\s?/ }
  const prefix = { heading: '## ', bullet: '- ', number: '1. ', task: '- [ ] ', quote: '> ' }[action]
  const lines = block.split('\n')
  const remove = lines.every(line => markers[action].test(line))
  const output = lines.map((line, index) => remove ? line.replace(markers[action], '') : (action === 'number' ? (index + 1) + '. ' : prefix) + line.replace(markers[action], '')).join('\n')
  const cursor = selection.empty ? output.length : 0
  return replace(first.from, last.to, output, cursor, output.length)
}

const formats = [[
  { id: 'heading', label: 'Heading', icon: Heading2 }, { id: 'bold', label: 'Bold', icon: Bold },
  { id: 'italic', label: 'Italic', icon: Italic }, { id: 'strike', label: 'Strikethrough', icon: Strikethrough },
], [
  { id: 'bullet', label: 'Bulleted list', icon: List },
  { id: 'number', label: 'Numbered list', icon: ListOrdered }, { id: 'task', label: 'Checklist', icon: ListChecks },
  { id: 'quote', label: 'Quote', icon: Quote },
], [
  { id: 'link', label: 'Insert link', icon: Link2 }, { id: 'code', label: 'Code block', icon: CodeXml },
  { id: 'table', label: 'Insert table', icon: Table2 }, { id: 'image', label: 'Insert image', icon: Image },
]] as const

export function FormatToolbar({ format }: { format: (action: Format) => void }) {
  return <div className="format-toolbar" role="group" aria-label="Markdown formatting">
    <div className="format-tools">{formats.map(group => <div className="format-group" key={group[0].id}>
      {group.map(({ id, label, icon: Icon }) => <button key={id} type="button" className="icon-btn" title={label} aria-label={label}
        onMouseDown={event => event.preventDefault()} onClick={() => format(id)}><Icon size={16} /></button>)}
    </div>)}</div>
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
  const active = new Set(selection.ranges.flatMap(range => [doc.lineAt(range.from).number, doc.lineAt(range.to).number]))
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({ from, to, enter(node) {
      const line = doc.lineAt(node.from)
      if (node.name === 'FencedCode') {
        let first = doc.lineAt(Math.max(from, node.from)).number
        const last = doc.lineAt(Math.min(to, node.to)).number
        for (; first <= last; first++) marks.push(Decoration.line({ class: 'cm-live-fenced' }).range(doc.line(first).from))
        return false
      }
      if (active.has(line.number)) return
      if (node.to > line.to || node.from === node.to) return
      const name = node.name
      const heading = /^ATXHeading([1-6])$/.exec(name)
      if (heading) marks.push(Decoration.mark({ class: Number(heading[1]) < 3 ? 'cm-live-heading' : 'cm-live-heading2' }).range(node.from, node.to))
      else if (name === 'InlineCode') marks.push(Decoration.mark({ class: 'cm-live-code' }).range(node.from, node.to))
      else if (name === 'TaskMarker') marks.push(Decoration.replace({ widget: new TaskBox(node.from, /[xX]/.test(doc.sliceString(node.from, node.to))) }).range(node.from, node.to))
      else if (hiddenMarks.has(name)) {
        let end = node.to
        if ((name === 'HeaderMark' || name === 'QuoteMark') && doc.sliceString(end, end + 1) === ' ') end++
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
