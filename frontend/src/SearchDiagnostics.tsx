import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api } from './api'

type IndexStats = {
  status: 'cold' | 'ready' | 'error' | 'limited'
  documents: number
  terms: number
  graphNodes: number
  vectors: number
  memoryBytes: number
  memoryLimitBytes: number
  queryLatencyMs: number
  queries: number
  cacheHitRate: number
  documentsPerSecond: number
  pendingChanges: number
  refreshFailures: number
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
function memory(bytes: number) {
  if (bytes === 0) return '0 B'
  return bytes < 1024 * 1024 ? number.format(bytes / 1024) + ' KiB' : number.format(bytes / (1024 * 1024)) + ' MiB'
}

export function SearchDiagnostics({ account }: { account: string }) {
  const [stats, setStats] = useState<IndexStats | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void api<IndexStats>('/search/diagnostics', { account, signal: controller.signal })
      .then(result => setStats(result))
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Search diagnostics could not be loaded.') })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [account, refresh])

  const metrics: [string, string][] = stats ? [
    ['Index status', { cold: 'Starting', ready: 'Ready', error: 'Unavailable', limited: 'Memory limit reached' }[stats.status]],
    ['Indexed notes', number.format(stats.documents)],
    ['Unique search terms', number.format(stats.terms)],
    ['Graph nodes', number.format(stats.graphNodes)],
    ['Embedding vectors', number.format(stats.vectors)],
    ['Estimated index memory', memory(stats.memoryBytes) + ' of ' + memory(stats.memoryLimitBytes)],
    ['Last query latency', stats.queries ? number.format(stats.queryLatencyMs) + ' ms' : 'No queries yet'],
    ['Query cache hit rate', stats.queries ? number.format(100 * stats.cacheHitRate) + '%' : 'No queries yet'],
    ['Last indexing rate', number.format(stats.documentsPerSecond) + ' notes/s'],
    ['Pending index changes', number.format(stats.pendingChanges)],
    ['Failed index refreshes', number.format(stats.refreshFailures)],
  ] : []

  return <section className="search-diagnostics" aria-labelledby="search-diagnostics-title" aria-busy={busy}>
    <header>
      <div><h2 id="search-diagnostics-title">Search diagnostics</h2><p className="muted">Server index and query activity for this workspace.</p></div>
      <button type="button" className="btn subtle small" disabled={busy} onClick={() => { setBusy(true); setError(''); setRefresh(value => value + 1) }}><RefreshCw size={14} /> Refresh</button>
    </header>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {busy && !stats && <p role="status" className="muted">Loading search diagnostics…</p>}
    {stats?.status === 'limited' && <p className="inline-error" role="status">The active notes exceed this workspace’s index budget. Your notes remain available in the explorer.</p>}
    {stats && <dl>{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
  </section>
}
