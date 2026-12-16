package indexing

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"time"

	"noted/internal/localai"
)

const jobMemoryBytes = 32 << 20

func (s *Service) Run(ctx context.Context) {
	if s.embedder == nil {
		return
	}
	s.warm(ctx)
	var group sync.WaitGroup
	for range 2 {
		group.Go(func() { s.work(ctx) })
	}
	group.Wait()
}

func (s *Service) warm(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	rows, err := s.db.QueryContext(ctx, `SELECT owner FROM embedding_profiles WHERE active AND dimensions IS NOT NULL
		ORDER BY updated_at DESC,owner LIMIT $1`, indexSlots)
	if err != nil {
		return
	}
	var owners []string
	for rows.Next() {
		var owner string
		if rows.Scan(&owner) == nil {
			owners = append(owners, owner)
		}
	}
	rows.Close()
	for _, owner := range owners {
		if ctx.Err() != nil {
			return
		}
		_, _, _ = s.loadIndex(ctx, owner)
	}
}

func (s *Service) work(ctx context.Context) {
	timer := time.NewTimer(0)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		item, err := s.claim(ctx)
		if err == nil {
			s.execute(ctx, item)
			timer.Reset(25 * time.Millisecond)
			continue
		}
		if errors.Is(err, sql.ErrNoRows) {
			_ = s.reap(ctx)
		} else if ctx.Err() == nil && s.log != nil {
			s.log.Warn("embedding job claim failed", "component", "indexing")
		}
		timer.Reset(2 * time.Second)
	}
}

func (s *Service) executing(ctx context.Context, item job) (context.Context, func()) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	s.runningMu.Lock()
	if s.running[item.Owner] == nil {
		s.running[item.Owner] = make(map[string]runningJob)
	}
	s.running[item.Owner][item.Lease] = runningJob{generation: item.Generation, cancel: cancel}
	s.runningMu.Unlock()
	return ctx, func() {
		cancel()
		s.runningMu.Lock()
		defer s.runningMu.Unlock()
		delete(s.running[item.Owner], item.Lease)
		if len(s.running[item.Owner]) == 0 {
			delete(s.running, item.Owner)
		}
	}
}

func (s *Service) execute(parent context.Context, item job) {
	ctx, end := s.executing(parent, item)
	defer end()
	err := s.process(ctx, item)
	if err == nil {
		// Keep the most recently changed account warm. PostgreSQL remains
		// authoritative and validates every index generation on reads.
		_, _, _ = s.loadIndex(ctx, item.Owner)
		return
	}
	if errors.Is(err, ErrStaleJob) || parent.Err() != nil {
		return
	}
	code, terminal := "processing_failed", false
	switch {
	case errors.Is(err, ErrEmbedding):
		code, terminal = "incompatible_dimensions", true
	case errors.Is(err, ErrChunkLimits):
		code, terminal = "chunk_budget", true
	case errors.Is(err, localai.ErrInvalid), errors.Is(err, ErrConfiguration), errors.Is(err, localai.ErrModel):
		code, terminal = "model_configuration", true
	case errors.Is(err, localai.ErrDestination), errors.Is(err, localai.ErrCredentials):
		code, terminal = "provider_configuration", true
	case errors.Is(err, localai.ErrResponse):
		code = "provider_response"
	case errors.Is(err, localai.ErrUnavailable), errors.Is(err, localai.ErrBusy):
		code = "provider_unavailable"
	case errors.Is(err, context.DeadlineExceeded):
		code = "timeout"
	case errors.Is(err, context.Canceled):
		return
	}
	report, cancel := context.WithTimeout(parent, 4*time.Second)
	defer cancel()
	if err := s.fail(report, item, code, terminal); err != nil && parent.Err() == nil && s.log != nil {
		s.log.Warn("embedding job status could not be recorded", "component", "indexing")
	}
}

func (s *Service) process(ctx context.Context, item job) error {
	profile, err := readProfile(ctx, s.db, item.Owner)
	if errors.Is(err, ErrNoProfile) || err == nil && (!profile.Active || profile.generation != item.Generation) {
		return ErrStaleJob
	}
	if err != nil {
		return err
	}
	settings, err := selectedProvider(ctx, s.db, item.Owner, profile.Provider)
	if err != nil {
		return err
	}
	if settings.EmbeddingModel != profile.Model {
		return ErrStaleJob
	}
	document, err := currentSource(ctx, s.db, item)
	if err != nil {
		return err
	}
	chunks, err := makeChunks(document, profile, settings.ContextWindow)
	if err != nil {
		return err
	}
	reused, err := s.reuse(ctx, item.Owner, profile, chunks)
	if err != nil {
		return err
	}
	// Reserve each distinct content hash once, including repeated chunks in
	// this source. Results are persisted only after a second source check.
	var missing []Chunk
	seen := make(map[[32]byte]bool)
	for _, chunk := range chunks {
		if _, ok := reused[chunk.Hash]; !ok && !seen[chunk.Hash] {
			missing = append(missing, chunk)
			seen[chunk.Hash] = true
		}
	}
	used := 0
	for _, entry := range reused {
		used += len(entry.encoded)
	}
	if used > jobMemoryBytes {
		return ErrChunkLimits
	}
	dimensions := profile.Dimensions
	for len(missing) != 0 {
		var batch []string
		size := 0
		for len(batch) < len(missing) && len(batch) < localai.MaxBatch {
			input := missing[len(batch)].EmbeddingText()
			if len(batch) > 0 && size+len(input) > 240<<10 {
				break
			}
			batch = append(batch, input)
			size += len(input)
		}
		vectors, err := s.embedder.EmbedFor(ctx, item.Owner, profile.Provider, settings, batch)
		if err != nil {
			return err
		}
		if len(vectors) != len(batch) {
			return ErrEmbedding
		}
		for i, vector := range vectors {
			if dimensions == 0 {
				dimensions = len(vector)
			}
			if len(vector) != dimensions {
				return ErrEmbedding
			}
			encoded, err := EncodeVector(vector)
			if err != nil {
				return err
			}
			used += len(encoded)
			if used > jobMemoryBytes {
				return ErrChunkLimits
			}
			reused[missing[i].Hash] = prepared{encoded: encoded, dimension: dimensions}
		}
		missing = missing[len(batch):]
	}
	result := make([]prepared, 0, len(chunks))
	used = 0
	for _, chunk := range chunks {
		vector := reused[chunk.Hash]
		used += len(vector.encoded)
		if used > jobMemoryBytes {
			return ErrChunkLimits
		}
		vector.chunk = chunk
		result = append(result, vector)
	}
	return s.finish(ctx, item, profile, document, result)
}
