package localai

import (
	"context"
	"strings"
)

type ChatPlan struct {
	Model         string
	ContextWindow int
	MaxOutput     int
	owner, id     string
	saved         Settings
}

// PrepareChat validates an owner-selected model against the provider. Saved
// models remain usable on compatible servers that omit discovery metadata.
func (s *Service) PrepareChat(ctx context.Context, owner, id, requested string) (ChatPlan, error) {
	adapter, settings, release, err := s.adapter(ctx, owner, id)
	if err != nil {
		return ChatPlan{}, err
	}
	defer release()
	requested = strings.TrimSpace(requested)
	if requested == "" {
		requested = settings.ChatModel
	}
	if requested == "" || !validText(requested, 200) {
		return ChatPlan{}, ErrModel
	}
	window := settings.ContextWindow
	if requested != settings.ChatModel {
		asModel, err := findChatModel(ctx, adapter, settings, requested)
		if err != nil {
			return ChatPlan{}, err
		}
		if asModel.ContextWindow > 0 {
			window = min(window, asModel.ContextWindow)
		}
	}
	if window < 256 || settings.MaxOutput > window-64 {
		return ChatPlan{}, ErrModel
	}
	return ChatPlan{Model: requested, ContextWindow: window, MaxOutput: settings.MaxOutput, owner: owner, id: id, saved: settings}, nil
}

func findChatModel(ctx context.Context, adapter Adapter, settings Settings, requested string) (Model, error) {
	ctx, cancel := timeLimit(ctx, settings)
	defer cancel()
	models, err := adapter.Models(ctx)
	if err != nil {
		return Model{}, err
	}
	for _, model := range models {
		if model.ID == requested && model.Capability != "embedding" && (requested != settings.EmbeddingModel || model.Capability == "both") {
			return model, nil
		}
	}
	return Model{}, ErrModel
}

// ChatPlanned rejects changes to the resolved provider or model between
// constructing a prompt and sending it to the approved local destination.
func (s *Service) ChatPlanned(ctx context.Context, plan ChatPlan, messages []Message, emit func(string) error) (ChatResult, error) {
	adapter, saved, release, err := s.adapter(ctx, plan.owner, plan.id)
	if err != nil {
		return ChatResult{}, err
	}
	defer release()
	if saved != plan.saved {
		return ChatResult{}, ErrModel
	}
	saved.ChatModel, saved.ContextWindow = plan.Model, plan.ContextWindow
	if err := validateMessages(saved, messages); err != nil {
		return ChatResult{}, err
	}
	switch client := adapter.(type) {
	case ollama:
		client.settings = saved
		adapter = client
	case compatible:
		client.settings = saved
		adapter = client
	}
	ctx, cancel := timeLimit(ctx, saved)
	defer cancel()
	return adapter.Chat(ctx, messages, emit)
}
