package indexing

import (
	"errors"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestMarkdownChunksPreserveHeadingsFencesTablesAndSourceOffsets(t *testing.T) {
	source := "# Runbook\r\n\r\n## Restore\r\n\r\nCheck the backup before applying the change.\r\n\r\n" +
		"~~~go\r\nfunc main() {\r\n    println(\"hello\")\r\n}\r\n~~~\r\n\r\n" +
		"| Phase | Result |\n| :--- | ---: |\n| Recovery | Ready |\n\n" +
		"## Repair\n\n" + strings.Repeat("Čuvanje podataka 世界. ", 35)
	chunks, err := ChunkMarkdown(source, 256, 40)
	if err != nil || len(chunks) < 5 {
		t.Fatalf("chunk count %d, error %v", len(chunks), err)
	}
	var table, fence bool
	for _, chunk := range chunks {
		if source[chunk.Start:chunk.End] != chunk.Text || !utf8.ValidString(chunk.Text) || len(chunk.Text) > 256 {
			t.Fatalf("chunk offsets or limits are wrong: start=%d end=%d", chunk.Start, chunk.End)
		}
		switch chunk.Kind {
		case "code":
			fence = chunk.Language == "go" && strings.HasSuffix(chunk.Text, "~~~\r\n") && slices.Equal(chunk.Heading, []string{"Runbook", "Restore"})
		case "table":
			table = strings.Contains(chunk.Text, "| Recovery | Ready |") && slices.Equal(chunk.Heading, []string{"Runbook", "Restore"})
		}
	}
	if !table || !fence || !slices.Equal(chunks[len(chunks)-1].Heading, []string{"Runbook", "Repair"}) {
		t.Fatal("structured Markdown boundaries were lost")
	}
	repeated, err := ChunkMarkdown(source, 256, 40)
	if err != nil || !reflect.DeepEqual(chunks, repeated) {
		t.Fatal("chunking is not deterministic")
	}
	if _, err := ChunkMarkdown(source, 256, 100); !errors.Is(err, ErrChunkLimits) {
		t.Fatal("oversized overlap accepted")
	}
}

func TestVersionedVectorEncoding(t *testing.T) {
	vector := []float32{1.5, 0, -9.2}
	encoded, err := EncodeVector(vector)
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := DecodeVector(encoded, len(vector), EncodingVersion)
	if err != nil || !reflect.DeepEqual(vector, decoded) {
		t.Fatalf("round trip: %v (%v)", decoded, err)
	}
	if _, err := DecodeVector(encoded, 1, EncodingVersion); !errors.Is(err, ErrEmbedding) {
		t.Fatal("mismatched dimensions accepted")
	}
	if _, err := DecodeVector(encoded, len(vector), 2); !errors.Is(err, ErrEmbedding) {
		t.Fatal("unknown encoding accepted")
	}
	if _, err := EncodeVector([]float32{float32(math.Inf(1)), 1}); !errors.Is(err, ErrEmbedding) {
		t.Fatal("non-finite vector accepted")
	}
}
