import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

export type Alignment = 'default' | 'left' | 'center' | 'right'

export interface TableData {
  rows: string[][]
  alignment: Alignment[]
}

export interface ExistingTable extends TableData {
  from: number
  to: number
  source: string
  continuation: string
}

export const MAX_TABLE_COLUMNS = 16
export const MAX_TABLE_ROWS = 80

function rowCells(row: string) {
  const cells: string[] = []
  let start = 0
  let escapes = 0
  for (let index = 0; index < row.length; index++) {
    const char = row[index]
    if (char === '|' && escapes % 2 === 0) {
      cells.push(row.slice(start, index).trim())
      start = index + 1
    }
    escapes = char === '\\' ? escapes + 1 : 0
  }
  cells.push(row.slice(start).trim())
  if (row.trimStart().startsWith('|')) cells.shift()
  if (row.slice(start).trim() === '' && start > 0) cells.pop()
  return cells
}

function cellMarkdown(input: string) {
  const text = input.trim().replace(/[\r\n]+/g, ' ')
  let escapes = 0
  let output = ''
  for (const char of text) {
    if (char === '|' && escapes % 2 === 0) output += '\\'
    output += char
    escapes = char === '\\' ? escapes + 1 : 0
  }
  return output
}

export function existingTable(state: EditorState): ExistingTable | null {
  const { from } = state.selection.main
  let node = syntaxTree(state).resolve(from, 1)
  while (node.parent && node.name !== 'Table') node = node.parent
  if (node.name !== 'Table') return null
  const header = node.getChild('TableHeader')
  const delimiter = node.getChild('TableDelimiter')
  if (!header || !delimiter) return null
  const cells = (row: { from: number; to: number }) => rowCells(state.doc.sliceString(row.from, row.to))
  const headings = cells(header)
  const alignment = cells(delimiter).map(marker => {
    if (marker.startsWith(':') && marker.endsWith(':')) return 'center'
    if (marker.startsWith(':')) return 'left'
    return marker.endsWith(':') ? 'right' : 'default'
  })
  const rows = node.getChildren('TableRow').map(row => {
    const values = cells(row)
    return headings.map((_, index) => values[index] ?? '')
  })
  return {
    from: node.from,
    to: node.to,
    source: state.doc.sliceString(node.from, node.to),
    continuation: state.doc.sliceString(state.doc.lineAt(delimiter.from).from, delimiter.from),
    alignment,
    rows: [headings, ...rows],
  }
}

export function createTable(columns: number, bodyRows: number): TableData {
  const header = Array.from({ length: columns }, (_, index) => 'Column ' + (index + 1))
  const rows = [header, ...Array.from({ length: bodyRows }, () => Array<string>(columns).fill(''))]
  return { rows, alignment: Array<Alignment>(columns).fill('default') }
}

export function formatTable(table: TableData, continuation = '') {
  const rows = table.rows.map(row => row.map(cellMarkdown))
  const widths = table.alignment.map((align, column) => {
    const minimum = align === 'center' ? 5 : align === 'default' ? 3 : 4
    return Math.min(80, rows.reduce((width, row) => Math.max(width, Array.from(row[column] ?? '').length), minimum))
  })
  const delimiter = table.alignment.map((align, column) => {
    const left = align === 'left' || align === 'center' ? ':' : ''
    const right = align === 'right' || align === 'center' ? ':' : ''
    return left + '-'.repeat(widths[column] - left.length - right.length) + right
  })
  const line = (row: string[]) => '| ' + row.map((cell, index) => cell + ' '.repeat(Math.max(0, widths[index] - Array.from(cell).length))).join(' | ') + ' |'
  return [line(rows[0]), line(delimiter), ...rows.slice(1).map(line)].join('\n' + continuation)
}

export function spreadsheetCells(value: string) {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  const text = value.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[index + 1] === '"') {
        cell += '"'
        index++
      } else quoted = false
    } else if (char === '"' && cell === '') quoted = true
    else if (char === '\t' || char === '\n') {
      rows.at(-1)?.push(cell)
      cell = ''
      if (char === '\n') rows.push([])
    } else cell += char
  }
  rows.at(-1)?.push(cell)
  return rows
}
