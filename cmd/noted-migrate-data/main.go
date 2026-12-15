package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"noted/internal/legacydb"
)

func main() {
	source := flag.String("source-sqlite", "", "path to a consistent noted SQLite snapshot")
	target := flag.String("target-postgres", "", "PostgreSQL URL; defaults to DATABASE_URL")
	dryRun := flag.Bool("dry-run", false, "validate the entire import and roll back")
	flag.Parse()
	if *target == "" {
		*target = os.Getenv("DATABASE_URL")
	}
	if flag.NArg() != 0 || *source == "" || *target == "" {
		flag.Usage()
		os.Exit(2)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := legacydb.Import(ctx, *source, *target, *dryRun, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "Import failed:", err)
		os.Exit(1)
	}
}
