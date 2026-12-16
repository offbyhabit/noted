// Package aiworkspace manages durable local conversations and builds prompts
// from the same retrieval service used by the Context Playground.
package aiworkspace

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"noted/internal/localai"
	"noted/internal/retrieval"
)

var (
	ErrInput    = errors.New("invalid conversation input")
	ErrMissing  = errors.New("conversation not found")
	ErrConflict = errors.New("conversation changed or already has a response in progress")
	ErrDisabled = errors.New("local chat is unavailable")
	ErrBudget   = errors.New("the request exceeds the selected model context budget")
)

const (
	maxInput   = 8192
	maxOutput  = 128 << 10
	maxTurns   = 150
	maxHistory = 24
	maxThreads = 300
	lease      = 4 * time.Minute
)

type Selection struct {
	Provider  string           `json:"providerId,omitempty"`
	Model     string           `json:"model,omitempty"`
	Knowledge bool             `json:"useKnowledge"`
	Scope     retrieval.Scope  `json:"scope"`
	Config    retrieval.Config `json:"config"`
}

type Conversation struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Selection Selection `json:"selection"`
	CreatedAt int64     `json:"createdAt"`
	UpdatedAt int64     `json:"updatedAt"`
}

type Message struct {
	ID        string            `json:"id"`
	Role      string            `json:"role"`
	State     string            `json:"state"`
	Text      string            `json:"text"`
	Model     string            `json:"model,omitempty"`
	Context   *retrieval.Result `json:"context,omitempty"`
	LatencyMS float64           `json:"inferenceMs"`
	Failure   string            `json:"error,omitempty"`
	CreatedAt int64             `json:"createdAt"`
}

type Detail struct {
	Conversation
	Messages []Message `json:"messages"`
}

type Request struct {
	Selection
	Text      string `json:"text,omitempty"`
	RequestID string `json:"requestId,omitempty"`
	RetryID   string `json:"retryMessageId,omitempty"`
}

type Preview struct {
	Context        retrieval.Result  `json:"context"`
	Prompt         []localai.Message `json:"prompt"`
	Query          string            `json:"query,omitempty"`
	Model          string            `json:"model,omitempty"`
	ModelContext   int               `json:"modelContext,omitempty"`
	ReservedOutput int               `json:"reservedOutput,omitempty"`
}

type Report struct {
	Model     string         `json:"model"`
	LatencyMS float64        `json:"inferenceMs"`
	Usage     *localai.Usage `json:"usage,omitempty"`
}

type Emit func(string, any) error

type Service struct {
	db        *sql.DB
	retriever *retrieval.Service
	providers *localai.Service
}

func New(db *sql.DB, retriever *retrieval.Service, providers *localai.Service) *Service {
	return &Service{db: db, retriever: retriever, providers: providers}
}

type reader interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}
