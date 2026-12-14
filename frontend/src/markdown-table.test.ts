import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { existingTable, formatTable, spreadsheetCells } from './markdown-table'

describe('Markdown table editing', () => {
  it('keeps escaped pipes, empty cells, alignment, and surrounding quote syntax', () => {
    const doc = '> | Task | Output | Extra |\n> | :--- | :---: | ---: |\n> | `a\\|b` | | done |'
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.indexOf('Task') },
      extensions: [markdown({ base: markdownLanguage })],
    })
    const table = existingTable(state)
    if (!table) throw new Error('Expected a Markdown table')
    expect(table.rows).toEqual([['Task', 'Output', 'Extra'], ['`a\\|b`', '', 'done']])
    expect(table.alignment).toEqual(['left', 'center', 'right'])
    expect(table.continuation).toBe('> ')
    const reformatted = '> ' + formatTable(table, table.continuation)
    const result = existingTable(EditorState.create({
      doc: reformatted,
      selection: { anchor: 5 },
      extensions: [markdown({ base: markdownLanguage })],
    }))
    expect(result?.rows).toEqual(table.rows)
    expect(result?.alignment).toEqual(table.alignment)
  })

  it('parses spreadsheet quotes, tabs, and empty trailing cells', () => {
    expect(spreadsheetCells('name\t"quote ""me"""\t\r\n"split\nline"\t"one\ttwo"\t\r\n')).toEqual([
      ['name', 'quote "me"', ''],
      ['split\nline', 'one\ttwo', ''],
    ])
  })
})
