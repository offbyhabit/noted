import { openDB, type DBSchema } from 'idb'
import { ApiError, api } from './api'
import { recordKey, uid, type Data, type Entry, type Kind, type Live, type Mutation } from './model'

export type SyncStatus = 'Synced' | 'Saving locally' | 'Synchronizing' | 'Offline' | 'Conflict detected' | 'Synchronization failed'
interface Pending { mutation: Mutation; source: string; frozen?: boolean; resolved?: boolean }
export interface Conflict { local: Pending; remote: Entry; reason?: string }
interface State {
  device: string
  cursor: number
  records: Record<string, Entry>
  queue: Pending[]
  conflicts: Record<string, Conflict>
}
interface Cache extends DBSchema { workspace: { key: string; value: State } }
interface Feed { changes: { sequence: number; record: Entry }[]; cursor: number; more: boolean }
interface Result { status: 'applied' | 'conflict'; record: Entry }
const empty = (): State => ({ device: uid(), cursor: 0, records: {}, queue: [], conflicts: {} })
const keyOf = (m: Mutation) => recordKey(m.kind, m.recordId)
const retryable = (error: unknown) => !(error instanceof ApiError) || error.status === 429 || error.status >= 500

export function enqueue(state: State, mutation: Mutation, source: string) {
  const key = keyOf(mutation)
  const existing = state.queue.findLast(item => keyOf(item.mutation) === key)
  if (existing && existing.source === source && mutation.base <= existing.mutation.base + 1) {
    if (existing.frozen) state.queue.push({ mutation: { ...mutation, base: existing.mutation.base + 1 }, source })
    else existing.mutation = { ...mutation, base: existing.mutation.base }
  } else state.queue.push({ mutation, source })
}
export function accept(state: State, record: Entry) {
  const key = recordKey(record.kind, record.id)
  if (!state.records[key] || state.records[key].revision <= record.revision) state.records[key] = record
  const conflict = state.conflicts[key]
  if (conflict && conflict.remote.revision < record.revision) conflict.remote = record
}
export function project(state: State): Record<string, Entry> {
  const records = { ...state.records }
  for (const { mutation } of state.queue) {
    const key = keyOf(mutation)
    records[key] = {
      kind: mutation.kind, id: mutation.recordId, revision: mutation.base + 1,
      updatedAt: Date.now(), deleted: mutation.delete, data: mutation.data,
    } as Entry
  }
  return records
}

