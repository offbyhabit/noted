package search

import (
	"container/heap"
	"context"
	"errors"
	"math"
	"slices"
	"sync"
)

var ErrVector = errors.New("invalid or incompatible vector")

type VectorHit struct {
	ID         string  `json:"id"`
	Similarity float32 `json:"similarity"`
}

// SimilarityIndex retrieves normalized vectors in one authorized model partition.
type SimilarityIndex interface {
	Put(string, []float32) error
	Delete(string)
	Nearest(context.Context, []float32, int) ([]VectorHit, error)
}

type ExactVectors struct {
	mu              sync.RWMutex
	dimensions      int
	maxBytes        int64
	identifierBytes int64
	positions       map[string]int
	ids             []string
	data            []float32
}

func NewExactVectors(dimensions int, maxBytes int64) (*ExactVectors, error) {
	if dimensions < 1 || dimensions > 8192 || maxBytes < 4*int64(dimensions)+113 {
		return nil, ErrVector
	}
	return &ExactVectors{dimensions: dimensions, maxBytes: maxBytes, positions: make(map[string]int)}, nil
}

func vectorScale(value []float32, dimensions int) (float64, error) {
	if len(value) != dimensions {
		return 0, ErrVector
	}
	var sum float64
	for _, component := range value {
		number := float64(component)
		if math.IsNaN(number) || math.IsInf(number, 0) {
			return 0, ErrVector
		}
		sum += number * number
	}
	if sum == 0 {
		return 0, ErrVector
	}
	return 1 / math.Sqrt(sum), nil
}

func (v *ExactVectors) Put(id string, value []float32) error {
	if len(id) == 0 || len(id) > 256 {
		return ErrVector
	}
	scale, err := vectorScale(value, v.dimensions)
	if err != nil {
		return err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	position, exists := v.positions[id]
	if !exists {
		entryBytes := int64(len(id) + 96)
		nextLength := len(v.ids) + 1
		if v.identifierBytes+entryBytes+int64(nextLength)*int64(4*v.dimensions+16) > v.maxBytes {
			return ErrMemoryLimit
		}
		if nextLength > cap(v.ids) {
			maxEntries := int((v.maxBytes - v.identifierBytes - entryBytes) / int64(4*v.dimensions+16))
			capacity := min(max(nextLength, 2*cap(v.ids)), maxEntries)
			ids := make([]string, len(v.ids), capacity)
			data := make([]float32, len(v.data), capacity*v.dimensions)
			copy(ids, v.ids)
			copy(data, v.data)
			v.ids, v.data = ids, data
		} else if v.identifierBytes+entryBytes+int64(cap(v.ids))*int64(4*v.dimensions+16) > v.maxBytes {
			// The new ID needs space that was reserved for unused vector slots.
			ids := make([]string, len(v.ids), nextLength)
			data := make([]float32, len(v.data), nextLength*v.dimensions)
			copy(ids, v.ids)
			copy(data, v.data)
			v.ids, v.data = ids, data
		}
		position = len(v.ids)
		v.positions[id] = position
		v.ids = append(v.ids, id)
		v.data = v.data[:len(v.data)+v.dimensions]
		v.identifierBytes += entryBytes
	}
	start := position * v.dimensions
	for index, component := range value {
		v.data[start+index] = float32(float64(component) * scale)
	}
	return nil
}

func (v *ExactVectors) Delete(id string) {
	v.mu.Lock()
	defer v.mu.Unlock()
	index, exists := v.positions[id]
	if !exists {
		return
	}
	last := len(v.ids) - 1
	if index != last {
		moved := v.ids[last]
		v.positions[moved] = index
		v.ids[index] = moved
		copy(v.data[index*v.dimensions:], v.data[last*v.dimensions:])
	}
	delete(v.positions, id)
	v.ids[last] = ""
	v.ids = v.ids[:last]
	v.data = v.data[:last*v.dimensions]
	v.identifierBytes -= int64(len(id) + 96)
}

func (v *ExactVectors) Stats() (count int, bytes int64) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	return len(v.ids), v.identifierBytes + int64(cap(v.data))*4 + int64(cap(v.ids))*16
}

type nearestHeap []VectorHit

func (h nearestHeap) Len() int { return len(h) }
func (h nearestHeap) Less(i, j int) bool {
	if h[i].Similarity == h[j].Similarity {
		return h[i].ID > h[j].ID
	}
	return h[i].Similarity < h[j].Similarity
}
func (h nearestHeap) Swap(i, j int)   { h[i], h[j] = h[j], h[i] }
func (h *nearestHeap) Push(value any) { *h = append(*h, value.(VectorHit)) }
func (h *nearestHeap) Pop() any {
	last := len(*h) - 1
	value := (*h)[last]
	*h = (*h)[:last]
	return value
}

// Nearest evaluates exact cosine similarity in O(n × d), plus top-k heap maintenance.
func (v *ExactVectors) Nearest(ctx context.Context, query []float32, k int) ([]VectorHit, error) {
	return v.NearestFiltered(ctx, query, k, nil)
}

// NearestFiltered applies the source scope before selecting the best k vectors.
func (v *ExactVectors) NearestFiltered(ctx context.Context, query []float32, k int, allow func(string) bool) ([]VectorHit, error) {
	if k < 1 || k > 1000 {
		return nil, ErrQueryLimit
	}
	scale, err := vectorScale(query, v.dimensions)
	if err != nil {
		return nil, err
	}
	normalized := make([]float32, v.dimensions)
	for index, component := range query {
		normalized[index] = float32(float64(component) * scale)
	}
	v.mu.RLock()
	defer v.mu.RUnlock()
	top := make(nearestHeap, 0, min(k, len(v.ids)))
	for index, id := range v.ids {
		if index%256 == 0 {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
		}
		if allow != nil && !allow(id) {
			continue
		}
		var similarity float32
		start := index * v.dimensions
		for dimension, component := range v.data[start : start+v.dimensions] {
			similarity += component * normalized[dimension]
		}
		candidate := VectorHit{ID: id, Similarity: min(1, max(-1, similarity))}
		if len(top) < k {
			top = append(top, candidate)
			if len(top) == k {
				heap.Init(&top)
			}
		} else if candidate.Similarity > top[0].Similarity ||
			candidate.Similarity == top[0].Similarity && candidate.ID < top[0].ID {
			top[0] = candidate
			heap.Fix(&top, 0)
		}
	}
	slices.SortFunc(top, func(left, right VectorHit) int {
		if left.Similarity > right.Similarity || left.Similarity == right.Similarity && left.ID < right.ID {
			return -1
		}
		if left == right {
			return 0
		}
		return 1
	})
	return top, nil
}
