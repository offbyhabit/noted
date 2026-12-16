// Package retrieval ranks authorized knowledge and builds attributed data for
// local inference. It has no chat-provider or HTTP dependencies.
package retrieval

import (
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strings"
	"unicode/utf8"

	"noted/internal/knowledge"
	"noted/internal/storage"
)

var (
	ErrInput = errors.New("retrieval request exceeds the supported limits")
	ErrScope = errors.New("a requested knowledge source is unavailable")
	ErrBusy  = errors.New("retrieval capacity is in use")
)

type Request struct {
	Query  string `json:"query"`
	Scope  Scope  `json:"scope"`
	Config Config `json:"config"`
}

type Scope struct {
	Graphs  []string `json:"graphIds,omitempty"`
	Notes   []string `json:"noteIds,omitempty"`
	Folders []string `json:"folderIds,omitempty"`
	Tag     string   `json:"tagId,omitempty"`
}

type Config struct {
	Mode              string   `json:"mode,omitempty"`
	MaxLexical        int      `json:"maxLexical,omitempty"`
	MaxSemantic       int      `json:"maxSemantic,omitempty"`
	TopK              int      `json:"topK,omitempty"`
	LexicalWeight     float64  `json:"lexicalWeight,omitempty"`
	SemanticWeight    float64  `json:"semanticWeight,omitempty"`
	Depth             *int     `json:"graphDepth,omitempty"`
	RelationshipTypes []string `json:"relationshipTypes,omitempty"`
	MaxNodes          int      `json:"maxVisitedNodes,omitempty"`
	MaxEdges          int      `json:"maxTraversedEdges,omitempty"`
	MinSimilarity     *float64 `json:"minSimilarity,omitempty"`
	MinScore          float64  `json:"minScore,omitempty"`
	ContextTokens     int      `json:"contextTokens,omitempty"`
}

type Ref struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	Graph string `json:"graphId,omitempty"`
}

type Step struct {
	ID    string `json:"id"`
	From  string `json:"from"`
	To    string `json:"to"`
	Type  string `json:"type"`
	Label string `json:"label,omitempty"`
}

type Provenance struct {
	Seed          Ref    `json:"seed"`
	Graph         string `json:"graphId"`
	GraphRevision int64  `json:"graphRevision"`
	Steps         []Step `json:"steps"`
	LinkedNode    string `json:"linkedNodeId,omitempty"`
}

type Source struct {
	Ref
	Revision     int64       `json:"revision"`
	Title        string      `json:"title"`
	Markdown     string      `json:"markdown"`
	Chunk        string      `json:"chunkId,omitempty"`
	Headings     []string    `json:"headings,omitempty"`
	Start        int         `json:"byteStart"`
	End          int         `json:"byteEnd"`
	Truncated    bool        `json:"truncated,omitempty"`
	Score        float64     `json:"score"`
	Exact        bool        `json:"exact,omitempty"`
	LexicalRank  int         `json:"lexicalRank,omitempty"`
	SemanticRank int         `json:"semanticRank,omitempty"`
	Similarity   *float32    `json:"similarity,omitempty"`
	Path         *Provenance `json:"path,omitempty"`
}

type Diagnostics struct {
	Mode              string   `json:"mode"`
	Graphs            []string `json:"graphIds"`
	GraphScopeLimited bool     `json:"graphScopeLimited"`
	Semantic          string   `json:"semanticStatus"`
	LexicalCandidates int      `json:"lexicalCandidates"`
	SemanticChunks    int      `json:"semanticChunks"`
	GraphSeeds        int      `json:"graphSeeds"`
	VisitedNodes      int      `json:"visitedNodes"`
	ScannedEdges      int      `json:"scannedEdges"`
	TraversalLimited  bool     `json:"traversalLimited"`
	Cycle             bool     `json:"cycle"`
	StaleCandidates   int      `json:"staleCandidates"`
	ContextTokens     int      `json:"estimatedContextTokens"`
	ContextBudget     int      `json:"contextTokenBudget"`
	ContextBytes      int      `json:"contextBytes"`
	ContextLimited    bool     `json:"contextLimited"`
	DurationMS        float64  `json:"durationMs"`
	SemanticMS        float64  `json:"semanticMs"`
}

