package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"noted/internal/localai"
	"noted/internal/postgresdb"
	"noted/internal/recovery"
	"noted/internal/search"
	"noted/internal/server"
	"noted/webui"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func checkReadiness(port string) error {
	if _, err := strconv.ParseUint(port, 10, 16); err != nil {
		return errors.New("invalid readiness port")
	}
	client := &http.Client{
		Timeout:   3 * time.Second,
		Transport: &http.Transport{},
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	response, err := client.Get("http://127.0.0.1:" + port + "/readyz")
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return errors.New("database readiness check failed")
	}
	return nil
}

func databaseConfig() (postgresdb.Config, error) {
	config := postgresdb.Config{URL: os.Getenv("DATABASE_URL"), MigrationURL: os.Getenv("MIGRATION_DATABASE_URL")}
	var err error
	config.MaxOpen, err = strconv.Atoi(env("DB_MAX_OPEN", "12"))
	if err != nil || config.MaxOpen < 1 || config.MaxOpen > 100 {
		return config, errors.New("DB_MAX_OPEN must be between 1 and 100")
	}
	config.MaxIdle, err = strconv.Atoi(env("DB_MAX_IDLE", strconv.Itoa(min(4, config.MaxOpen))))
	if err != nil || config.MaxIdle < 0 || config.MaxIdle > config.MaxOpen {
		return config, errors.New("DB_MAX_IDLE must be between 0 and DB_MAX_OPEN")
	}
	return config, nil
}

func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	dbConfig, err := databaseConfig()
	if err != nil {
		return err
	}
	db, err := postgresdb.Open(ctx, dbConfig)
	if err != nil {
		return err
	}
	defer db.Close()
	registration, err := strconv.ParseBool(env("ALLOW_REGISTRATION", "false"))
	if err != nil {
		return err
	}
	memoryMiB, err := strconv.Atoi(env("SEARCH_INDEX_MIB", "128"))
	if err != nil || memoryMiB < 16 || memoryMiB > 4096 {
		return errors.New("SEARCH_INDEX_MIB must be between 16 and 4096")
	}
	residentAccounts, err := strconv.Atoi(env("SEARCH_RESIDENT_ACCOUNTS", "4"))
	if err != nil || residentAccounts < 1 || residentAccounts > 32 || residentAccounts > memoryMiB {
		return errors.New("SEARCH_RESIDENT_ACCOUNTS must be between 1 and 32 and at most SEARCH_INDEX_MIB")
	}
	enableGraphs, err := strconv.ParseBool(env("ENABLE_KNOWLEDGE_GRAPHS", "true"))
	if err != nil {
		return errors.New("ENABLE_KNOWLEDGE_GRAPHS must be a boolean")
	}
	enableLocalAI, err := strconv.ParseBool(env("LOCAL_AI_ENABLED", "false"))
	if err != nil {
		return errors.New("LOCAL_AI_ENABLED must be a boolean")
	}
	vectorMiB, err := strconv.Atoi(env("EMBEDDING_INDEX_MIB", "64"))
	if err != nil || vectorMiB < 8 || vectorMiB > 4096 {
		return errors.New("EMBEDDING_INDEX_MIB must be between 8 and 4096")
	}
	port := env("PORT", "8080")
	config := server.Config{PublicURL: env("PUBLIC_URL", "http://localhost:"+port), Registration: registration, TrustedProxies: os.Getenv("TRUSTED_PROXIES"),
		Recovery: recovery.Config{Secret: os.Getenv("PASSWORD_RESET_SECRET"), SMTP: recovery.SMTPConfig{
			Host: os.Getenv("SMTP_HOST"), Port: os.Getenv("SMTP_PORT"), From: os.Getenv("SMTP_FROM"), Mode: os.Getenv("SMTP_TLS_MODE"),
			Username: os.Getenv("SMTP_USERNAME"), Password: os.Getenv("SMTP_PASSWORD"),
		}},
		IndexingMemory:         int64(vectorMiB) << 20,
		LocalAI:                localai.Config{Enabled: enableLocalAI, Admins: os.Getenv("LOCAL_AI_ADMIN_EMAILS"), Endpoints: os.Getenv("LOCAL_AI_PROVIDER_ENDPOINTS"), Key: os.Getenv("LOCAL_AI_CREDENTIAL_KEY")},
		DisableKnowledgeGraphs: !enableGraphs, Search: search.Config{MemoryBytes: int64(memoryMiB) << 20, ResidentAccounts: residentAccounts}}
	handler, err := server.New(ctx, db, webui.Assets(), config, log)
	if err != nil {
		return err
	}
	app := &http.Server{Addr: ":" + port, Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 25 * time.Second, IdleTimeout: 75 * time.Second, MaxHeaderBytes: 32 << 10}
	failures := make(chan error, 1)
	go func() { failures <- app.ListenAndServe() }()
	log.Info("noted listening", "port", port, "registration", registration)
	select {
	case err = <-failures:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err = app.Shutdown(shutdown); err != nil {
			_ = app.Close()
			return err
		}
	}
	return nil
}
func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	var err error
	switch {
	case len(os.Args) == 1:
		err = run(log)
	case os.Args[1] == "ready" && len(os.Args) == 2:
		err = checkReadiness(env("PORT", "8080"))
	case os.Args[1] == "migrate-schema" && len(os.Args) == 2:
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		err = postgresdb.Migrate(ctx, env("MIGRATION_DATABASE_URL", os.Getenv("DATABASE_URL")))
	case os.Args[1] == "create-user":
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		var config postgresdb.Config
		config, err = databaseConfig()
		if err == nil {
			err = createUser(ctx, config, os.Args[2:], os.Stdin)
		}
	default:
		err = errors.New("unknown noted command")
	}
	if err != nil {
		log.Error("noted stopped", "error", err.Error())
		os.Exit(1)
	}
}
