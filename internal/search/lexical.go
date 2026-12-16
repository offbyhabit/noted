package search

import (
	"context"
	"errors"
	"iter"
	"math"
	"sort"
	"strings"
	"sync"
)

var ErrMemoryLimit = errors.New("search index memory limit reached")
var ErrQueryLimit = errors.New("search query exceeds the supported limits")

const (
	maxSearchOffset = 10_000
	maxSearchLimit  = 100
)

type Document struct {
	ID       string
	Revision int64
	Title    string
	Body     string
	Folder   string
	TagIDs   []string
	Tags     []string
	Favorite bool
}

type Filter struct {
	Folder   string
	Tag      string
	Favorite *bool
	// Allow and MatchAny are reserved for uncached retrieval queries.
	Allow    func(id, folder string) bool
	MatchAny bool
}

type Hit struct {
	ID       string
	Revision int64
	Score    float64
	Exact    bool
}

type frequencies struct {
	title uint32
	body  uint32
	tag   uint32
}

func (f frequencies) weighted() float64 {
	return 3*float64(f.title) + float64(f.body) + 2*float64(f.tag)
}

type indexedDocument struct {
	revision int64
	title    string
	folder   string
	tagIDs   []string
	favorite bool
	freq     map[string]*frequencies
	length   float64
	bytes    int64
}

type LexicalStats struct {
	Documents   int   `json:"documents"`
	Terms       int   `json:"terms"`
	MemoryBytes int64 `json:"memoryBytes"`
}

type Lexical struct {
	mu          sync.RWMutex
	documents   map[string]indexedDocument
	postings    map[string]map[string]frequencies
	exact       *Identifiers
	dictionary  []string
	dirty       bool
	totalLength float64
	used        int64
	maxBytes    int64
}

func NewLexical(maxBytes int64) *Lexical {
	return &Lexical{
		documents: make(map[string]indexedDocument),
		postings:  make(map[string]map[string]frequencies),
		exact:     NewIdentifiers(), maxBytes: maxBytes,
	}
}

func encodeDocument(input Document) indexedDocument {
	doc := indexedDocument{revision: input.Revision, title: identifier(input.Title), folder: input.Folder,
		tagIDs: append([]string(nil), input.TagIDs...), favorite: input.Favorite, freq: make(map[string]*frequencies)}
	frequency := func(key string) *frequencies {
		counts := doc.freq[key]
		if counts == nil {
			counts = &frequencies{}
			// A token must not retain the backing storage for the entire note.
			doc.freq[strings.Clone(key)] = counts
		}
		return counts
	}
	terms(input.Title, func(key string) { frequency(key).title++ })
	terms(input.Body, func(key string) { frequency(key).body++ })
	for _, tag := range input.Tags {
		terms(tag, func(key string) { frequency(key).tag++ })
	}
	doc.bytes = 384 + int64(len(input.ID)*3+len(doc.title)*2+len(doc.folder))
	for _, tag := range doc.tagIDs {
		doc.bytes += int64(24 + len(tag))
	}
	for term, frequency := range doc.freq {
		// Account for the document term map, a posting entry, and vocabulary storage.
		doc.bytes += int64(224 + 2*len(term))
		doc.length += frequency.weighted()
	}
	return doc
}

func (l *Lexical) Put(input Document) error {
	if input.ID == "" {
		return ErrQueryLimit
	}
	doc := encodeDocument(input)
	l.mu.Lock()
	defer l.mu.Unlock()
	old := l.documents[input.ID]
	if old.revision > doc.revision {
		return nil
	}
	if l.maxBytes > 0 && l.used-old.bytes+doc.bytes > l.maxBytes {
		return ErrMemoryLimit
	}
	for term := range old.freq {
		if doc.freq[term] == nil {
			l.removePosting(term, input.ID)
		}
	}
	for term, frequency := range doc.freq {
		posting, exists := l.postings[term]
		if !exists {
			posting = make(map[string]frequencies)
			l.postings[term] = posting
			l.dirty = true
		}
		posting[input.ID] = *frequency
	}
	l.documents[input.ID] = doc
	l.exact.Put(Reference{Kind: NoteKind, ID: input.ID}, doc.title)
	l.used += doc.bytes - old.bytes
	l.totalLength += doc.length - old.length
	return nil
}

