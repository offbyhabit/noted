package retrieval

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"

	"noted/internal/indexing"
	"noted/internal/search"
)

type noteRef struct {
	Title    string
	Revision int64
}

type candidate struct {
	Ref
	Score        float64
	Exact        bool
	LexicalRank  int
	SemanticRank int
	Match        *indexing.SemanticMatch
	Path         *Provenance
}

func noteCandidates(lexical []ranked, semantic []indexing.SemanticMatch) []string {
	var ids []string
	for _, hit := range lexical {
		if hit.Kind == "note" {
			ids = append(ids, hit.ID)
		}
	}
	for _, hit := range semantic {
		if hit.Kind == "note" {
			ids = append(ids, hit.ID)
		}
	}
	return ids
}

func readNoteRefs(ctx context.Context, tx *sql.Tx, owner string, w workspace, ids []string) (map[string]noteRef, error) {
	result := make(map[string]noteRef)
	if len(ids) == 0 {
		return result, nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,revision,data->>'title',coalesce(folder_id::text,''),coalesce(data->'tagIds','[]'::jsonb)
		FROM notes WHERE owner=$1 AND id=ANY($2::uuid[]) AND data->>'state'='active'`, owner, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, folder string
		var note noteRef
		var raw []byte
		if err := rows.Scan(&id, &note.Revision, &note.Title, &folder, &raw); err != nil {
			return nil, err
		}
		if !w.allowNote(id, folder) {
			continue
		}
		if w.tag != "" {
			var tags []string
			if err := json.Unmarshal(raw, &tags); err != nil {
				return nil, err
			}
			if !w.allowsTag(tags) {
				continue
			}
		}
		result[id] = note
	}
	return result, rows.Err()
}

func liveRevision(ref Ref, notes map[string]noteRef, graphs map[string]*graph) int64 {
	switch ref.Kind {
	case "note":
		return notes[ref.ID].Revision
	case "node":
		if g := graphs[ref.Graph]; g != nil {
			return g.Nodes[ref.ID].Revision
		}
	case "graph":
		if g := graphs[ref.ID]; g != nil {
			return g.Revision
		}
	}
	return 0
}

func fuse(cfg Config, diagnostic *Diagnostics, lexical []ranked, semantic []indexing.SemanticMatch,
	notes map[string]noteRef, graphs map[string]*graph) map[Ref]*candidate {
	const rrf = 60
	result := make(map[Ref]*candidate)
	entry := func(ref Ref) *candidate {
		if result[ref] == nil {
			result[ref] = &candidate{Ref: ref}
		}
		return result[ref]
	}
	var weight float64
	if cfg.Mode != "semantic" {
		weight += cfg.LexicalWeight
	}
	if diagnostic.Semantic == "ready" && cfg.Mode != "lexical" {
		weight += cfg.SemanticWeight
	}
	for _, hit := range lexical {
		if diagnostic.LexicalCandidates == cfg.MaxLexical {
			break
		}
		if hit.Revision <= 0 || liveRevision(hit.Ref, notes, graphs) != hit.Revision {
			diagnostic.StaleCandidates++
			continue
		}
		diagnostic.LexicalCandidates++
		item := entry(hit.Ref)
		item.Exact = hit.Exact
		item.LexicalRank = diagnostic.LexicalCandidates
		item.Score += cfg.LexicalWeight / float64(rrf+item.LexicalRank)
	}
	var semanticRank int
	for i := range semantic {
		hit := &semantic[i]
		if float64(hit.Similarity) < *cfg.MinSimilarity {
			continue
		}
		ref := Ref{Kind: hit.Kind, ID: hit.ID, Graph: hit.Graph}
		if hit.Revision <= 0 || liveRevision(ref, notes, graphs) != hit.Revision {
			diagnostic.StaleCandidates++
			continue
		}
		diagnostic.SemanticChunks++
		item := entry(ref)
		if item.Match == nil {
			semanticRank++
			item.SemanticRank = semanticRank
			item.Match = hit
			item.Score += cfg.SemanticWeight / float64(rrf+item.SemanticRank)
		}
	}
	for _, item := range result {
		item.Score *= (rrf + 1) / weight
	}
	return result
}

func sortedCandidates(ranks map[Ref]*candidate) []*candidate {
	result := make([]*candidate, 0, len(ranks))
	for _, item := range ranks {
		result = append(result, item)
	}
	slices.SortFunc(result, func(a, b *candidate) int {
		return compareRanked(ranked{Ref: a.Ref, Score: a.Score, Exact: a.Exact}, ranked{Ref: b.Ref, Score: b.Score, Exact: b.Exact})
	})
	return result
}

type seed struct {
	Ref
	Source Ref
	Score  float64
}

func expand(ctx context.Context, cfg Config, diagnostic *Diagnostics, ranks map[Ref]*candidate, graphs map[string]*graph) ([]string, error) {
	if *cfg.Depth == 0 || len(graphs) == 0 {
		return nil, nil
	}
	seeds := graphSeeds(cfg, ranks, graphs)
	types := idSet(cfg.RelationshipTypes)
	linked := make(map[string]bool)
	for _, seed := range seeds {
		remainingNodes := cfg.MaxNodes - diagnostic.VisitedNodes
		remainingEdges := cfg.MaxEdges - diagnostic.ScannedEdges
		if remainingNodes <= 0 || remainingEdges <= 0 {
			diagnostic.TraversalLimited = true
			break
		}
		g := graphs[seed.Graph]
		trace, err := g.Adjacency.Traverse(ctx, seed.ID, search.TraversalOptions{Depth: *cfg.Depth, Types: types,
			Direction: "outgoing", Strategy: "bfs", MaxNodes: remainingNodes, MaxEdges: remainingEdges})
		if err != nil {
			return nil, err
		}
		diagnostic.GraphSeeds++
		diagnostic.VisitedNodes += len(trace.Nodes)
		diagnostic.ScannedEdges += trace.ScannedEdges
		diagnostic.Cycle = diagnostic.Cycle || trace.Cycle
		diagnostic.TraversalLimited = diagnostic.TraversalLimited || trace.Limited
		paths := make(map[string][]Step)
		for _, node := range trace.Nodes {
			steps := []Step{}
			if edge, ok := g.Links[node.Relationship]; ok {
				steps = append(slices.Clone(paths[node.Parent]), Step{ID: edge.ID, From: node.Parent, To: node.ID, Type: edge.Type, Label: edge.Label})
			}
			paths[node.ID] = steps
			path := Provenance{Seed: seed.Source, Graph: g.ID, Steps: steps, GraphRevision: g.Revision}
			score := seed.Score * .65 / (1 + float64(node.Depth)*.3)
			if seed.Source.Kind == "note" {
				path.LinkedNode = seed.ID
			}
			addExpansion(ranks, Ref{Kind: "node", Graph: g.ID, ID: node.ID}, score, path)
			path.LinkedNode = node.ID
			for _, note := range g.Nodes[node.ID].NoteIDs {
				if len(linked) == 128 {
					diagnostic.TraversalLimited = true
					break
				}
				if addExpansion(ranks, Ref{Kind: "note", ID: note}, score*.8, path) {
					linked[note] = true
				}
			}
		}
	}
	ids := make([]string, 0, len(linked))
	for id := range linked {
		ids = append(ids, id)
	}
	return ids, nil
}

func graphSeeds(cfg Config, ranks map[Ref]*candidate, graphs map[string]*graph) []seed {
	byNote := make(map[string][]Ref)
	for id, g := range graphs {
		for nodeID, node := range g.Nodes {
			for _, noteID := range node.NoteIDs {
				byNote[noteID] = append(byNote[noteID], Ref{Kind: "node", Graph: id, ID: nodeID})
			}
		}
	}
	var seeds []seed
	seen := make(map[Ref]bool)
	for _, item := range sortedCandidates(ranks) {
		if item.Score < cfg.MinScore {
			continue
		}
		var refs []Ref
		if item.Kind == "node" {
			refs = []Ref{item.Ref}
		} else if item.Kind == "note" {
			refs = byNote[item.ID]
			slices.SortFunc(refs, compareRefs)
		}
		for _, ref := range refs {
			if seen[ref] {
				continue
			}
			seen[ref] = true
			seeds = append(seeds, seed{Ref: ref, Source: item.Ref, Score: item.Score})
			if len(seeds) == 6 {
				return seeds
			}
		}
	}
	return seeds
}

func addExpansion(ranks map[Ref]*candidate, ref Ref, score float64, path Provenance) bool {
	if current := ranks[ref]; current != nil {
		if current.Path == nil && ref != path.Seed && len(path.Steps) > 0 {
			current.Path = &path
		}
		if current.LexicalRank != 0 || current.SemanticRank != 0 || current.Score >= score {
			return false
		}
	}
	ranks[ref] = &candidate{Ref: ref, Score: score, Path: &path}
	return true
}
