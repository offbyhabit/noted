package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"noted/internal/aiworkspace"
	"noted/internal/apitokens"
	"noted/internal/knowledge"
	"noted/internal/middleware"
	"noted/internal/retrieval"
	"noted/internal/sessions"
	"noted/internal/storage"
)

func (s *Server) listAPITokens(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	items, err := s.tokens.List(r.Context(), i.User.ID)
	if err != nil {
		s.tokenFailure(w, err)
		return
	}
	middleware.JSON(w, 200, items)
}

func (s *Server) createAPIToken(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var input apitokens.Request
	if !decodeKnowledge(w, r, &input, 12<<10) {
		return
	}
	canChat := s.localAI != nil && s.localAI.CanManage(i.User.Email)
	if slices.Contains(input.Scopes, apitokens.Chat) && !canChat {
		middleware.Error(w, 403, "Local inference authorization is unavailable for this account.")
		return
	}
	token, secret, err := s.tokens.Create(r.Context(), i.User.ID, input, canChat)
	if err != nil {
		s.tokenFailure(w, err)
		return
	}
	middleware.JSON(w, 201, struct {
		apitokens.Token
		Secret string `json:"secret"`
	}{token, secret})
}

func (s *Server) revokeAPIToken(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	if err := s.tokens.Revoke(r.Context(), i.User.ID, chi.URLParam(r, "id")); err != nil {
		s.tokenFailure(w, err)
		return
	}
	w.WriteHeader(204)
}

func (s *Server) tokenFailure(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, apitokens.ErrInvalid), errors.Is(err, retrieval.ErrInput):
		middleware.Error(w, 422, "Choose explicit sources, permissions, a name, and a token lifetime.")
	case errors.Is(err, apitokens.ErrLimit):
		middleware.Error(w, 409, "Revoke an active token before creating another.")
	case errors.Is(err, apitokens.ErrMissing), errors.Is(err, retrieval.ErrScope):
		middleware.Error(w, 404, "The token or selected source is unavailable.")
	default:
		s.fail(w, err)
	}
}

func (s *Server) externalKnowledgeRoutes(r chi.Router) {
	r.Get("/knowledge/graphs", s.bearer(apitokens.Read, s.externalGraphs))
	r.Get("/knowledge/graphs/{id}", s.bearer(apitokens.Read, s.externalGraph))
	r.Post("/knowledge/search", s.bearer(apitokens.Read, s.externalRetrieve(true)))
	r.Post("/knowledge/retrieve", s.bearer(apitokens.Read, s.externalRetrieve(false)))
	r.Post("/knowledge/context", s.bearer(apitokens.Read, s.externalContext))
	r.Post("/ai/chat", s.bearer(apitokens.Chat, s.externalChat))
}

type externalAction func(http.ResponseWriter, *http.Request, apitokens.Identity)

func (s *Server) bearer(scope string, next externalAction) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !s.tokenRate.Allow(r) {
			apiTokenLimit(w)
			return
		}
		if len(r.Header.Values("Authorization")) != 1 {
			apiTokenUnauthorized(w)
			return
		}
		i, err := s.tokens.Authenticate(r.Context(), r.Header.Get("Authorization"))
		if errors.Is(err, apitokens.ErrMissing) {
			apiTokenUnauthorized(w)
			return
		}
		if err != nil {
			s.fail(w, err)
			return
		}
		if !s.tokens.Allow(i) {
			apiTokenLimit(w)
			return
		}
		if !slices.Contains(i.Scopes, scope) {
			middleware.Error(w, 403, "This token does not have the required permission.")
			return
		}
		ctx, cancel := context.WithDeadline(r.Context(), time.UnixMilli(i.ExpiresAt))
		defer cancel()
		if err := s.tokens.Touch(ctx, i); err != nil {
			s.fail(w, err)
			return
		}
		next(w, r.WithContext(ctx), i)
	}
}

func apiTokenUnauthorized(w http.ResponseWriter) {
	w.Header().Set("WWW-Authenticate", `Bearer realm="noted"`)
	middleware.Error(w, 401, "A valid knowledge API token is required.")
}

func apiTokenLimit(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "60")
	middleware.Error(w, 429, "Knowledge API rate limit reached. Try again in a minute.")
}

func decodeKnowledge[T any](w http.ResponseWriter, r *http.Request, payload *T, limit int64) bool {
	if r.ContentLength > limit {
		middleware.Error(w, 413, "The knowledge API request is too large.")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	return middleware.Decode(w, r, payload)
}

type externalGraphSummary struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Revision    int64  `json:"revision"`
	UpdatedAt   int64  `json:"updatedAt"`
}

