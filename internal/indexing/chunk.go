package indexing

import (
	"crypto/sha256"
	"errors"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

var ErrChunkLimits = errors.New("knowledge chunk limits exceeded")

const maxChunks = 4096

type Chunk struct {
	Text     string
	Heading  []string
	Kind     string
	Language string
	Start    int
	End      int
	Hash     [32]byte
}

func (c Chunk) EmbeddingText() string {
	prefix := boundedPrefix(strings.Join(c.Heading, " / "), 400)
	if c.Language != "" {
		if prefix != "" {
			prefix += "\n"
		}
		prefix += "Code language: " + c.Language
	}
	if prefix == "" {
		return c.Text
	}
	return prefix + "\n\n" + c.Text
}

type line struct {
	start, end int
	text       string
}

type span struct {
	start, end int
	heading    []string
	kind       string
	language   string
}

func sourceLines(source string) []line {
	lines := make([]line, 0, min(strings.Count(source, "\n")+1, 4096))
	offset := 0
	for text := range strings.SplitAfterSeq(source, "\n") {
		if text == "" {
			break
		}
		lines = append(lines, line{start: offset, end: offset + len(text), text: strings.TrimRight(text, "\r\n")})
		offset += len(text)
	}
	return lines
}

func fence(text string) (byte, int, string) {
	trimmed := strings.TrimLeft(text, " ")
	if len(text)-len(trimmed) > 3 || len(trimmed) < 3 || trimmed[0] != '`' && trimmed[0] != '~' {
		return 0, 0, ""
	}
	count := 1
	for count < len(trimmed) && trimmed[count] == trimmed[0] {
		count++
	}
	info := strings.TrimSpace(trimmed[count:])
	if count < 3 || trimmed[0] == '`' && strings.ContainsRune(info, '`') {
		return 0, 0, ""
	}
	return trimmed[0], count, info
}

func heading(text string) (int, string) {
	left := strings.TrimLeft(text, " ")
	if len(text)-len(left) > 3 {
		return 0, ""
	}
	count := 0
	for count < len(left) && left[count] == '#' {
		count++
	}
	if count < 1 || count > 6 || count < len(left) && left[count] != ' ' && left[count] != '\t' {
		return 0, ""
	}
	title := strings.TrimSpace(left[count:])
	tail := strings.TrimRight(title, "#")
	if strings.HasSuffix(tail, " ") || strings.HasSuffix(tail, "\t") {
		title = strings.TrimSpace(tail)
	}
	return count, title
}

func underline(text string) int {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || len(text)-len(strings.TrimLeft(text, " ")) > 3 {
		return 0
	}
	switch {
	case strings.Trim(trimmed, "=") == "":
		return 1
	case strings.Trim(trimmed, "-") == "":
		return 2
	default:
		return 0
	}
}

func tableRule(text string) bool {
	trims := strings.Trim(strings.TrimSpace(text), "|")
	if trims == "" {
		return false
	}
	for cell := range strings.SplitSeq(trims, "|") {
		cell = strings.Trim(strings.TrimSpace(cell), ":")
		if cell == "" || strings.Trim(cell, "-") != "" {
			return false
		}
	}
	return true
}

func boundedPrefix(text string, size int) string {
	if len(text) <= size {
		return text
	}
	for size > 0 && !utf8.RuneStart(text[size]) {
		size--
	}
	return text[:size]
}

func pathFor(titles [6]string) []string {
	path := make([]string, 0, 6)
	for _, title := range titles {
		if title != "" {
			path = append(path, title)
		}
	}
	return path
}

func blocks(source string) []span {
	lines := sourceLines(source)
	var result []span
	var titles [6]string
	for i := 0; i < len(lines); {
		if strings.TrimSpace(lines[i].text) == "" {
			i++
			continue
		}
		start := i
		kind, language := "prose", ""
		if marker, length, info := fence(lines[i].text); length != 0 {
			kind = "code"
			if fields := strings.Fields(info); len(fields) > 0 {
				language = boundedPrefix(fields[0], 80)
			}
			i++
			for i < len(lines) {
				closeMarker, closeLength, closeInfo := fence(lines[i].text)
				i++
				if closeMarker == marker && closeLength >= length && closeInfo == "" {
					break
				}
			}
		} else if level, title := heading(lines[i].text); level != 0 {
			clear(titles[level-1:])
			titles[level-1] = boundedPrefix(title, 240)
			i++
		} else if i+1 < len(lines) && underline(lines[i+1].text) != 0 {
			level := underline(lines[i+1].text)
			clear(titles[level-1:])
			titles[level-1] = boundedPrefix(strings.TrimSpace(lines[i].text), 240)
			i += 2
		} else if i+1 < len(lines) && strings.Contains(lines[i].text, "|") && tableRule(lines[i+1].text) {
			kind = "table"
			i += 2
			for i < len(lines) && strings.Contains(lines[i].text, "|") && strings.TrimSpace(lines[i].text) != "" {
				i++
			}
		} else {
			i++
			for i < len(lines) && strings.TrimSpace(lines[i].text) != "" {
				_, opening, _ := fence(lines[i].text)
				level, _ := heading(lines[i].text)
				if opening != 0 || level != 0 || i+1 < len(lines) && strings.Contains(lines[i].text, "|") && tableRule(lines[i+1].text) {
					break
				}
				i++
			}
		}
		result = append(result, span{start: lines[start].start, end: lines[i-1].end, heading: pathFor(titles), kind: kind, language: language})
	}
	return result
}

// boundary prefers a line, then a word, and finally a UTF-8 character boundary.
func boundary(text string, size int) int {
	prefix := boundedPrefix(text, size)
	if newline := strings.LastIndexByte(prefix, '\n'); newline >= len(prefix)/2 && newline >= 0 {
		return newline + 1
	}
	if space := strings.LastIndexFunc(prefix, unicode.IsSpace); space >= len(prefix)/2 && space > 0 {
		return space
	}
	return len(prefix)
}

// ChunkMarkdown maps each chunk back to exact UTF-8 byte offsets in the source.
// Ordinary paragraphs share chunks. Fences and tables stay together whenever
// they fit the provider's byte budget.
func ChunkMarkdown(source string, size, overlap int) ([]Chunk, error) {
	if size < 256 || size > 65536 || overlap < 0 || overlap > size/3 || !utf8.ValidString(source) {
		return nil, ErrChunkLimits
	}
	var result []Chunk
	add := func(block span) {
		chunk := Chunk{Text: source[block.start:block.end], Heading: block.heading, Kind: block.kind,
			Language: block.language, Start: block.start, End: block.end}
		if strings.TrimSpace(chunk.Text) != "" {
			chunk.Hash = sha256.Sum256([]byte(chunk.EmbeddingText()))
			result = append(result, chunk)
		}
	}
	var current span
	for _, block := range blocks(source) {
		if block.kind != "prose" || block.end-block.start > size {
			if current.end > current.start {
				add(current)
				current = span{}
			}
			for block.end-block.start > size {
				piece := block
				piece.end = block.start + boundary(source[block.start:block.end], size)
				add(piece)
				block.start = piece.end
			}
			add(block)
		} else if current.end == current.start {
			current = block
		} else if slices.Equal(current.heading, block.heading) && block.end-current.start <= size {
			current.end = block.end
		} else {
			add(current)
			if overlap > 0 && slices.Equal(current.heading, block.heading) && current.end < block.end {
				start := max(current.start, current.end-overlap)
				for start < current.end && !utf8.RuneStart(source[start]) {
					start++
				}
				if start < current.end && block.end-start <= size {
					for start < current.end && !strings.ContainsRune(" \t\r\n", rune(source[start])) {
						start++
					}
					if start < current.end {
						block.start = start
					}
				}
			}
			current = block
		}
		if len(result) > maxChunks {
			return nil, ErrChunkLimits
		}
	}
	if current.end > current.start {
		add(current)
	}
	if len(result) > maxChunks {
		return nil, ErrChunkLimits
	}
	return result, nil
}