type Result struct {
	Sources     []Source    `json:"sources"`
	Diagnostics Diagnostics `json:"diagnostics"`
}

// ContextData serializes retrieved material as data independently of the
// system instructions. Callers must keep it in its own untrusted context.
func (r Result) ContextData() ([]byte, error) {
	return json.Marshal(struct {
		Sources []Source `json:"untrustedSources"`
	}{Sources: r.Sources})
}

// AvailableContext reserves room for instructions, input, history, and the
// configured output limit before handing the remaining budget to retrieval.
// Serialized UTF-8 bytes provide an estimate without a model tokenizer.
func AvailableContext(window, output int, instruction, input, history []byte) int {
	if window <= 0 || output < 1 {
		return 0
	}
	return max(0, min(8192, window-output-len(instruction)-len(input)-len(history)-128))
}

const (
	maxGraphs        = 8
	maxFolders       = 16
	maxNotes         = 64
	maxNestedFolders = 4096
	maxSourceRunes   = 32768
)

func (r Request) normalize() (Request, error) {
	r.Query = strings.Join(strings.Fields(r.Query), " ")
	if r.Query == "" || len(r.Query) > 400 || strings.ContainsRune(r.Query, 0) || !utf8.ValidString(r.Query) ||
		!validIDs(r.Scope.Graphs, maxGraphs) || !validIDs(r.Scope.Notes, maxNotes) || !validIDs(r.Scope.Folders, maxFolders) ||
		r.Scope.Tag != "" && !storage.ValidID(r.Scope.Tag) {
		return Request{}, ErrInput
	}
	c := &r.Config
	if c.Mode == "" {
		c.Mode = "hybrid"
	}
	if c.Mode != "hybrid" && c.Mode != "lexical" && c.Mode != "semantic" {
		return Request{}, ErrInput
	}
	for _, bound := range []struct {
		value            *int
		initial, maximum int
	}{
		{&c.MaxLexical, 32, 96}, {&c.MaxSemantic, 48, 96}, {&c.TopK, 8, 24},
		{&c.MaxNodes, 48, 180}, {&c.MaxEdges, 200, 1200}, {&c.ContextTokens, 2400, 8192},
	} {
		if *bound.value == 0 {
			*bound.value = bound.initial
		}
		if *bound.value < 1 || *bound.value > bound.maximum {
			return Request{}, ErrInput
		}
	}
	if c.Depth == nil {
		depth := 2
		c.Depth = &depth
	}
	if c.MinSimilarity == nil {
		similarity := 0.2
		c.MinSimilarity = &similarity
	}
	if *c.Depth < 0 || *c.Depth > 4 || !boundedFloat(*c.MinSimilarity, -1, 1) || !boundedFloat(c.MinScore, 0, 1) ||
		len(c.RelationshipTypes) > 9 || c.ContextTokens < 64 {
		return Request{}, ErrInput
	}
	for _, kind := range c.RelationshipTypes {
		if !knowledge.RelationshipType(kind) {
			return Request{}, ErrInput
		}
	}
	for _, weight := range []*float64{&c.LexicalWeight, &c.SemanticWeight} {
		if *weight == 0 {
			*weight = 1
		}
		if !boundedFloat(*weight, 0.05, 4) {
			return Request{}, ErrInput
		}
	}
	return r, nil
}

func validIDs(ids []string, max int) bool {
	if len(ids) > max {
		return false
	}
	for i, id := range ids {
		if !storage.ValidID(id) || slices.Contains(ids[:i], id) {
			return false
		}
	}
	return true
}

func boundedFloat(value, low, high float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= low && value <= high
}
