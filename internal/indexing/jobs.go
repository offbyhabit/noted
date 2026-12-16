package indexing

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"noted/internal/knowledge"
	"noted/internal/notes"
	"noted/internal/postgresdb"
)

const maxAttempts = 5

type job struct {
	Owner, ID, Generation, Kind, Graph, Source, Lease string
	Revision, Epoch                                   int64
	Attempts                                          int
}

type source struct {
	Title    string       `json:"title"`
	FolderID string       `json:"folderId,omitempty"`
	TagIDs   []string     `json:"tagIds,omitempty"`
	Linked   []linkedNote `json:"linkedNotes,omitempty"`
	Graph    string       `json:"graphId,omitempty"`
	Kind     string       `json:"sourceKind"`
	ID       string       `json:"sourceId"`
	Markdown string       `json:"-"`
}

type linkedNote struct {
	ID       string `json:"id"`
	Revision int64  `json:"revision"`
}

type prepared struct {
	chunk     Chunk
	encoded   []byte
	dimension int
}

func (s *Service) claim(ctx context.Context) (job, error) {
	var item job
	// Each claim is one statement and releases its row locks before inference.
	err := s.db.QueryRowContext(ctx, `WITH candidate AS (
		SELECT j.owner,j.id FROM embedding_jobs j JOIN embedding_profiles p
			ON p.owner=j.owner AND p.generation=j.generation AND p.active
		WHERE j.attempts<$1 AND (
			(j.state='queued' AND j.available_at<=now()) OR (j.state='running' AND j.lease_until<now())
		)
		ORDER BY coalesce(j.lease_until,j.available_at),j.owner,j.id
		FOR UPDATE OF j SKIP LOCKED LIMIT 1
	)
	UPDATE embedding_jobs j SET state='running',attempts=j.attempts+1,lease=$2,
		lease_until=now()+interval '4 minutes',updated_at=now()
	FROM candidate WHERE j.owner=candidate.owner AND j.id=candidate.id
	RETURNING j.owner,j.id,j.generation,j.kind,j.graph,j.source,j.lease,j.revision,j.epoch,j.attempts`,
		maxAttempts, uuid.NewString()).Scan(&item.Owner, &item.ID, &item.Generation, &item.Kind, &item.Graph,
		&item.Source, &item.Lease, &item.Revision, &item.Epoch, &item.Attempts)
	return item, err
}

func (s *Service) reap(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `UPDATE embedding_jobs SET state='failed',failure='lease_expired',
		lease=NULL,lease_until=NULL,updated_at=now() WHERE state='running' AND attempts>=$1 AND lease_until<now()`, maxAttempts)
	return err
}

func currentSource(ctx context.Context, db reader, item job) (source, error) {
	var raw, links []byte
	var revision int64
	var err error
	switch item.Kind {
	case "note":
		err = db.QueryRowContext(ctx, "SELECT revision,data FROM notes WHERE owner=$1 AND id=$2 AND data->>'state'='active'",
			item.Owner, item.Source).Scan(&revision, &raw)
	case "node":
		err = db.QueryRowContext(ctx, `SELECT node.revision,node.data,coalesce((
			SELECT jsonb_agg(jsonb_build_object('id',n.id,'revision',n.revision) ORDER BY n.id)
			FROM knowledge_sources links JOIN notes n ON n.owner=links.owner AND n.id=links.note
			WHERE links.owner=node.owner AND links.graph=node.graph AND links.node=node.id AND n.data->>'state'='active'
		),'[]'::jsonb) FROM knowledge_nodes node WHERE node.owner=$1 AND node.graph=$2 AND node.id=$3`,
			item.Owner, item.Graph, item.Source).Scan(&revision, &raw, &links)
	default:
		return source{}, ErrConfiguration
	}
	if errors.Is(err, sql.ErrNoRows) || err == nil && revision != item.Revision {
		return source{}, ErrStaleJob
	}
	if err != nil {
		return source{}, err
	}
	result := source{Kind: item.Kind, ID: item.Source}
	if item.Kind == "note" {
		var data notes.Data
		if err := json.Unmarshal(raw, &data); err != nil {
			return source{}, err
		}
		result.Title, result.Markdown, result.FolderID, result.TagIDs = data.Title, data.Body, data.FolderID, data.TagIDs
		return result, nil
	}
	var node knowledge.Node
	if err := json.Unmarshal(raw, &node); err != nil {
		return source{}, err
	}
	result.Title, result.Markdown, result.Graph, result.TagIDs = node.Title, node.Markdown, item.Graph, node.TagIDs
	if node.Description != "" {
		result.Markdown = node.Description + "\n\n" + result.Markdown
	}
	if err := json.Unmarshal(links, &result.Linked); err != nil {
		return source{}, err
	}
	return result, nil
}

