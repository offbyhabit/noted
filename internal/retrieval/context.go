package retrieval

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"noted/internal/indexing"
	"noted/internal/search"
)

func buildContext(ctx context.Context, tx *sql.Tx, owner string, request Request, ranks map[Ref]*candidate,
	notes map[string]noteRef, graphs map[string]*graph, diagnostic Diagnostics) (Result, error) {
	result := Result{Sources: []Source{}, Diagnostics: diagnostic}
	payload, err := result.ContextData()
	if err != nil {
		return Result{}, err
	}
	used := len(payload)
	seen := make(map[string]bool)
	for _, item := range sortedCandidates(ranks) {
		if err := ctx.Err(); err != nil {
			return Result{}, err
		}
		if len(result.Sources) == request.Config.TopK {
			break
		}
		if item.Score < request.Config.MinScore || liveRevision(item.Ref, notes, graphs) == 0 {
			continue
		}
		src, err := materialize(ctx, tx, owner, request.Query, item, notes, graphs)
		if err != nil {
			return Result{}, err
		}
		key := src.Title + "\x00" + src.Markdown
		if seen[key] {
			continue
		}
		separatorBytes := 0
		if len(result.Sources) > 0 {
			separatorBytes = 1
		}
		fitted, size, err := fitSource(src, request.Config.ContextTokens-used-separatorBytes)
		if err != nil {
			return Result{}, err
		}
		if size == 0 {
			result.Diagnostics.ContextLimited = true
			continue
		}
		if fitted.Markdown != src.Markdown {
			result.Diagnostics.ContextLimited = true
		}
		seen[key] = true
		result.Sources = append(result.Sources, fitted)
		used += separatorBytes + size
	}
	result.Diagnostics.ContextBytes = used
	result.Diagnostics.ContextTokens = used
	return result, nil
}

func materialize(ctx context.Context, tx *sql.Tx, owner, query string, item *candidate,
	notes map[string]noteRef, graphs map[string]*graph) (Source, error) {
	src := Source{Ref: item.Ref, Revision: liveRevision(item.Ref, notes, graphs), Score: item.Score, Exact: item.Exact,
		LexicalRank: item.LexicalRank, SemanticRank: item.SemanticRank, Path: item.Path}
	var text string
	var tail bool
	switch item.Kind {
	case "note":
		src.Title = notes[item.ID].Title
		if item.Match == nil {
			err := tx.QueryRowContext(ctx, `SELECT left(data->>'body',$4), length(data->>'body')>$4
				FROM notes WHERE owner=$1 AND id=$2 AND revision=$3 AND data->>'state'='active'`,
				owner, item.ID, src.Revision, maxSourceRunes).Scan(&text, &tail)
			if err != nil {
				return Source{}, err
			}
		}
	case "node":
		node := graphs[item.Graph].Nodes[item.ID]
		src.Title, text = node.Title, node.Markdown
		if node.Description != "" {
			text = node.Description + "\n\n" + text
		}
	case "graph":
		g := graphs[item.ID]
		src.Title, text = g.Title, g.Description
	}
	if match := item.Match; match != nil {
		src.Chunk, src.Markdown, src.Headings = match.Chunk, match.Markdown, match.Headings
		src.Start, src.End, src.Similarity = match.Start, match.End, &match.Similarity
		return src, nil
	}
	chunk := bestExcerpt(text, query)
	src.Markdown, src.Headings, src.Start, src.End = chunk.Text, chunk.Heading, chunk.Start, chunk.End
	src.Truncated = tail || chunk.Start != 0 || chunk.End < len(text)
	return src, nil
}

func bestExcerpt(text, query string) indexing.Chunk {
	const excerptBytes = 1800
	if len(text) <= excerptBytes {
		return indexing.Chunk{Text: text, End: len(text)}
	}
	chunks, err := indexing.ChunkMarkdown(text, excerptBytes, 0)
	if err != nil || len(chunks) == 0 {
		end := runeBoundary(text, excerptBytes)
		return indexing.Chunk{Text: text[:end], End: end}
	}
	queryTerms := idSet(search.QueryTerms(query))
	best, most := chunks[0], -1
	for _, part := range chunks {
		score := 0
		for _, term := range search.QueryTerms(strings.Join(part.Heading, " ") + " " + part.Text) {
			if queryTerms[term] {
				score++
			}
		}
		if score > most {
			best, most = part, score
		}
	}
	return best
}

func fitSource(src Source, limit int) (Source, int, error) {
	size, err := encodedSize(src)
	if err != nil || size <= limit {
		return src, size, err
	}
	full := src.Markdown
	src.Markdown, src.End, src.Truncated = "", src.Start, true
	base, err := encodedSize(src)
	if err != nil || base > limit || full != "" && limit-base < min(48, len(full)) {
		return Source{}, 0, err
	}
	low, high := 0, min(len(full), limit-base)
	for low < high {
		middle := (low + high + 1) / 2
		end := runeBoundary(full, middle)
		src.Markdown, src.End = full[:end], src.Start+end
		size, err := encodedSize(src)
		if err != nil {
			return Source{}, 0, err
		}
		if size > limit {
			high = middle - 1
		} else {
			low = middle
		}
	}
	end := runeBoundary(full, low)
	if end == 0 && full != "" {
		return Source{}, 0, nil
	}
	src.Markdown, src.End = full[:end], src.Start+end
	size, err = encodedSize(src)
	return src, size, err
}

func runeBoundary(text string, end int) int {
	for end < len(text) && !utf8.RuneStart(text[end]) {
		end--
	}
	return end
}

func encodedSize(source Source) (int, error) {
	value, err := json.Marshal(source)
	return len(value), err
}
