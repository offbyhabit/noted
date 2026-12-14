package main

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"noted/internal/auth"
	"noted/internal/storage"
	"noted/internal/users"
)

func TestCreateUser(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notes.db")
	db, err := storage.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	args := []string{"--email", " smoke@EXAMPLE.TEST ", "--name", "Release smoke"}
	password := "disposable test password"
	if err := createUser(t.Context(), path, args, strings.NewReader(password+"\n")); err != nil {
		t.Fatal(err)
	}
	if err := createUser(t.Context(), path, args, strings.NewReader("a different password")); !errors.Is(err, users.ErrTaken) {
		t.Fatalf("duplicate creation returned %v", err)
	}
	user, hash, err := users.Credentials(t.Context(), db, "smoke@example.test")
	if err != nil || user.Name != "Release smoke" || !auth.Verify(password, hash) {
		t.Fatal("the provisioned account cannot sign in with its original password")
	}
}
