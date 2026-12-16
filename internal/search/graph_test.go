package search

import (
	"errors"
	"testing"
)

func TestGraphTraversalIsDirectionalTypedAndBounded(t *testing.T) {
	index := NewGraphIndex([]string{"a", "b", "c", "d", "unrelated"}, []GraphLink{
		{ID: "a-b", Source: "a", Target: "b", Type: "requires"},
		{ID: "b-c", Source: "b", Target: "c", Type: "extends"},
		{ID: "c-a", Source: "c", Target: "a", Type: "requires"},
		{ID: "c-d", Source: "c", Target: "d", Type: "related", Bidirectional: true},
	})
	opts := TraversalOptions{Direction: "outgoing", Strategy: "bfs", Depth: 4, MaxNodes: 8, MaxEdges: 8}
	got, err := index.Traverse(t.Context(), "a", opts)
	if err != nil || len(got.Nodes) != 4 || got.Nodes[1].ID != "b" || got.Nodes[2].Parent != "b" ||
		got.Nodes[2].Relationship != "b-c" || !got.Cycle || got.Limited {
		t.Fatalf("unexpected breadth-first paths: %+v (%v)", got, err)
	}
	opts.Types = map[string]bool{"related": true}
	got, err = index.Traverse(t.Context(), "d", opts)
	if err != nil || len(got.Nodes) != 2 || got.Nodes[1].ID != "c" || got.Cycle {
		t.Fatalf("one bidirectional link should allow both directions: %+v (%v)", got, err)
	}
	opts.Types = nil
	opts.Direction, opts.Strategy, opts.Depth = "incoming", "dfs", 1
	got, err = index.Traverse(t.Context(), "a", opts)
	if err != nil || len(got.Nodes) != 2 || got.Nodes[1].ID != "c" || got.Nodes[1].Depth != 1 {
		t.Fatalf("unexpected reverse depth-first paths: %+v (%v)", got, err)
	}
	opts.Direction, opts.Depth, opts.MaxEdges, opts.MaxNodes = "outgoing", 8, 1, 2
	got, err = index.Traverse(t.Context(), "a", opts)
	if err != nil || got.ScannedEdges != 1 || len(got.Nodes) != 2 || !got.Limited {
		t.Fatalf("unexpected bounded traversal: %+v (%v)", got, err)
	}
	if _, err := index.Traverse(t.Context(), "foreign", opts); !errors.Is(err, ErrGraphNode) {
		t.Fatalf("missing starting node: %v", err)
	}
}
