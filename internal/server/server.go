package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"noted/internal/aiworkspace"
	"noted/internal/apitokens"
	"noted/internal/auth"
	"noted/internal/folders"
	"noted/internal/indexing"
	"noted/internal/knowledge"
	"noted/internal/localai"
	"noted/internal/middleware"
	"noted/internal/mindmaps"
	"noted/internal/notes"
	"noted/internal/postgresdb"
	"noted/internal/recovery"
	"noted/internal/retrieval"
	"noted/internal/search"
	"noted/internal/sessions"
	"noted/internal/settings"
	"noted/internal/shares"
	"noted/internal/storage"
	syncengine "noted/internal/sync"
	"noted/internal/tags"
	"noted/internal/users"
)

type Config struct {
	PublicURL              string
	Registration           bool
	TrustedProxies         string
	Search                 search.Config
	DisableKnowledgeGraphs bool
	LocalAI                localai.Config
	Recovery               recovery.Config
	IndexingMemory         int64
}
type Server struct {
	store     storage.Store
	engine    *syncengine.Engine
	searcher  *search.Engine
	localAI   *localai.Service
	indexer   *indexing.Service
	retriever *retrieval.Service
	ai        *aiworkspace.Service
	tokens    *apitokens.Service
	recovery  *recovery.Service
	shares    shares.Store
	presence  shares.Presence
	config    Config
	secure    bool
	limiter   middleware.Limiter
	resetSend middleware.Limiter
	resetCode middleware.Limiter
	tokenRate middleware.Limiter
	hashSlots chan struct{}
	dummyHash string
	log       *slog.Logger
	ctx       context.Context
}
type action func(http.ResponseWriter, *http.Request, sessions.Identity)

