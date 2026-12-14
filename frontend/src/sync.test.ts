import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { accept, enqueue, project, SyncClient } from './sync'
import { newNote, type Entry, type Mutation } from './model'
function state() { return { device: 'test', cursor: 0, records: {}, queue: [], conflicts: {} } }
function edit(id: string, base: number, body: string): Mutation {
  return { id, base, kind: 'notes', recordId: 'note', data: newNote('Writing', body) }
}
describe('local synchronization state', () => {
  it('coalesces same-tab drafts and preserves an in-flight mutation', () => {
    const draft: Parameters<typeof enqueue>[0] = state()
    enqueue(draft, edit('a', 0, 'first'), 'tab-a')
    enqueue(draft, edit('b', 0, 'second'), 'tab-a')
    expect(draft.queue.map(entry => entry.mutation.id)).toEqual(['b'])
    draft.queue[0].frozen = true
    enqueue(draft, edit('c', 1, 'third'), 'tab-a')
    expect(draft.queue.map(entry => entry.mutation.id)).toEqual(['b', 'c'])
    expect(project(draft)['notes:note']).toMatchObject({ revision: 2, data: { body: 'third' } })
  })
  it('retains each tab’s distinct edit so the server can detect conflicts', () => {
    const draft: Parameters<typeof enqueue>[0] = state()
    enqueue(draft, edit('a', 0, 'first'), 'tab-a')
    enqueue(draft, edit('b', 0, 'second'), 'tab-b')
    expect(draft.queue.map(entry => entry.mutation.base)).toEqual([0, 0])
  })
  it('never regresses a tombstone when an older change arrives', () => {
    const draft: Parameters<typeof enqueue>[0] = state()
    const newer: Entry = { kind: 'notes', id: 'note', revision: 3, deleted: true, updatedAt: 4 }
    accept(draft, newer)
    accept(draft, { kind: 'notes', id: 'note', revision: 2, updatedAt: 5, data: newNote() })
    expect(project(draft)['notes:note']).toEqual(newer)
  })
  it('keeps unsent changes after reopening the cache and isolates separate accounts', async () => {
    const a = new SyncClient('test-account-a', () => {})
    await a.save('notes', 'note', newNote('Private', 'pending text'))
    const reopened = new SyncClient('test-account-a', () => {})
    const other = new SyncClient('test-account-b', () => {})
    expect(await reopened.localExport()).toMatchObject({ records: [{ data: { body: 'pending text' } }], pending: [{ mutation: { recordId: 'note' } }] })
    expect(await other.localExport()).toMatchObject({ records: [], pending: [] })
  })
})