func (l *Lexical) remove(id string) {
	old, present := l.documents[id]
	if !present {
		return
	}
	delete(l.documents, id)
	l.exact.Delete(Reference{Kind: NoteKind, ID: id})
	for term := range old.freq {
		l.removePosting(term, id)
	}
	l.used -= old.bytes
	l.totalLength -= old.length
}

func (l *Lexical) removePosting(term, id string) {
	posting := l.postings[term]
	delete(posting, id)
	if len(posting) == 0 {
		delete(l.postings, term)
		l.dirty = true
	}
}

func (l *Lexical) Delete(id string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.remove(id)
}

func (l *Lexical) Exact(id string) (Hit, bool) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	doc, exists := l.documents[id]
	return Hit{ID: id, Revision: doc.revision}, exists
}

func (l *Lexical) Stats() LexicalStats {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return LexicalStats{Documents: len(l.documents), Terms: len(l.postings), MemoryBytes: l.used}
}

func (l *Lexical) lockDictionary() {
	for {
		l.mu.RLock()
		if !l.dirty {
			return
		}
		l.mu.RUnlock()
		l.mu.Lock()
		if l.dirty {
			l.dictionary = make([]string, 0, len(l.postings))
			for term := range l.postings {
				l.dictionary = append(l.dictionary, term)
			}
			sort.Strings(l.dictionary)
			l.dirty = false
		}
		l.mu.Unlock()
	}
}

func (doc indexedDocument) matches(id string, f Filter) bool {
	if f.Folder != "" && f.Folder != doc.folder || f.Favorite != nil && *f.Favorite != doc.favorite {
		return false
	}
	if f.Allow != nil && !f.Allow(id, doc.folder) {
		return false
	}
	if f.Tag != "" {
		for _, tag := range doc.tagIDs {
			if tag == f.Tag {
				return true
			}
		}
		return false
	}
	return true
}

// Search finds the requested page using weighted BM25, requiring every query
// term by default.
func (l *Lexical) Search(ctx context.Context, query string, filter Filter, limit, offset int) ([]Hit, error) {
	if limit < 1 || limit > maxSearchLimit || offset < 0 || offset > maxSearchOffset {
		return nil, ErrQueryLimit
	}
	l.lockDictionary()
	defer l.mu.RUnlock()
	return l.rank(ctx, query, filter, limit, offset)
}