export class SyncClient {
  private db
  private source = uid()
  private state = empty()
  private records: Record<string, Entry> = {}
  private eventSource?: EventSource
  private channel?: BroadcastChannel
  private listeners = new Set<() => void>()
  private timer?: number
  private poll?: number
  private generation = 0
  private active = false
  private busy = false
  private writes = 0
  private delay = 1000
  private request?: AbortController
  private status: SyncStatus = 'Synchronizing'
  private ready = false
  private view = this.snapshot()
  constructor(public account: string, private expired: () => void) {
    this.db = openDB<Cache>('noted-account-' + account, 1, { upgrade: db => db.createObjectStore('workspace') })
  }
  private snapshot() {
    return { records: this.records, conflicts: this.state.conflicts, pending: this.state.queue.length, conflictDrafts: Object.fromEntries(Object.entries(this.state.conflicts).map(([key, conflict]) => [
      key, this.state.queue.findLast(item => keyOf(item.mutation) === key && item.source === conflict.local.source)?.mutation ?? conflict.local.mutation,
    ])), status: this.status, ready: this.ready }
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  getSnapshot = () => this.view
  private emit(status = this.status) {
    this.status = status
    this.view = this.snapshot()
    this.listeners.forEach(listener => listener())
  }
  private load(state: State) {
    this.state = state
    this.records = project(state)
    this.emit()
  }
  private async change(update: (state: State) => void, notify = true) {
    const db = await this.db
    const transaction = db.transaction('workspace', 'readwrite')
    const state = await transaction.store.get('state') ?? empty()
    update(state)
    await transaction.store.put(state, 'state')
    await transaction.done
    this.load(state)
    if (notify) this.channel?.postMessage('update')
  }
  private refresh = async () => {
    try {
      const state = await (await this.db).get('workspace', 'state')
      if (state && this.active) {
        this.load(state)
        if (state.queue.length) this.schedule(250)
      }
    } catch { this.emit('Synchronization failed') }
  }
  start() {
    const generation = ++this.generation
    this.active = true
    this.channel = new BroadcastChannel('noted-cache-' + this.account)
    this.channel.onmessage = this.refresh
    addEventListener('online', this.reconnect)
    addEventListener('offline', this.offline)
    this.poll = window.setInterval(() => this.schedule(0), 20_000)
    void this.change(() => {}, false).then(() => {
      if (generation !== this.generation) return
      this.ready = true
      this.emit(navigator.onLine ? 'Synchronizing' : 'Offline')
      this.reconnect()
    }).catch(() => { this.ready = true; this.emit('Synchronization failed') })
  }
  stop() {
    this.generation++
    this.active = false
    this.request?.abort()
    this.eventSource?.close()
    this.channel?.close()
    this.channel = undefined
    clearTimeout(this.timer)
    clearInterval(this.poll)
    removeEventListener('online', this.reconnect)
    removeEventListener('offline', this.offline)
  }
  private offline = () => { this.request?.abort(); this.emit('Offline') }
  private reconnect = () => {
    if (!this.active || !navigator.onLine) return
    this.eventSource?.close()
    this.eventSource = new EventSource('/api/v1/sync/events')
    this.eventSource.addEventListener('change', () => { if (this.delay === 1000) this.schedule(100) })
    this.schedule(0)
  }
  private schedule(ms: number) {
    if (!this.active || !navigator.onLine) return
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => void this.synchronize(), ms)
  }
  async save<K extends Kind>(kind: K, id: string, data: Data[K], base?: number) {
    await this.edit([{ id: uid(), kind, recordId: id, base: base ?? this.records[recordKey(kind, id)]?.revision ?? 0, data }])
  }
  async remove(kind: Kind, id: string) {
    await this.removeMany(kind, [{ id, revision: this.records[recordKey(kind, id)]?.revision ?? 0 }])
  }
  async removeMany(kind: Kind, records: Pick<Entry, 'id' | 'revision'>[]) {
    if (!records.length) return
    await this.edit(records.map(record => ({ id: uid(), kind, recordId: record.id, base: record.revision, delete: true })))
  }
  private async edit(mutations: Mutation[]) {
    this.writes++
    this.emit('Saving locally')
    try {
      await this.change(state => {
        for (const mutation of mutations) enqueue(state, mutation, this.source)
      })
      this.emit(this.writes > 1 ? 'Saving locally' : navigator.onLine ? 'Synchronizing' : 'Offline')
      if (this.delay === 1000) this.schedule(400)
    } catch (error) {
      this.emit('Synchronization failed')
      throw error
    } finally { this.writes-- }
  }
  async resolve(key: string, choice: 'remote' | 'local' | 'both') {
    await this.change(state => {
      const conflict = state.conflicts[key]
      if (!conflict) return
      const current = state.records[key]
      const queued = state.queue.filter(item => keyOf(item.mutation) === key && item.source === conflict.local.source)
      const latest = queued.at(-1)?.mutation ?? conflict.local.mutation
      if (choice === 'local' && current?.deleted) choice = 'both'
      state.queue = state.queue.filter(item => !queued.includes(item))
      delete state.conflicts[key]
      const other = state.queue.find(item => keyOf(item.mutation) === key)
      if (other) state.conflicts[key] = { local: other, remote: current ?? conflict.remote }
      if (choice === 'remote') return
      if (choice === 'both' && (!latest.data || latest.kind === 'settings')) return
      const data = latest.data && { ...latest.data }
      if (choice === 'both' && data && 'title' in data) data.title += ' (conflict copy)'
      const mutation: Mutation = {
        ...latest, id: uid(), recordId: choice === 'both' ? uid() : latest.recordId,
        base: choice === 'both' ? 0 : current?.revision ?? 0, data,
      }
      if (mutation.delete && mutation.base === 0) return
      if (other && choice === 'local') {
        state.queue.unshift({ mutation, source: this.source, frozen: true, resolved: true })
        return
      }
      enqueue(state, mutation, this.source)
    })
    this.schedule(0)
  }
  private async synchronize() {
    if (this.busy || !this.active || !navigator.onLine) return
    this.busy = true
    this.emit('Synchronizing')
    const controller = new AbortController()
    this.request = controller
    const deadline = window.setTimeout(() => controller.abort(), 25_000)
    const options = { account: this.account, signal: controller.signal }
    try {
      await this.refresh()
      const deferred = new Set<Kind>()
      const available = (item: Pending) => !deferred.has(item.mutation.kind) && (item.resolved || !this.state.conflicts[keyOf(item.mutation)])
      for (let count = 0; count < 80 && this.active; count++) {
        let pending: Pending | undefined
        await this.change(state => {
          pending = state.queue.find(item => !deferred.has(item.mutation.kind) && (item.resolved || !state.conflicts[keyOf(item.mutation)]))
          if (pending) pending.frozen = true
        }, false)
        if (!pending) break
        const mutation = (pending as Pending).mutation
        const key = keyOf(mutation)
        let result: Result
        let reason: string | undefined
        try {
          result = await api<Result>('/sync', { ...options, method: 'POST', body: { device: this.state.device, mutation } })
        } catch (error) {
          if (error instanceof ApiError && error.status === 503 && error.code === 'graph_sync_unavailable') {
            deferred.add(mutation.kind)
            continue
          }
          if (retryable(error) || !(error instanceof ApiError) || error.status === 401) throw error
          reason = error.message
          result = { status: 'conflict', record: this.state.records[key] ?? { kind: mutation.kind, id: mutation.recordId, revision: 0, updatedAt: 0 } }
        }
        await this.change(state => {
          const queued = state.queue.find(item => item.mutation.id === mutation.id)
          if (!queued) return
          if (!reason) accept(state, result.record)
          if (result.status === 'conflict') state.conflicts[key] = { local: queued, remote: result.record, reason }
          else {
            state.queue = state.queue.filter(item => item.mutation.id !== mutation.id)
            if (state.conflicts[key]) state.conflicts[key].remote = result.record
          }
        })
      }
      let more = true
      while (more && this.active) {
        const feed = await api<Feed>('/sync?' + new URLSearchParams({ device: this.state.device, cursor: String(this.state.cursor) }), options)
        await this.change(state => {
          for (const { record } of feed.changes) accept(state, record)
          state.cursor = Math.max(state.cursor, feed.cursor)
        })
        more = feed.more
      }
      this.delay = 1000
      const conflicts = Object.values(this.state.conflicts)
      const remaining = this.state.queue.some(available)
      const deferredChanges = this.state.queue.some(item => deferred.has(item.mutation.kind))
      this.emit(conflicts.length ? (conflicts.some(item => item.reason) ? 'Synchronization failed' : 'Conflict detected') : remaining ? 'Synchronizing' : deferredChanges ? 'Synchronization failed' : 'Synced')
      if (remaining) this.schedule(0)
    } catch (error) {
      if (!this.active) return
      if (error instanceof ApiError && error.status === 401) {
        this.stop()
        this.expired()
      } else if (!navigator.onLine) this.emit('Offline')
      else {
        this.emit('Synchronization failed')
        this.schedule(this.delay)
        this.delay = Math.min(this.delay * 2, 60_000)
      }
    } finally { clearTimeout(deadline); this.busy = false }
  }
  async clearLocal() {
    this.stop()
    const db = await this.db
    await db.clear('workspace')
    db.close()
  }
  async localExport() {
    const state = await (await this.db).get('workspace', 'state')
    return { account: this.account, records: state ? Object.values(project(state)) : [], pending: state?.queue ?? [], conflicts: state?.conflicts ?? {} }
  }
}
export function live<K extends Kind>(records: Record<string, Entry>, kind: K): Live<K>[] {
  return Object.values(records).filter(entry => entry.kind === kind && !entry.deleted && entry.data !== undefined) as Live<K>[]
}
