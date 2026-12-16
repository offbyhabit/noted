package localai

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

type compatible struct{ connection }

func (c compatible) Models(ctx context.Context) ([]Model, error) {
	if c.settings.Kind == LMStudio {
		models, err := c.lmStudioModels(ctx)
		if !errors.Is(err, errUnsupported) {
			return models, err
		}
	}
	var result struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := c.json(ctx, http.MethodGet, "/v1/models", nil, &result); err != nil {
		return nil, err
	}
	if result.Data == nil || len(result.Data) > 1000 {
		return nil, ErrResponse
	}
	models := make([]Model, 0, len(result.Data))
	for _, row := range result.Data {
		if !decodeModelID(row.ID) {
			return nil, ErrResponse
		}
		models = append(models, Model{ID: row.ID, Name: row.ID, Capability: "unknown"})
	}
	return models, nil
}

func (c compatible) lmStudioModels(ctx context.Context) ([]Model, error) {
	var result struct {
		Models []struct {
			ID            string `json:"key"`
			Name          string `json:"display_name"`
			Type          string `json:"type"`
			ContextWindow int    `json:"max_context_length"`
		} `json:"models"`
	}
	if err := c.json(ctx, http.MethodGet, "/api/v1/models", nil, &result); err != nil {
		return nil, err
	}
	if result.Models == nil || len(result.Models) > 1000 {
		return nil, ErrResponse
	}
	models := make([]Model, 0, len(result.Models))
	for _, row := range result.Models {
		if !decodeModelID(row.ID) || !validText(row.Name, 300) {
			return nil, ErrResponse
		}
		model := Model{ID: row.ID, Name: row.Name, Capability: "other", ContextWindow: row.ContextWindow}
		switch row.Type {
		case "llm":
			model.Capability = "chat"
		case "embedding":
			model.Capability = "embedding"
		}
		models = append(models, model)
	}
	return models, nil
}

type chatResponse struct {
	Choices []struct {
		Message      Message `json:"message"`
		Delta        Message `json:"delta"`
		FinishReason string  `json:"finish_reason"`
	} `json:"choices"`
	Usage *struct {
		Prompt int `json:"prompt_tokens"`
		Output int `json:"completion_tokens"`
	} `json:"usage"`
	Error json.RawMessage `json:"error"`
}

func (c compatible) Chat(ctx context.Context, messages []Message, emit func(string) error) (ChatResult, error) {
	request := map[string]any{"model": c.settings.ChatModel, "messages": messages,
		"max_tokens": c.settings.MaxOutput, "temperature": c.settings.Temperature, "stream": emit != nil}
	if emit == nil {
		var response chatResponse
		if err := c.json(ctx, http.MethodPost, "/v1/chat/completions", request, &response); err != nil {
			return ChatResult{}, err
		}
		if len(response.Choices) != 1 || len(response.Choices[0].Message.Content) > 1<<20 ||
			response.Choices[0].Message.Role != "assistant" || response.hasError() {
			return ChatResult{}, ErrResponse
		}
		choice := response.Choices[0]
		return ChatResult{Text: choice.Message.Content, FinishReason: choice.FinishReason, Usage: response.usage()}, nil
	}
	response, err := c.send(ctx, http.MethodPost, "/v1/chat/completions", request)
	if err != nil {
		return ChatResult{}, err
	}
	defer response.Body.Close()
	return readSSE(ctx, newStream(response.Body), emit)
}

func (r chatResponse) hasError() bool { return len(r.Error) != 0 && string(r.Error) != "null" }

func (r chatResponse) usage() *Usage {
	if r.Usage == nil {
		return nil
	}
	return &Usage{Prompt: r.Usage.Prompt, Output: r.Usage.Output}
}

func readSSE(ctx context.Context, stream stream, emit func(string) error) (ChatResult, error) {
	var result ChatResult
	var content, event strings.Builder
	seen := false
	dispatch := func() (bool, error) {
		payload := event.String()
		event.Reset()
		if payload == "[DONE]" {
			if !seen {
				return false, ErrResponse
			}
			result.Text = content.String()
			return true, nil
		}
		if payload == "" {
			return false, nil
		}
		var chunk chatResponse
		if err := json.Unmarshal([]byte(payload), &chunk); err != nil || len(chunk.Choices) > 1 || chunk.hasError() {
			return false, ErrResponse
		}
		if chunk.Usage != nil {
			result.Usage = chunk.usage()
		}
		if len(chunk.Choices) == 1 {
			seen = true
			choice := chunk.Choices[0]
			if choice.FinishReason != "" {
				result.FinishReason = choice.FinishReason
			}
			if err := appendText(&content, choice.Delta.Content, emit); err != nil {
				return false, err
			}
		}
		return false, nil
	}
	for stream.lines.Scan() {
		if err := stream.check(ctx); err != nil {
			return ChatResult{}, err
		}
		line := stream.lines.Text()
		if line == "" {
			done, err := dispatch()
			if done || err != nil {
				return result, err
			}
		} else if value, ok := strings.CutPrefix(line, "data:"); ok {
			if event.Len()+len(value) > 256<<10 {
				return ChatResult{}, ErrResponse
			}
			if event.Len() > 0 {
				event.WriteByte('\n')
			}
			event.WriteString(strings.TrimPrefix(value, " "))
		}
	}
	if err := stream.check(ctx); err != nil {
		return ChatResult{}, err
	}
	if done, err := dispatch(); done || err != nil {
		return result, err
	}
	if seen && result.FinishReason != "" {
		result.Text = content.String()
		return result, nil
	}
	return ChatResult{}, ErrResponse
}

func (c compatible) Embed(ctx context.Context, input []string) ([][]float32, error) {
	var result struct {
		Data []struct {
			Index     *int      `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	request := map[string]any{"model": c.settings.EmbeddingModel, "input": input, "encoding_format": "float"}
	if err := c.json(ctx, http.MethodPost, "/v1/embeddings", request, &result); err != nil {
		return nil, err
	}
	vectors := make([][]float32, len(input))
	if len(result.Data) != len(input) {
		return nil, ErrResponse
	}
	for _, row := range result.Data {
		if row.Index == nil || *row.Index < 0 || *row.Index >= len(vectors) || vectors[*row.Index] != nil {
			return nil, ErrResponse
		}
		vectors[*row.Index] = row.Embedding
	}
	return verifyVectors(vectors, len(input))
}