func (s *Service) reuse(ctx context.Context, owner string, profile Profile, chunks []Chunk) (map[[32]byte]prepared, error) {
	reused := make(map[[32]byte]prepared)
	hashes := make([][]byte, 0, len(chunks))
	for _, chunk := range chunks {
		hashes = append(hashes, chunk.Hash[:])
	}
	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT ON (content_hash) content_hash,dimensions,encoding,vector
		FROM knowledge_embeddings WHERE owner=$1 AND generation=$2 AND provider=$3 AND model=$4
		AND content_hash=ANY($5::bytea[]) ORDER BY content_hash,created_at DESC,id`,
		owner, profile.generation, profile.Provider, profile.Model, hashes)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	used := 0
	for rows.Next() {
		var hash, vector []byte
		var dimensions, version int
		if err := rows.Scan(&hash, &dimensions, &version, &vector); err != nil {
			return nil, err
		}
		if len(hash) == 32 && version == EncodingVersion && dimensions == profile.Dimensions {
			if _, err := DecodeVector(vector, dimensions, version); err == nil {
				used += len(vector)
				if used > jobMemoryBytes {
					return nil, ErrChunkLimits
				}
				reused[[32]byte(hash)] = prepared{encoded: vector, dimension: dimensions}
			}
		}
	}
	return reused, rows.Err()
}

func makeChunks(document source, profile Profile, contextWindow int) ([]Chunk, error) {
	size := min(profile.Bytes, contextWindow*3-500)
	if size < 256 {
		return nil, ErrChunkLimits
	}
	markdown := document.Markdown
	if strings.TrimSpace(markdown) == "" {
		markdown = document.Title
	}
	chunks, err := ChunkMarkdown(markdown, size, min(profile.Overlap, size/3))
	if err != nil {
		return nil, err
	}
	for index := range chunks {
		chunk := &chunks[index]
		if document.Title != "" && markdown != document.Title {
			chunk.Heading = append([]string{boundedPrefix(document.Title, 160)}, chunk.Heading...)
		}
		chunk.Hash = sha256.Sum256([]byte(chunk.EmbeddingText()))
		if len(chunk.EmbeddingText()) > contextWindow*3 {
			return nil, ErrChunkLimits
		}
	}
	return chunks, nil
}

func (s *Service) finish(ctx context.Context, item job, expected Profile, document source, chunks []prepared) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, item.Owner); err != nil {
		return err
	}
	current, err := readProfile(ctx, tx, item.Owner)
	if errors.Is(err, ErrNoProfile) || err == nil && (!current.Active || current.generation != expected.generation) {
		return ErrStaleJob
	}
	if err != nil {
		return err
	}
	var lease string
	err = tx.QueryRowContext(ctx, `SELECT lease FROM embedding_jobs WHERE owner=$1 AND id=$2 AND generation=$3 AND epoch=$4
		AND revision=$5 AND state='running' AND lease=$6 AND lease_until>now() FOR UPDATE`,
		item.Owner, item.ID, item.Generation, item.Epoch, item.Revision, item.Lease).Scan(&lease)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrStaleJob
	}
	if err != nil {
		return err
	}
	if _, err := currentSource(ctx, tx, item); err != nil {
		return err
	}
	for _, chunk := range chunks {
		if current.Dimensions == 0 {
			current.Dimensions = chunk.dimension
		}
		if chunk.dimension != current.Dimensions {
			return ErrEmbedding
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM knowledge_chunks WHERE owner=$1 AND job=$2", item.Owner, item.ID); err != nil {
		return err
	}
	metadata, err := json.Marshal(document)
	if err != nil {
		return err
	}
	for ordinal, piece := range chunks {
		chunkID := uuid.NewString()
		headings, _ := json.Marshal(piece.chunk.Heading)
		if _, err := tx.ExecContext(ctx, `INSERT INTO knowledge_chunks(owner,id,job,epoch,source_revision,ordinal,byte_start,byte_end,
			block,language,headings,metadata,markdown,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
			item.Owner, chunkID, item.ID, item.Epoch, item.Revision, ordinal, piece.chunk.Start, piece.chunk.End, piece.chunk.Kind,
			piece.chunk.Language, string(headings), string(metadata), piece.chunk.Text, piece.chunk.Hash[:]); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO knowledge_embeddings(owner,id,chunk,provider,model,generation,dimensions,encoding,content_hash,vector)
			VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, item.Owner, uuid.NewString(), chunkID, expected.Provider,
			expected.Model, expected.generation, piece.dimension, EncodingVersion, piece.chunk.Hash[:], piece.encoded); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE embedding_profiles SET dimensions=NULLIF($1,0),index_version=index_version+1 WHERE owner=$2`,
		current.Dimensions, item.Owner); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE embedding_jobs SET state='done',failure='',lease=NULL,lease_until=NULL,updated_at=now()
		WHERE owner=$1 AND id=$2`, item.Owner, item.ID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Service) fail(ctx context.Context, item job, code string, terminal bool) error {
	delay := time.Duration(1<<min(item.Attempts, 8)) * 5 * time.Second
	_, err := s.db.ExecContext(ctx, `UPDATE embedding_jobs SET state=CASE WHEN $5 THEN 'failed' ELSE 'queued' END,
		available_at=now()+$6*interval '1 second',failure=$7,lease=NULL,lease_until=NULL,updated_at=now()
		WHERE owner=$1 AND id=$2 AND epoch=$3 AND lease=$4 AND state='running'`,
		item.Owner, item.ID, item.Epoch, item.Lease, terminal || item.Attempts >= maxAttempts, int64(delay.Seconds()), code)
	return err
}