func New(ctx context.Context, db *postgresdb.Database, assets fs.FS, cfg Config, log *slog.Logger) (http.Handler, error) {
	u, err := url.Parse(cfg.PublicURL)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") || (u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"))) {
		return nil, errors.New("PUBLIC_URL must be an HTTPS origin or loopback development origin")
	}
	cfg.PublicURL = u.Scheme + "://" + u.Host
	store := storage.Store{DB: db, Domains: map[string]storage.Domain{"notes": notes.Domain, "folders": folders.Domain, "tags": tags.Domain, "mindmaps": mindmaps.Domain, "settings": settings.Domain}}
	if !cfg.DisableKnowledgeGraphs {
		store.Domains[knowledge.Kind] = knowledge.Domain
	}
	s := &Server{store: store, engine: &syncengine.Engine{Store: store}, shares: shares.Store{DB: db}, config: cfg, secure: u.Scheme == "https", log: log, ctx: ctx, hashSlots: make(chan struct{}, 2)}
	if s.dummyHash, err = auth.Hash(uuid.NewString()); err != nil {
		return nil, err
	}
	for _, item := range strings.FieldsFunc(cfg.TrustedProxies, func(r rune) bool { return r == ',' || r == ' ' }) {
		_, network, err := net.ParseCIDR(item)
		if err != nil {
			return nil, fmt.Errorf("invalid TRUSTED_PROXIES CIDR: %w", err)
		}
		s.limiter.Trusted = append(s.limiter.Trusted, network)
	}
	s.resetSend.Trusted, s.resetCode.Trusted = s.limiter.Trusted, s.limiter.Trusted
	s.tokenRate = middleware.Limiter{Trusted: s.limiter.Trusted, PerIP: 240, Global: 1800}
	s.recovery, err = recovery.New(db.DB, cfg.Recovery, cfg.PublicURL, log)
	cfg.Recovery = recovery.Config{}
	s.config.Recovery = recovery.Config{}
	if err != nil {
		log.Warn("password recovery configuration is invalid", "reason", err.Error())
	}
	if s.recovery != nil {
		go s.recovery.Run(ctx)
	}
	s.localAI, err = localai.NewService(db.DB, cfg.LocalAI)
	cfg.LocalAI = localai.Config{}
	s.config.LocalAI = localai.Config{}
	if err != nil {
		log.Warn("local provider configuration is invalid", "reason", err.Error())
	}
	if s.localAI != nil {
		s.indexer = indexing.New(db.DB, s.localAI, log, cfg.IndexingMemory)
		go s.indexer.Run(ctx)
	}
	s.searcher = search.New(db.DB, cfg.Search)
	s.retriever = retrieval.New(db.DB, s.searcher, s.indexer, !cfg.DisableKnowledgeGraphs)
	s.ai = aiworkspace.New(db.DB, s.retriever, s.localAI)
	s.tokens = apitokens.New(db.DB, !cfg.DisableKnowledgeGraphs, log)
	go s.searcher.Run(ctx)
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler { return middleware.Headers(s.secure, next) })
	r.Use(func(next http.Handler) http.Handler { return middleware.Recover(log, next) })
	r.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) { middleware.JSON(w, 200, map[string]bool{"ok": true}) })
	r.Get("/readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		if db.Ready(ctx) != nil {
			middleware.Error(w, 503, "Database unavailable.")
			return
		}
		middleware.JSON(w, 200, map[string]bool{"ok": true})
	})
	r.Route("/api/v1", func(api chi.Router) {
		s.externalKnowledgeRoutes(api)
		api.Group(func(r chi.Router) {
			r.Use(func(next http.Handler) http.Handler { return middleware.API(cfg.PublicURL, next) })
			r.NotFound(func(w http.ResponseWriter, _ *http.Request) { middleware.Error(w, 404, "Endpoint not found.") })
			r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) { middleware.Error(w, 405, "Method not allowed.") })
			r.Get("/openapi.yaml", func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/yaml")
				w.Write(openAPI)
			})
			r.Get("/auth/session", func(w http.ResponseWriter, r *http.Request) {
				identity, err := sessions.Lookup(r.Context(), db, s.token(r))
				if errors.Is(err, sql.ErrNoRows) {
					middleware.JSON(w, 200, nil)
					return
				}
				if err != nil {
					s.fail(w, err)
					return
				}
				middleware.JSON(w, 200, identity.User)
			})
			r.Get("/auth/config", func(w http.ResponseWriter, _ *http.Request) {
				middleware.JSON(w, 200, map[string]bool{"registration": cfg.Registration, "knowledgeGraphs": !cfg.DisableKnowledgeGraphs, "passwordRecovery": s.recovery != nil})
			})
			r.Post("/auth/register", s.authenticate(true))
			r.Post("/auth/login", s.authenticate(false))
			r.Post("/auth/password-reset/request", s.requestPasswordReset)
			r.Post("/auth/password-reset/confirm", s.confirmPasswordReset)
			r.Post("/auth/logout", s.protected(s.logout))
			r.Get("/auth/me", s.protected(func(w http.ResponseWriter, _ *http.Request, i sessions.Identity) { middleware.JSON(w, 200, i.User) }))
			r.Patch("/account", s.protected(s.updateProfile))
			r.Delete("/account", s.protected(s.deleteAccount))
			r.Post("/account/password", s.protected(s.password))
			r.Get("/account/export", s.protected(s.exportAccount))
			r.Get("/sessions", s.protected(s.listSessions))
			r.Delete("/sessions", s.protected(s.revokeAll))
			r.Delete("/sessions/{id}", s.protected(s.revoke))
			r.Get("/account/api-tokens", s.protected(s.listAPITokens))
			r.Post("/account/api-tokens", s.protected(s.createAPIToken))
			r.Delete("/account/api-tokens/{id}", s.protected(s.revokeAPIToken))
			r.Get("/local-ai/config", s.protected(s.localAIConfig))
			r.Get("/local-ai/index", s.localAIAdmin(s.indexProgress))
			r.Put("/local-ai/index", s.localAIAdmin(s.configureIndex))
			r.Post("/local-ai/index/rebuild", s.localAIAdmin(s.rebuildIndex))
			r.Post("/local-ai/index/cancel", s.localAIAdmin(s.cancelIndex))
			r.Get("/local-ai/providers", s.localAIAdmin(s.listProviders))
			r.Post("/local-ai/providers", s.localAIAdmin(s.saveProvider))
			r.Put("/local-ai/providers/{id}", s.localAIAdmin(s.saveProvider))
			r.Delete("/local-ai/providers/{id}", s.localAIAdmin(s.deleteProvider))
			r.Post("/local-ai/providers/{id}/health", s.localAIAdmin(s.probeProvider))
			r.Post("/local-ai/providers/{id}/chat", s.localAIAdmin(s.chatLocal))
			r.Post("/local-ai/providers/{id}/embeddings", s.localAIAdmin(s.embedLocal))
			r.Get("/search", s.protected(s.search))
			r.Get("/search/diagnostics", s.protected(s.searchDiagnostics))
			r.Post("/retrieval", s.protected(s.retrieveKnowledge))
			r.Post("/ai/context", s.protected(s.previewContext))
			r.Post("/ai/compare", s.localAIAdmin(s.compareResponse))
			r.Get("/ai/conversations", s.protected(s.listConversations))
			r.Post("/ai/conversations", s.protected(s.createConversation))
			r.Get("/ai/conversations/{id}", s.protected(s.conversationDetail))
			r.Delete("/ai/conversations/{id}", s.protected(s.deleteConversation))
			r.Post("/ai/conversations/{id}/stream", s.localAIAdmin(s.streamConversation))
			r.Get("/notes/shared", s.protected(s.sharedNotes))
			if !cfg.DisableKnowledgeGraphs {
				r.Get("/knowledgegraphs/{id}/traverse", s.protected(s.traverseGraph))
			}
			r.Get("/notes/{id}/revisions", s.protected(s.revisions))
			r.Get("/notes/{id}/share", s.protected(s.shareStatus))
			r.Put("/notes/{id}/share", s.protected(s.changeShare))
			r.Delete("/notes/{id}/share", s.protected(s.changeShare))
			r.Get("/shared/{token}", s.sharedDocument)
			r.Get("/shared/{token}/events", s.sharedEvents)
			for kind := range store.Domains {
				r.Get("/"+kind, s.protected(s.list(kind)))
				r.Get("/"+kind+"/{id}", s.protected(s.get(kind)))
				r.Put("/"+kind+"/{id}", s.protected(s.write(kind, false)))
				r.Delete("/"+kind+"/{id}", s.protected(s.write(kind, true)))
			}
			r.Get("/sync", s.protected(s.pull))
			r.Post("/sync", s.protected(s.push))
			r.Get("/sync/events", s.protected(s.events))
		})
	})
	if assets != nil {
		files := http.FileServer(http.FS(assets))
		index, _ := fs.ReadFile(assets, "index.html")
		for _, route := range []string{"/", "/app", "/login", "/register", "/reset-password"} {
			r.Get(route, func(w http.ResponseWriter, _ *http.Request) {
				if len(index) == 0 {
					http.Error(w, "Build the frontend before running the application.", 503)
					return
				}
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				w.Header().Set("Cache-Control", "no-cache")
				w.Write(index)
			})
		}
		r.Get("/share/{token}", func(w http.ResponseWriter, r *http.Request) {
			publicShareHeaders(w)
			if len(index) == 0 {
				http.Error(w, "Build the frontend before running the application.", 503)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			if !shares.ValidToken(chi.URLParam(r, "token")) {
				w.WriteHeader(http.StatusNotFound)
			}
			w.Write(index)
		})
		r.Get("/assets/*", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			files.ServeHTTP(w, r)
		})
		for _, route := range []string{"/sw.js", "/icon.svg", "/manifest.webmanifest"} {
			r.Get(route, files.ServeHTTP)
		}
	}
	return r, nil
}

