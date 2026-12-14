package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"noted/internal/server"
	"noted/internal/storage"
	"noted/webui"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	dir := env("DATA_DIR", "./data")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	db, err := storage.Open(ctx, filepath.Join(dir, "notes.db"))
	if err != nil {
		return err
	}
	defer db.Close()
	registration, err := strconv.ParseBool(env("ALLOW_REGISTRATION", "false"))
	if err != nil {
		return err
	}
	port := env("PORT", "8080")
	config := server.Config{PublicURL: env("PUBLIC_URL", "http://localhost:"+port), Registration: registration, TrustedProxies: os.Getenv("TRUSTED_PROXIES")}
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
	case os.Args[1] == "create-user":
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		err = createUser(ctx, filepath.Join(env("DATA_DIR", "./data"), "notes.db"), os.Args[2:], os.Stdin)
	default:
		err = errors.New("unknown noted command")
	}
	if err != nil {
		log.Error("noted stopped", "error", err.Error())
		os.Exit(1)
	}
}
