import type { KnowledgeGraph } from './knowledge'

export interface User { id: string; name: string; email: string; createdAt: number }
export interface Note { title: string; body: string; folderId: string; tagIds: string[]; favorite: boolean; state: 'active' | 'archived' | 'trash' }
export interface Folder { name: string; parentId: string }
export interface Tag { name: string }
export type NodeColor = 'mint' | 'blue' | 'sand' | 'rose' | 'slate'
export interface MapNode { id: string; label: string; color: NodeColor; noteId: string; x: number; y: number }
export interface MapEdge { id: string; source: string; target: string }
export interface MindMap { title: string; nodes: MapNode[]; edges: MapEdge[] }
export interface Appearance {
  theme: 'light' | 'dark' | 'system'; accent: 'fern' | 'ocean' | 'clay' | 'slate' | 'plum'
  sidebar: 'tinted' | 'neutral' | 'accent'; font: 'sans' | 'serif' | 'mono'; fontSize: number
  lineHeight: number; width: number; density: 'comfortable' | 'compact'; radius: number
  code: 'forest' | 'graphite' | 'paper'; canvas: 'dots' | 'lines' | 'plain'; motion: 'system' | 'reduced' | 'full'
}
export interface Data { notes: Note; folders: Folder; tags: Tag; mindmaps: MindMap; knowledgegraphs: KnowledgeGraph; settings: Appearance }
export type Kind = keyof Data
export type Entry<K extends Kind = Kind> = { [T in K]: { kind: T; id: string; revision: number; updatedAt: number; deleted?: boolean; data?: Data[T] } }[K]
export type Live<K extends Kind> = Entry<K> & { data: Data[K] }
export interface Mutation { id: string; kind: Kind; recordId: string; base: number; delete?: boolean; data?: Data[Kind] }
export type Mode = 'live' | 'source' | 'split' | 'reading'
export const defaults: Appearance = { theme: 'system', accent: 'ocean', sidebar: 'neutral', font: 'sans', fontSize: 16, lineHeight: 1.75, width: 880, density: 'comfortable', radius: 8, code: 'graphite', canvas: 'dots', motion: 'system' }
export const newNote = (title = 'Untitled note', body = '', folderId = ''): Note => ({ title, body, folderId, tagIds: [], favorite: false, state: 'active' })
export const recordKey = (kind: Kind, id: string) => kind + ':' + id
export const uid = () => crypto.randomUUID()
export function download(name: string, content: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
export const fileName = (name: string) => name.trim().replace(/[^\p{L}\p{N} ._-]/gu, '-').slice(0, 100) || 'untitled'

export function formatBytes(bytes: number) {
  const value = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
  if (bytes < 1024) return value.format(bytes) + ' B'
  if (bytes < 1048576) return value.format(bytes / 1024) + ' KiB'
  return value.format(bytes / 1048576) + ' MiB'
}