func (s *Server) externalGraphs(w http.ResponseWriter, r *http.Request, i apitokens.Identity) {
	result := []externalGraphSummary{}
	if s.config.DisableKnowledgeGraphs || len(i.Grants.Graphs) == 0 {
		middleware.JSON(w, 200, result)
		return
	}
	rows, err := s.store.DB.QueryContext(r.Context(), `SELECT id,data->>'title',data->>'description',revision,updated_at
		FROM knowledge_graphs WHERE owner=$1 AND id=ANY($2::uuid[]) ORDER BY updated_at DESC,id`, i.Owner, i.Grants.Graphs)
	if err != nil {
		s.fail(w, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var item externalGraphSummary
		if err := rows.Scan(&item.ID, &item.Title, &item.Description, &item.Revision, &item.UpdatedAt); err != nil {
			s.fail(w, err)
			return
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		s.fail(w, err)
		return
	}
	if s.validExternal(w, r, i) {
		middleware.JSON(w, 200, result)
	}
}

func (s *Server) externalGraph(w http.ResponseWriter, r *http.Request, i apitokens.Identity) {
	id := chi.URLParam(r, "id")
	if s.config.DisableKnowledgeGraphs || !slices.Contains(i.Grants.Graphs, id) || !storage.ValidID(id) {
		middleware.Error(w, 404, "The knowledge graph is unavailable.")
		return
	}
	item, err := s.store.Get(r.Context(), s.store.DB, i.Owner, knowledge.Kind, id)
	if errors.Is(err, storage.ErrMissing) || item.Deleted {
		middleware.Error(w, 404, "The knowledge graph is unavailable.")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	if s.validExternal(w, r, i) {
		middleware.JSON(w, 200, item)
	}
}

func (s *Server) externalRetrieve(lexical bool) externalAction {
	return func(w http.ResponseWriter, r *http.Request, i apitokens.Identity) {
		var request retrieval.Request
		if !decodeKnowledge(w, r, &request, 12<<10) {
			return
		}
		if lexical {
			depth := 0
			request.Config.Mode, request.Config.Depth = "lexical", &depth
		}
		result, err := s.retriever.RetrieveScoped(r.Context(), i.Owner, request, i.Grants)
		if err != nil {
			s.workspaceAIFailure(w, err)
			return
		}
		if s.validExternal(w, r, i) {
			middleware.JSON(w, 200, result)
		}
	}
}

func (s *Server) externalContext(w http.ResponseWriter, r *http.Request, i apitokens.Identity) {
	var request retrieval.Request
	if !decodeKnowledge(w, r, &request, 12<<10) {
		return
	}
	if len(strings.Join(strings.Fields(request.Query), " ")) > 400 {
		middleware.Error(w, 422, "The retrieval query exceeds 400 bytes.")
		return
	}
	preview, err := s.ai.PreviewScoped(r.Context(), i.Owner, aiworkspace.Request{Text: request.Query,
		Selection: aiworkspace.Selection{Knowledge: true, Scope: request.Scope, Config: request.Config}}, i.Grants)
	if err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	if s.validExternal(w, r, i) {
		middleware.JSON(w, 200, preview)
	}
}

func (s *Server) externalChat(w http.ResponseWriter, r *http.Request, i apitokens.Identity) {
	if s.localAI == nil || !s.localAI.CanManage(i.Email) {
		middleware.Error(w, 403, "Local inference is disabled for this account.")
		return
	}
	var input struct {
		aiworkspace.Request
		Stream bool `json:"stream"`
	}
	if !decodeKnowledge(w, r, &input, 28<<10) {
		return
	}
	if input.Knowledge && !slices.Contains(i.Scopes, apitokens.Read) {
		middleware.Error(w, 403, "Contextual chat requires knowledge:read as well as ai:chat.")
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go s.watchExternal(ctx, i, cancel)
	if input.Stream {
		s.workspaceStream(w, r.WithContext(ctx), func(emit aiworkspace.Emit) error {
			return s.ai.CompareScoped(ctx, i.Owner, input.Request, emit, i.Grants)
		})
		return
	}
	var text strings.Builder
	var preview aiworkspace.Preview
	var report aiworkspace.Report
	err := s.ai.CompareScoped(ctx, i.Owner, input.Request, func(event string, data any) error {
		switch event {
		case "preview":
			preview = data.(aiworkspace.Preview)
		case "delta":
			text.WriteString(data.(map[string]string)["text"])
		case "done":
			report = data.(aiworkspace.Report)
		}
		return ctx.Err()
	}, i.Grants)
	if !s.validExternal(w, r, i) {
		return
	}
	if err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	middleware.JSON(w, 200, map[string]any{"text": text.String(), "report": report, "context": preview.Context})
}

func (s *Server) watchExternal(ctx context.Context, i apitokens.Identity, cancel context.CancelFunc) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			check, end := context.WithTimeout(ctx, time.Second)
			active, err := s.tokens.Active(check, i)
			end()
			if err != nil || !active {
				cancel()
				return
			}
		}
	}
}

func (s *Server) validExternal(w http.ResponseWriter, r *http.Request, i apitokens.Identity) bool {
	if time.Now().UnixMilli() >= i.ExpiresAt {
		apiTokenUnauthorized(w)
		return false
	}
	active, err := s.tokens.Active(r.Context(), i)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		s.fail(w, err)
		return false
	}
	if !active {
		apiTokenUnauthorized(w)
		return false
	}
	return true
}