func (s *Server) token(r *http.Request) string {
	cookie, err := r.Cookie(sessions.CookieName(s.secure))
	if err != nil {
		return ""
	}
	return cookie.Value
}
func (s *Server) protected(next action) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		identity, err := sessions.Lookup(r.Context(), s.store.DB, s.token(r))
		if errors.Is(err, sql.ErrNoRows) {
			middleware.Error(w, 401, "Sign in to continue.")
			return
		}
		if err != nil {
			s.fail(w, err)
			return
		}
		if account := r.Header.Get("X-Noted-Account"); account != "" && account != identity.User.ID {
			middleware.Error(w, 401, "The browser account has changed.")
			return
		}
		next(w, r, identity)
	}
}
func (s *Server) fail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, storage.ErrInvalid):
		middleware.Error(w, 422, "This change is invalid or the item is still in use.")
	case errors.Is(err, storage.ErrMissing), errors.Is(err, sql.ErrNoRows):
		middleware.Error(w, 404, "The item or a linked item was not found.")
	case errors.Is(err, users.ErrTaken):
		middleware.Error(w, 409, err.Error())
	case errors.Is(err, users.ErrEmail), errors.Is(err, users.ErrName), errors.Is(err, auth.ErrPassword):
		middleware.Error(w, 422, err.Error())
	default:
		s.log.Error("operation failed", "class", fmt.Sprintf("%T", err))
		middleware.Error(w, 500, "The server could not complete the request.")
	}
}
