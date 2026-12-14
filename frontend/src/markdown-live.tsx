import { StateField, type EditorState, type Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { createRoot, type Root } from 'react-dom/client'
import { Markdown } from './MarkdownView'

const roots = new WeakMap<HTMLElement, Root>()

class MarkdownBlock extends WidgetType {
  constructor(readonly from: number, readonly source: string, readonly kind: 'table' | 'code') { super() }

  eq(other: MarkdownBlock) {
    return other.from === this.from && other.source === this.source && other.kind === this.kind
  }

  toDOM(view: EditorView) {
    const host = view.dom.ownerDocument.createElement('div')
    host.className = 'cm-markdown-block'
    const root = createRoot(host)
    roots.set(host, root)
    const edit = () => {
      const anchor = this.kind === 'code' ? view.state.doc.lineAt(this.from).to : this.from + 1
      view.dispatch({ selection: { anchor }, scrollIntoView: true })
      view.focus()
    }
    root.render(<div className="live-block-content">
      <button type="button" className="btn subtle small" aria-label={this.kind === 'table' ? 'Edit table source' : 'Edit code source'} onClick={edit}>Edit source</button>
      <Markdown value={this.source} />
    </div>)
    return host
  }

  destroy(dom: HTMLElement) {
    const root = roots.get(dom)
    roots.delete(dom)
    queueMicrotask(() => root?.unmount())
  }
}

function renderBlocks(state: EditorState) {
  const ranges: Range<Decoration>[] = []
  const cursor = syntaxTree(state).cursor()
  if (!cursor.firstChild()) return Decoration.none
  do {
    if (cursor.name !== 'Table' && cursor.name !== 'FencedCode') continue
    const { from, to } = cursor
    if (to - from > 65_536 || state.selection.ranges.some(range => range.from <= to && range.to >= from)) continue
    const start = state.doc.lineAt(from).from
    if (state.doc.sliceString(start, from).trim()) continue
    const last = state.doc.lineAt(to)
    if (state.doc.sliceString(to, last.to).trim()) continue
    const kind = cursor.name === 'Table' ? 'table' : 'code'
    ranges.push(Decoration.replace({ widget: new MarkdownBlock(from, state.doc.sliceString(start, last.to), kind), block: true }).range(start, last.to))
  } while (cursor.nextSibling())
  return Decoration.set(ranges)
}

export const liveBlocks = StateField.define({
  create: renderBlocks,
  update(value, transaction) {
    return transaction.docChanged || transaction.selection || syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
      ? renderBlocks(transaction.state)
      : value
  },
  provide: field => EditorView.decorations.from(field),
})
