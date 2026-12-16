import { uid, type MindMap } from './model'

export const nodeTypes = {
  concept: 'Concept', knowledge: 'Knowledge', document: 'Document', definition: 'Definition',
  reference: 'Reference', instruction: 'Instruction', entity: 'Entity', example: 'Example', custom: 'Custom',
} as const
export const relationshipTypes = {
  related: 'Related to', depends: 'Depends on', contains: 'Contains', explains: 'Explains',
  references: 'References', contradicts: 'Contradicts', extends: 'Extends', requires: 'Requires', custom: 'Custom',
} as const
export type KnowledgeType = keyof typeof nodeTypes
export type RelationshipType = keyof typeof relationshipTypes

export type KnowledgeNode = {
  id: string; type: KnowledgeType; title: string; description: string; markdown: string; instructions: string
  noteIds: string[]; tagIds: string[]; metadata: Record<string, string>; group: string
  x: number; y: number
}
export type Relationship = {
  id: string; source: string; target: string; type: RelationshipType; label: string; bidirectional: boolean
}
export type KnowledgeGraph = {
  title: string; description: string; nodes: KnowledgeNode[]; relationships: Relationship[]
  config: { layout: 'horizontal' | 'vertical'; cluster: boolean }
  viewport: { x: number; y: number; zoom: number }
}

export const graphLimit = { nodes: 300, relationships: 900, bytes: 512 * 1024 } as const
function graphTitle(title: string) {
  const encoder = new TextEncoder()
  let result = title.trim()
  while (encoder.encode(result).length > 240) result = result.slice(0, -1)
  return result || 'Untitled knowledge graph'
}
export function emptyGraph(title = 'Untitled knowledge graph'): KnowledgeGraph {
  return { title: graphTitle(title), description: '', nodes: [], relationships: [],
    config: { layout: 'horizontal', cluster: false }, viewport: { x: 0, y: 0, zoom: 1 } }
}
export function newKnowledgeNode(x: number, y: number, title = 'Untitled concept'): KnowledgeNode {
  return { id: uid(), type: 'concept', title, description: '', markdown: '', instructions: '',
    noteIds: [], tagIds: [], metadata: {}, group: '', x, y }
}
export function newRelationship(source: string, target: string): Relationship {
  return { id: uid(), source, target, type: 'related', label: '', bidirectional: false }
}

export function copyGraph(graph: KnowledgeGraph, title: string): KnowledgeGraph {
  const identifiers = new Map(graph.nodes.map(node => [node.id, uid()]))
  return {
    ...graph, title: graphTitle(title),
    nodes: graph.nodes.map(node => ({ ...node, id: identifiers.get(node.id)! })),
    relationships: graph.relationships.map(edge => ({
      ...edge, id: uid(), source: identifiers.get(edge.source)!, target: identifiers.get(edge.target)!,
    })),
  }
}

