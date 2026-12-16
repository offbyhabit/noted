package localai

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"
)

const (
	Ollama           = "ollama"
	LMStudio         = "lm-studio"
	OpenAICompatible = "openai-compatible"
	MaxBatch         = 32
	MaxDimensions    = 8192
	maxResponse      = 4 << 20
)

var (
	ErrInvalid     = errors.New("invalid local provider configuration or request")
	ErrMissing     = errors.New("local provider not found")
	ErrBusy        = errors.New("local provider concurrency limit reached")
	ErrUnavailable = errors.New("local provider is unavailable")
	ErrCredentials = errors.New("local provider authentication failed")
	ErrResponse    = errors.New("local provider returned an invalid response")
	ErrModel       = errors.New("requested model is not configured")
)

type Settings struct {
	Name           string  `json:"name"`
	Kind           string  `json:"kind"`
	Endpoint       string  `json:"endpoint"`
	ChatModel      string  `json:"chatModel"`
	EmbeddingModel string  `json:"embeddingModel"`
	ContextWindow  int     `json:"contextWindow"`
	MaxOutput      int     `json:"maxOutput"`
	Temperature    float64 `json:"temperature"`
	TimeoutSeconds int     `json:"timeoutSeconds"`
	Concurrency    int     `json:"concurrency"`
}

type Provider struct {
	ID string `json:"id"`
	Settings
	CredentialConfigured bool  `json:"credentialConfigured"`
	UpdatedAt            int64 `json:"updatedAt"`
}

type Model struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Capability    string `json:"capability"`
	ContextWindow int    `json:"contextWindow,omitempty"`
}

type Health struct {
	Models                  []Model `json:"models"`
	LatencyMS               float64 `json:"latencyMs"`
	ChatModelAvailable      bool    `json:"chatModelAvailable"`
	EmbeddingModelAvailable bool    `json:"embeddingModelAvailable"`
}

type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type Usage struct {
	Prompt int `json:"promptTokens"`
	Output int `json:"outputTokens"`
}

type ChatResult struct {
	Text         string `json:"text"`
	FinishReason string `json:"finishReason,omitempty"`
	Usage        *Usage `json:"usage,omitempty"`
}

type Adapter interface {
	Models(context.Context) ([]Model, error)
	Chat(context.Context, []Message, func(string) error) (ChatResult, error)
	Embed(context.Context, []string) ([][]float32, error)
}

func validText(value string, maxLength int) bool {
	return len(value) <= maxLength && !strings.ContainsAny(value, "\x00\r\n")
}

func (s Settings) validate(policy *Policy) (Settings, error) {
	s.Name, s.ChatModel, s.EmbeddingModel = strings.TrimSpace(s.Name), strings.TrimSpace(s.ChatModel), strings.TrimSpace(s.EmbeddingModel)
	if s.Name == "" || !validText(s.Name, 120) ||
		s.Kind != Ollama && s.Kind != LMStudio && s.Kind != OpenAICompatible ||
		!validText(s.ChatModel, 200) || !validText(s.EmbeddingModel, 200) ||
		s.ContextWindow < 256 || s.ContextWindow > 262144 || s.MaxOutput < 1 || s.MaxOutput > min(16384, s.ContextWindow-64) ||
		math.IsNaN(s.Temperature) || s.Temperature < 0 || s.Temperature > 2 ||
		s.TimeoutSeconds < 3 || s.TimeoutSeconds > 180 || s.Concurrency < 1 || s.Concurrency > 8 {
		return Settings{}, ErrInvalid
	}
	approved, err := policy.approvedOrigin(s.Endpoint)
	if err != nil {
		return Settings{}, err
	}
	s.Endpoint = approved.origin.String()
	return s, nil
}

func validateMessages(settings Settings, messages []Message) error {
	if settings.ChatModel == "" {
		return ErrModel
	}
	if len(messages) == 0 || len(messages) > 100 || messages[len(messages)-1].Role != "user" {
		return ErrInvalid
	}
	var bytes int
	for _, message := range messages {
		if message.Role != "user" && message.Role != "assistant" && message.Role != "system" ||
			message.Content == "" || strings.ContainsRune(message.Content, 0) {
			return ErrInvalid
		}
		bytes += len(message.Content)
	}
	// This is a conservative request-size budget, independent of the model's
	// actual tokenizer. The provider enforces its own context window.
	if bytes > 384<<10 || (bytes+2)/3+len(messages)*8+settings.MaxOutput > settings.ContextWindow {
		return ErrInvalid
	}
	return nil
}

func verifyVectors(vectors [][]float32, count int) ([][]float32, error) {
	if count < 1 || len(vectors) != count {
		return nil, ErrResponse
	}
	dimensions := len(vectors[0])
	if dimensions < 1 || dimensions > MaxDimensions {
		return nil, ErrResponse
	}
	for _, vector := range vectors {
		if len(vector) != dimensions {
			return nil, ErrResponse
		}
		nonzero := false
		for _, component := range vector {
			if math.IsNaN(float64(component)) || math.IsInf(float64(component), 0) {
				return nil, ErrResponse
			}
			nonzero = nonzero || component != 0
		}
		if !nonzero {
			return nil, ErrResponse
		}
	}
	return vectors, nil
}

func timeLimit(ctx context.Context, settings Settings) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, time.Duration(settings.TimeoutSeconds)*time.Second)
}
