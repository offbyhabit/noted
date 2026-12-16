import dagre from '@dagrejs/dagre'
import type { KnowledgeGraph } from './knowledge'

export function layoutKnowledgeGraph(source: KnowledgeGraph): KnowledgeGraph {
  const graph = new dagre.graphlib.Graph({ compound: source.config.cluster, multigraph: true })
  graph.setGraph({ rankdir: source.config.layout === 'vertical' ? 'TB' : 'LR', nodesep: 42, ranksep: 108, marginx: 24, marginy: 24 })
  graph.setDefaultEdgeLabel(() => ({}))
  source.nodes.forEach(node => {
    graph.setNode(node.id, { width: 182, height: 64 })
    if (source.config.cluster && node.group) {
      const group = 'group:' + node.group
      if (!graph.hasNode(group)) graph.setNode(group, {})
      graph.setParent(node.id, group)
    }
  })
  source.relationships.forEach(edge => graph.setEdge(edge.source, edge.target, {}, edge.id))
  dagre.layout(graph)
  return { ...source, nodes: source.nodes.map(node => ({ ...node, x: graph.node(node.id).x - 91, y: graph.node(node.id).y - 32 })) }
}