export function fromMindMap(map: MindMap, noteIds: Set<string>): KnowledgeGraph {
  return copyGraph({
    ...emptyGraph(map.title),
    nodes: map.nodes.map(node => ({
      ...newKnowledgeNode(node.x, node.y, node.label || 'Untitled concept'), id: node.id,
      noteIds: noteIds.has(node.noteId) ? [node.noteId] : [],
    })),
    relationships: map.edges.map(edge => ({ ...newRelationship(edge.source, edge.target), id: edge.id })),
  }, map.title)
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && !value.includes('\0') && new TextEncoder().encode(value).length <= limit
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(value)
const coord = (value: unknown): value is number => typeof value === 'number' && Math.abs(value) <= 1_000_000
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 32 && value.every(uuid) && new Set(value).size === value.length
const metadata = (value: unknown): value is Record<string, string> => record(value) && Object.keys(value).length <= 24
  && Object.entries(value).every(([key, value]) => key.trim() && text(key, 80) && text(value, 1000))

function parseNode(value: unknown): KnowledgeNode {
  if (!record(value) || !uuid(value.id) || typeof value.type !== 'string' || !Object.hasOwn(nodeTypes, value.type)
    || !text(value.title, 200) || !value.title.trim() || !text(value.description, 4000) || !text(value.markdown, 64 * 1024)
    || !text(value.instructions, 8000) || !ids(value.noteIds) || !ids(value.tagIds) || !metadata(value.metadata)
    || !text(value.group, 80) || !coord(value.x) || !coord(value.y)) throw new Error('A graph node has invalid fields.')
  return { id: value.id, type: value.type as KnowledgeType, title: value.title, description: value.description,
    markdown: value.markdown, instructions: value.instructions, noteIds: value.noteIds, tagIds: value.tagIds,
    metadata: value.metadata, group: value.group, x: value.x, y: value.y }
}

function parseRelationship(value: unknown, nodes: Set<string>): Relationship {
  if (!record(value) || !uuid(value.id) || !uuid(value.source) || !uuid(value.target) || value.source === value.target
    || !nodes.has(value.source) || !nodes.has(value.target) || typeof value.type !== 'string' || !Object.hasOwn(relationshipTypes, value.type)
    || !text(value.label, 160) || value.type === 'custom' && !value.label.trim() || typeof value.bidirectional !== 'boolean')
    throw new Error('A relationship has an invalid type or endpoint.')
  return { id: value.id, source: value.source, target: value.target, type: value.type as RelationshipType,
    label: value.label, bidirectional: value.bidirectional }
}

export async function importGraph(file: File, notes: Set<string>, tags: Set<string>) {
  if (file.size > 2 * graphLimit.bytes) throw new Error('Choose a knowledge graph JSON file smaller than 1 MiB.')
  const value: unknown = JSON.parse(await file.text())
  if (!record(value) || value.format !== 'noted-knowledge-graph' || value.version !== 1 || !record(value.graph))
    throw new Error('Choose a JSON file exported from a noted. knowledge graph.')
  const graph = value.graph
  if (!text(graph.title, 240) || !graph.title.trim() || !text(graph.description, 4000)
    || !Array.isArray(graph.nodes) || graph.nodes.length > graphLimit.nodes
    || !Array.isArray(graph.relationships) || graph.relationships.length > graphLimit.relationships)
    throw new Error('This knowledge graph exceeds the import limits.')
  const nodes = graph.nodes.map(parseNode)
  const known = new Set(nodes.map(node => node.id))
  if (known.size !== nodes.length) throw new Error('Node identifiers must be unique within the graph.')
  const relationships = graph.relationships.map(edge => parseRelationship(edge, known))
  if (new Set(relationships.map(edge => edge.id)).size !== relationships.length) throw new Error('Relationship identifiers must be unique.')
  const imported = { ...emptyGraph(graph.title), description: graph.description, nodes, relationships }
  if (record(graph.config) && (graph.config.layout === 'horizontal' || graph.config.layout === 'vertical') && typeof graph.config.cluster === 'boolean') {
    imported.config = { layout: graph.config.layout, cluster: graph.config.cluster }
  }
  if (record(graph.viewport) && coord(graph.viewport.x) && coord(graph.viewport.y) &&
    typeof graph.viewport.zoom === 'number' && graph.viewport.zoom >= .15 && graph.viewport.zoom <= 4) {
    imported.viewport = { x: graph.viewport.x, y: graph.viewport.y, zoom: graph.viewport.zoom }
  }
  let unresolved = 0
  imported.nodes = nodes.map(node => {
    const noteIds = node.noteIds.filter(id => notes.has(id))
    const tagIds = node.tagIds.filter(id => tags.has(id))
    unresolved += node.noteIds.length + node.tagIds.length - noteIds.length - tagIds.length
    return { ...node, noteIds, tagIds }
  })
  return { graph: copyGraph(imported, graph.title), unresolved }
}
