package localai

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
)

type ollama struct{ connection }

type ollamaDescription struct {
	Capabilities []string       `json:"capabilities"`
	Info         map[string]any `json:"model_info"`
	RemoteHost   string         `json:"remote_host"`
	RemoteModel  string         `json:"remote_model"`
}

func (o ollama) describe(ctx context.Context, model string) (ollamaDescription, error) {
	var result ollamaDescription
	if strings.HasSuffix(strings.ToLower(model), "-cloud") || strings.HasSuffix(strings.ToLower(model), ":cloud") {
		return result, ErrDestination
	}
	if err := o.json(ctx, http.MethodPost, "/api/show", map[string]string{"model": model}, &result); err != nil {
		return result, err
	}
	if result.RemoteHost != "" || result.RemoteModel != "" {
		return result, ErrDestination
	}
	return result, nil
}

func (o ollama) Models(ctx context.Context) ([]Model, error) {
	var result struct {
		Models []struct {
			Name  string `json:"name"`
			Model string `json:"model"`
		} `json:"models"`
	}
	if err := o.json(ctx, http.MethodGet, "/api/tags", nil, &result); err != nil {
		return nil, err
	}
	if result.Models == nil || len(result.Models) > 1000 {
		return nil, ErrResponse
	}
	models := make([]Model, 0, len(result.Models))
	for _, entry := range result.Models {
		id := entry.Model
		if id == "" {
			id = entry.Name
		}
		if !decodeModelID(id) {
			return nil, ErrResponse
		}
		model := Model{ID: id, Name: id, Capability: "unknown"}
		if id == o.settings.ChatModel || id == o.settings.EmbeddingModel {
			details, err := o.describe(ctx, id)
			if err != nil {
				return nil, err
			}
			completion := slices.Contains(details.Capabilities, "completion")
			embedding := slices.Contains(details.Capabilities, "embedding")
			switch {
			case completion && embedding:
				model.Capability = "both"
			case completion:
				model.Capability = "chat"
			case embedding:
				model.Capability = "embedding"
			case len(details.Capabilities) > 0:
				model.Capability = "other"
			}
			if arch, ok := details.Info["general.architecture"].(string); ok {
				if count, ok := details.Info[arch+".context_length"].(float64); ok && count > 0 && count <= 2<<20 {
					model.ContextWindow = int(count)
				}
			}
		}
		models = append(models, model)
	}
	return models, nil
}

type ollamaChatEvent struct {
	Message      Message `json:"message"`
	Done         bool    `json:"done"`
	DoneReason   string  `json:"done_reason"`
	Error        string  `json:"error"`
	PromptTokens int     `json:"prompt_eval_count"`
	OutputTokens int     `json:"eval_count"`
}

func (o ollama) Chat(ctx context.Context, messages []Message, emit func(string) error) (ChatResult, error) {
	details, err := o.describe(ctx, o.settings.ChatModel)
	if err != nil {
		return ChatResult{}, err
	}
	if len(details.Capabilities) > 0 && !slices.Contains(details.Capabilities, "completion") {
		return ChatResult{}, ErrModel
	}
	request := map[string]any{"model": o.settings.ChatModel, "messages": messages, "stream": emit != nil,
		"options": map[string]any{"temperature": o.settings.Temperature, "num_ctx": o.settings.ContextWindow, "num_predict": o.settings.MaxOutput}}
	if emit == nil {
		var result ollamaChatEvent
		if err := o.json(ctx, http.MethodPost, "/api/chat", request, &result); err != nil {
			return ChatResult{}, err
		}
		if !result.Done || result.Error != "" || result.Message.Role != "assistant" || len(result.Message.Content) > 1<<20 {
			return ChatResult{}, ErrResponse
		}
		return ollamaResult(result, result.Message.Content), nil
	}
	response, err := o.send(ctx, http.MethodPost, "/api/chat", request)
	if err != nil {
		return ChatResult{}, err
	}
	defer response.Body.Close()
	var content strings.Builder
	stream := newStream(response.Body)
	for stream.lines.Scan() {
		if err := stream.check(ctx); err != nil {
			return ChatResult{}, err
		}
		var event ollamaChatEvent
		if err := json.Unmarshal(stream.lines.Bytes(), &event); err != nil || event.Error != "" {
			return ChatResult{}, ErrResponse
		}
		if err := appendText(&content, event.Message.Content, emit); err != nil {
			return ChatResult{}, err
		}
		if event.Done {
			return ollamaResult(event, content.String()), nil
		}
	}
	if err := stream.check(ctx); err != nil {
		return ChatResult{}, err
	}
	return ChatResult{}, ErrResponse
}

func ollamaResult(event ollamaChatEvent, text string) ChatResult {
	return ChatResult{Text: text, FinishReason: event.DoneReason, Usage: &Usage{Prompt: event.PromptTokens, Output: event.OutputTokens}}
}

func (o ollama) Embed(ctx context.Context, input []string) ([][]float32, error) {
	details, err := o.describe(ctx, o.settings.EmbeddingModel)
	if err != nil {
		return nil, err
	}
	if len(details.Capabilities) > 0 && !slices.Contains(details.Capabilities, "embedding") {
		return nil, ErrModel
	}
	var result struct {
		Vectors [][]float32 `json:"embeddings"`
	}
	request := map[string]any{"model": o.settings.EmbeddingModel, "input": input, "truncate": false,
		"options": map[string]int{"num_ctx": o.settings.ContextWindow}}
	if err := o.json(ctx, http.MethodPost, "/api/embed", request, &result); err != nil {
		return nil, err
	}
	return verifyVectors(result.Vectors, len(input))
}
