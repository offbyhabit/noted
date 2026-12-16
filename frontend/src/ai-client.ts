import { ApiError } from './api'
import type { Live } from './model'

export type Scope = { graphIds?: string[]; noteIds?: string[]; folderIds?: string[]; tagId?: string }
export type RetrievalConfig = {
  mode?: 'hybrid' | 'lexical' | 'semantic'; maxLexical?: number; maxSemantic?: number; topK?: number;
  lexicalWeight?: number; semanticWeight?: number; graphDepth?: number; relationshipTypes?: string[];
  maxVisitedNodes?: number; maxTraversedEdges?: number; minSimilarity?: number; minScore?: number; contextTokens?: number
}
export type Selection = { providerId?: string; model?: string; useKnowledge: boolean; scope: Scope; config: RetrievalConfig }
export type Options = { graphs: Live<'knowledgegraphs'>[]; notes: Live<'notes'>[]; folders: Live<'folders'>[]; tags: Live<'tags'>[] }
export type Ref = { kind: 'graph' | 'node' | 'note'; id: string; graphId?: string }
export type Path = { seed: Ref; graphId: string; graphRevision: number; steps: Step[]; linkedNodeId?: string }
export type Step = { id: string; from: string; to: string; type: string; label?: string }
export type Source = Ref & {
  revision: number; title: string; markdown: string; chunkId?: string; headings?: string[]; byteStart: number; byteEnd: number;
  truncated?: boolean; score: number; exact?: boolean; lexicalRank?: number; semanticRank?: number; similarity?: number; path?: Path
}
export type Context = {
  sources: Source[];
  diagnostics: {
    mode: string; semanticStatus: string; graphIds: string[] | null; graphScopeLimited: boolean; lexicalCandidates: number;
    semanticChunks: number; graphSeeds: number; visitedNodes: number; scannedEdges: number; cycle: boolean;
    staleCandidates: number; estimatedContextTokens: number; contextTokenBudget: number; contextBytes: number; contextLimited: boolean;
    traversalLimited: boolean; durationMs: number; semanticMs: number;
  }
}
export type Preview = { context: Context; prompt: { role: string; content: string }[]; query?: string; model?: string; modelContext?: number; reservedOutput?: number }
export type Report = { model: string; inferenceMs: number; usage?: { promptTokens: number; outputTokens: number } }
export type Message = { id: string; role: 'user' | 'assistant'; state: 'streaming' | 'complete' | 'stopped' | 'failed'; text: string; model?: string; context?: Context; inferenceMs: number; error?: string; createdAt: number }
export type Conversation = { id: string; title: string; selection: Selection; updatedAt: number; createdAt: number }
export type Detail = Conversation & { messages: Message[] }
export type ModelOption = { id: string; name: string; capability: string; contextWindow?: number }
export type ProviderOption = { id: string; name: string; chatModel: string; embeddingModel: string }
export const defaultSelection: Selection = { useKnowledge: true, scope: {}, config: {} }
export const formatTime = (ms: number) => ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`
export const sourceKey = (source: Ref) => `${source.kind}/${source.graphId ?? ''}/${source.id}`
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.'

export async function streamAI(path: string, account: string, data: unknown, signal: AbortSignal, event: (name: string, data: unknown) => void) {
  const response = await fetch('/api/v1' + path, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json', 'X-Noted-Request': '1', 'X-Noted-Account': account }, body: JSON.stringify(data),
  })
  if (!response.ok) {
    const entry = await response.json().catch(() => ({}))
    throw new ApiError(response.status, entry.error || 'The local AI request failed.')
  }
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error('The server did not return an event stream.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let complete = false
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      buffer += next.value
      if (buffer.length > 2 * 1024 * 1024) throw new Error('The response exceeded its size limit.')
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const lines = buffer.slice(0, boundary).split('\n')
        buffer = buffer.slice(boundary + 2)
        const name = lines.find(line => line.startsWith('event: '))?.slice(7)
        const payload = lines.filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
        if (name && payload) {
          const value = JSON.parse(payload)
          if (name === 'error') throw new Error(value.error || 'The local AI request failed.')
          event(name, value)
          complete ||= name === 'done'
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
    if (!complete) throw new Error('The connection closed before generation finished.')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
