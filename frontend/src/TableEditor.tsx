import { useRef, useState } from 'react'
import { Modal } from './ui'
import { createTable, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, spreadsheetCells, type Alignment, type ExistingTable, type TableData } from './markdown-table'

export function TableEditor({ table, onApply, close }: {
  table: ExistingTable | null
  onApply: (table: TableData) => boolean
  close: () => void
}) {
  const [data, setData] = useState<TableData>(table ?? createTable(2, 2))
  const [active, setActive] = useState([0, 0])
  const [message, setMessage] = useState('')
  const [rows, setRows] = useState(2)
  const [columns, setColumns] = useState(2)
  const grid = useRef<HTMLTableElement>(null)
  const [row, column] = active
  const tooLarge = data.rows.length > MAX_TABLE_ROWS || data.alignment.length > MAX_TABLE_COLUMNS

  function focusCell(nextRow: number, nextColumn: number) {
    requestAnimationFrame(() => grid.current?.querySelector<HTMLInputElement>(`input[data-cell="${nextRow}-${nextColumn}"]`)?.focus())
  }

  function grow(axis: 'row' | 'column', add: boolean) {
    const index = axis === 'row' ? row : column
    const target = index + Number(add)
    if (axis === 'row') {
      const updated = [...data.rows]
      updated.splice(target, add ? 0 : 1, ...(add ? [Array<string>(data.alignment.length).fill('')] : []))
      setData({ ...data, rows: updated })
      focusCell(Math.min(target, updated.length - 1), column)
    } else {
      const alignment = [...data.alignment]
      alignment.splice(target, add ? 0 : 1, ...(add ? ['default' as const] : []))
      setData({ rows: data.rows.map(value => {
        const updated = [...value]
        updated.splice(target, add ? 0 : 1, ...(add ? [''] : []))
        return updated
      }), alignment })
      focusCell(row, Math.min(target, alignment.length - 1))
    }
  }

  function paste(text: string, startRow: number, startColumn: number) {
    if (text.length > 1_048_576) {
      setMessage('The copied range is too large to paste into a Markdown table.')
      return
    }
    const values = spreadsheetCells(text)
    const width = Math.max(data.alignment.length, startColumn + values.reduce((max, value) => Math.max(max, value.length), 0))
    const height = Math.max(data.rows.length, startRow + values.length)
    if (width > MAX_TABLE_COLUMNS || height > MAX_TABLE_ROWS) {
      setMessage(`The pasted cells exceed ${MAX_TABLE_ROWS} rows or ${MAX_TABLE_COLUMNS} columns.`)
      return
    }
    setMessage('')
    setData({
      alignment: Array.from({ length: width }, (_, index) => data.alignment[index] ?? 'default'),
      rows: Array.from({ length: height }, (_, rowIndex) => Array.from({ length: width }, (_, columnIndex) =>
        values[rowIndex - startRow]?.[columnIndex - startColumn] ?? data.rows[rowIndex]?.[columnIndex] ?? '')),
    })
  }

  function input(value: string, rowIndex: number, columnIndex: number) {
    const label = rowIndex ? `Row ${rowIndex}, column ${columnIndex + 1}` : `Header ${columnIndex + 1}`
    return <input aria-label={label} data-cell={`${rowIndex}-${columnIndex}`} value={value}
      onFocus={() => setActive([rowIndex, columnIndex])}
      onChange={event => {
        const next = event.target.value
        setData(current => ({ ...current, rows: current.rows.map((cells, index) =>
          index === rowIndex ? cells.map((cell, cellIndex) => cellIndex === columnIndex ? next : cell) : cells) }))
      }}
      onPaste={event => {
        const text = event.clipboardData.getData('text/plain')
        if (!text.includes('\t') && !text.includes('\n')) return
        event.preventDefault()
        paste(text, rowIndex, columnIndex)
      }}
      onKeyDown={event => {
        const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
        const next = rowIndex + delta
        if (!delta || next < 0 || next >= data.rows.length) return
        event.preventDefault()
        focusCell(next, columnIndex)
      }} />
  }

  return <Modal title={table ? 'Edit Markdown table' : 'Insert Markdown table'} close={close} className={table ? 'table-editor' : 'insert-table'}>
    <form onSubmit={event => {
      event.preventDefault()
      if (tooLarge) return
      if (onApply(table ? data : createTable(columns, rows))) close()
      else setMessage('The Markdown changed while this dialog was open. Reopen the table to edit the latest version.')
    }}>
      {tooLarge ? <p role="status">This table is too large for the grid editor. Its cells can be edited in Source mode.</p> : table ? <>
        <div className="table-editor-controls">
          <button type="button" className="btn subtle small" disabled={data.rows.length >= MAX_TABLE_ROWS} onClick={() => grow('row', true)}>Add row</button>
          <button type="button" className="btn subtle small" disabled={row === 0} onClick={() => grow('row', false)}>Remove row</button>
          <button type="button" className="btn subtle small" disabled={data.alignment.length >= MAX_TABLE_COLUMNS} onClick={() => grow('column', true)}>Add column</button>
          <button type="button" className="btn subtle small" disabled={data.alignment.length === 1} onClick={() => grow('column', false)}>Remove column</button>
          <label>Column {column + 1} alignment
            <select value={data.alignment[column]} onChange={event => {
              const selected = event.target.value as Alignment
              setData(current => ({ ...current, alignment: current.alignment.map((value, index) => index === column ? selected : value) }))
            }}>
              <option value="default">Default</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
            </select>
          </label>
        </div>
        <div className="table-editor-scroll"><table ref={grid}>
          <thead><tr>{data.rows[0].map((value, index) => <th scope="col" key={index}>{input(value, 0, index)}</th>)}</tr></thead>
          <tbody>{data.rows.slice(1).map((cells, index) => <tr key={index}>{cells.map((value, cell) => <td key={cell}>{input(value, index + 1, cell)}</td>)}</tr>)}</tbody>
        </table></div>
        <p className="muted">Tab between cells or paste a range from a spreadsheet.</p>
      </> : <div className="table-size-fields">
        <label>Columns<input type="number" min={1} max={MAX_TABLE_COLUMNS} value={columns} onChange={event => setColumns(event.target.valueAsNumber || 1)} required /></label>
        <label>Body rows<input type="number" min={0} max={MAX_TABLE_ROWS - 1} value={rows} onChange={event => setRows(event.target.valueAsNumber || 0)} required /></label>
      </div>}
      {message && <p className="inline-error" role="alert">{message}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn subtle" onClick={close}>Cancel</button>
        {!tooLarge && <button type="submit" className="btn primary">{table ? 'Apply table' : 'Insert table'}</button>}
      </div>
    </form>
  </Modal>
}