func (l *Lexical) rank(ctx context.Context, query string, filter Filter, limit, offset int) ([]Hit, error) {
	hits := []Hit{}
	query = identifier(query)
	tokens := queryTerms(query)
	if len(tokens) == 0 || len(l.documents) == 0 {
		return hits, nil
	}
	exact := l.exact.names(NoteKind, query)
	avg := math.Max(1, l.totalLength/float64(len(l.documents)))
	scores := make(map[string]float64)
	for index, token := range tokens {
		if index > 0 && len(scores) == 0 && !filter.MatchAny {
			break
		}
		weights, err := l.termWeights(ctx, token)
		if err != nil {
			return nil, err
		}
		// DF is counted against the account corpus before filtering at ranking time.
		df := weights.count()
		if df == 0 {
			if filter.MatchAny {
				continue
			}
			clear(scores)
			break
		}
		idf := math.Log1p((float64(len(l.documents)-df) + .5) / (float64(df) + .5))
		score := func(id string, frequency float64) float64 {
			const k1, b = 1.2, .75
			length := l.documents[id].length
			return idf * frequency * (k1 + 1) / (frequency + k1*(1-b+b*length/avg))
		}
		var processed int
		if index == 0 || filter.MatchAny {
			for id, frequency := range weights.values() {
				processed++
				if processed%256 == 0 && ctx.Err() != nil {
					return nil, ctx.Err()
				}
				if l.documents[id].matches(id, filter) {
					scores[id] += score(id, frequency)
				}
			}
			continue
		}
		for id, current := range scores {
			processed++
			if processed%256 == 0 && ctx.Err() != nil {
				return nil, ctx.Err()
			}
			if frequency := weights.frequency(id); frequency > 0 {
				scores[id] = current + score(id, frequency)
			} else {
				delete(scores, id)
			}
		}
	}
	for id, score := range scores {
		_, alias := exact[id]
		hits = append(hits, Hit{ID: id, Revision: l.documents[id].revision, Score: score, Exact: alias || id == query})
	}
	for id := range exact {
		if _, seen := scores[id]; !seen && l.documents[id].matches(id, filter) {
			hits = append(hits, Hit{ID: id, Revision: l.documents[id].revision, Exact: true})
		}
	}
	if doc, ok := l.documents[query]; ok && doc.matches(query, filter) {
		_, ranked := scores[query]
		_, aliased := exact[query]
		if !ranked && !aliased {
			hits = append(hits, Hit{ID: query, Revision: doc.revision, Exact: true})
		}
	}
	sort.Slice(hits, func(i, j int) bool {
		left, right := hits[i], hits[j]
		if left.ID == query || right.ID == query {
			return left.ID == query && right.ID != query
		}
		_, leftExact := exact[left.ID]
		_, rightExact := exact[right.ID]
		if leftExact != rightExact {
			return leftExact
		}
		if left.Score != right.Score {
			return left.Score > right.Score
		}
		return left.ID < right.ID
	})
	if offset >= len(hits) {
		return []Hit{}, nil
	}
	return hits[offset:min(len(hits), offset+limit)], nil
}

// QueryTerms returns the normalized technical terms used by the lexical index.
func QueryTerms(query string) []string { return queryTerms(query) }

// ExactIdentifier compares normalized IDs and exact titles across entity kinds.
func ExactIdentifier(left, right string) bool { return identifier(left) == identifier(right) }

type termWeights struct {
	posting    map[string]frequencies
	multiplier float64
	expanded   map[string]float64
}

func (w termWeights) count() int { return len(w.posting) + len(w.expanded) }

func (w termWeights) frequency(id string) float64 {
	if w.posting != nil {
		return w.posting[id].weighted() * w.multiplier
	}
	return w.expanded[id]
}

func (w termWeights) values() iter.Seq2[string, float64] {
	return func(yield func(string, float64) bool) {
		for id, score := range w.expanded {
			if !yield(id, score) {
				return
			}
		}
		for id, frequency := range w.posting {
			if !yield(id, frequency.weighted()*w.multiplier) {
				return
			}
		}
	}
}

func (l *Lexical) termWeights(ctx context.Context, token string) (termWeights, error) {
	if err := ctx.Err(); err != nil {
		return termWeights{}, err
	}
	start := sort.SearchStrings(l.dictionary, token)
	if start == len(l.dictionary) || !strings.HasPrefix(l.dictionary[start], token) {
		return termWeights{}, nil
	}
	if start+1 == len(l.dictionary) || !strings.HasPrefix(l.dictionary[start+1], token) {
		term := l.dictionary[start]
		multiplier := .65
		if term == token {
			multiplier = 1
		}
		return termWeights{posting: l.postings[term], multiplier: multiplier}, nil
	}
	weights := make(map[string]float64)
	for termIndex := start; termIndex < len(l.dictionary) && strings.HasPrefix(l.dictionary[termIndex], token); termIndex++ {
		if err := ctx.Err(); err != nil {
			return termWeights{}, err
		}
		term := l.dictionary[termIndex]
		weight := .65
		if term == token {
			weight = 1
		}
		var processed int
		for id, frequency := range l.postings[term] {
			processed++
			if processed%256 == 0 && ctx.Err() != nil {
				return termWeights{}, ctx.Err()
			}
			weights[id] = max(weights[id], weight*frequency.weighted())
		}
	}
	return termWeights{expanded: weights}, nil
}
