package search

import (
	"context"
	"errors"
)

var ErrGraphNode = errors.New("graph node not found")

type GraphLink struct {
	ID            string
	Source        string
	Target        string
	Type          string
	Bidirectional bool
}

type GraphArc struct {
	Node         string
	Relationship string
	Type         string
}

type adjacency struct {
	outgoing []GraphArc
	incoming []GraphArc
}

// GraphIndex is immutable and belongs to one authorized graph snapshot.
// Adjacency lookup averages O(1). Traversal costs O(V + E) for discovered
// nodes and scanned edges, including revisits charged to the edge budget.
type GraphIndex struct {
	nodes map[string]*adjacency
}

func NewGraphIndex(nodes []string, links []GraphLink) *GraphIndex {
	index := &GraphIndex{nodes: make(map[string]*adjacency, len(nodes))}
	for _, id := range nodes {
		index.nodes[id] = &adjacency{}
	}
	for _, link := range links {
		source, target := index.nodes[link.Source], index.nodes[link.Target]
		if source == nil || target == nil || source == target {
			continue
		}
		to := GraphArc{Node: link.Target, Relationship: link.ID, Type: link.Type}
		from := GraphArc{Node: link.Source, Relationship: link.ID, Type: link.Type}
		source.outgoing = append(source.outgoing, to)
		target.incoming = append(target.incoming, from)
		if link.Bidirectional {
			target.outgoing = append(target.outgoing, from)
			source.incoming = append(source.incoming, to)
		}
	}
	return index
}

func (g *GraphIndex) Size() int { return len(g.nodes) }

type TraversalOptions struct {
	Direction string
	Strategy  string
	Types     map[string]bool
	Depth     int
	MaxNodes  int
	MaxEdges  int
}

type TraversalNode struct {
	ID           string `json:"id"`
	Depth        int    `json:"depth"`
	Parent       string `json:"parent,omitempty"`
	Relationship string `json:"relationship,omitempty"`
}

type Traversal struct {
	Nodes        []TraversalNode `json:"nodes"`
	ScannedEdges int             `json:"scannedEdges"`
	Cycle        bool            `json:"cycle"`
	Limited      bool            `json:"limited"`
}

func (g *GraphIndex) Traverse(ctx context.Context, start string, options TraversalOptions) (Traversal, error) {
	if _, ok := g.nodes[start]; !ok {
		return Traversal{}, ErrGraphNode
	}
	if options.Depth < 0 || options.Depth > 8 || options.MaxNodes < 1 || options.MaxNodes > 300 ||
		options.MaxEdges < 1 || options.MaxEdges > 3000 ||
		options.Direction != "outgoing" && options.Direction != "incoming" && options.Direction != "both" ||
		options.Strategy != "bfs" && options.Strategy != "dfs" {
		return Traversal{}, ErrQueryLimit
	}

	frontier := []TraversalNode{{ID: start}}
	seen := map[string]int{start: 0}
	visited := make(map[string]bool, options.MaxNodes)
	traversed := make(map[string][]GraphArc)
	result := Traversal{Nodes: make([]TraversalNode, 0, min(options.MaxNodes, len(g.nodes)))}

	for len(frontier) != 0 {
		if err := ctx.Err(); err != nil {
			return Traversal{}, err
		}
		i := 0
		if options.Strategy == "dfs" {
			i = len(frontier) - 1
		}
		current := frontier[i]
		if options.Strategy == "dfs" {
			frontier = frontier[:i]
		} else {
			frontier = frontier[1:]
		}
		if !visited[current.ID] {
			visited[current.ID] = true
			result.Nodes = append(result.Nodes, current)
		}
		if current.Depth >= options.Depth || current.Depth > seen[current.ID] {
			continue
		}
		neighbors := g.nodes[current.ID]
		var groups [][]GraphArc
		if options.Direction != "incoming" {
			groups = append(groups, neighbors.outgoing)
		}
		if options.Direction != "outgoing" {
			groups = append(groups, neighbors.incoming)
		}
		for _, arcs := range groups {
			for _, arc := range arcs {
				if result.ScannedEdges == options.MaxEdges {
					result.Limited = true
					break
				}
				result.ScannedEdges++
				if len(options.Types) != 0 && !options.Types[arc.Type] {
					continue
				}
				prior, known := seen[arc.Node]
				depth := current.Depth + 1
				if !known && len(seen) == options.MaxNodes {
					result.Limited = true
					continue
				}
				traversed[current.ID] = append(traversed[current.ID], arc)
				if !known || depth < prior {
					seen[arc.Node] = depth
					frontier = append(frontier, TraversalNode{
						ID: arc.Node, Depth: depth, Parent: current.ID, Relationship: arc.Relationship,
					})
				}
			}
		}
	}
	result.Cycle = containsCycle(traversed)
	return result, nil
}

func containsCycle(arcs map[string][]GraphArc) bool {
	colors := make(map[string]uint8, len(arcs))
	var visit func(string, string) bool
	visit = func(node, arrival string) bool {
		if colors[node] == 1 {
			return true
		}
		if colors[node] == 2 {
			return false
		}
		colors[node] = 1
		for _, next := range arcs[node] {
			// The reverse arc of the same relationship does not
			// add a second semantic edge to the path.
			if next.Relationship != arrival && visit(next.Node, next.Relationship) {
				return true
			}
		}
		colors[node] = 2
		return false
	}
	for node := range arcs {
		if visit(node, "") {
			return true
		}
	}
	return false
}
