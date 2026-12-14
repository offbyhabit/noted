package main

import (
	"context"
	"errors"
	"flag"
	"io"
	"os"
	"strings"

	"noted/internal/auth"
	"noted/internal/storage"
	"noted/internal/users"
)

// createUser provisions an ordinary account using the operator's database access.
func createUser(ctx context.Context, database string, args []string, input io.Reader) error {
	flags := flag.NewFlagSet("create-user", flag.ContinueOnError)
	email := flags.String("email", "", "account email")
	name := flags.String("name", "", "display name")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("create-user accepts --email and --name; supply the password on stdin")
	}
	cleanName, cleanEmail, err := users.Clean(*name, *email)
	if err != nil {
		return err
	}
	if file, ok := input.(*os.File); ok {
		info, err := file.Stat()
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeCharDevice != 0 {
			return errors.New("supply the password through redirected stdin")
		}
	}
	password, err := io.ReadAll(io.LimitReader(input, 131))
	if err != nil {
		return err
	}
	passwordText := strings.TrimSuffix(strings.TrimSuffix(string(password), "\n"), "\r")
	hash, err := auth.Hash(passwordText)
	if err != nil {
		return err
	}
	info, err := os.Stat(database)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("create-user requires an existing noted database file")
	}
	db, err := storage.Open(ctx, database)
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := users.Create(ctx, tx, cleanName, cleanEmail, hash); err != nil {
		return err
	}
	return tx.Commit()
}
