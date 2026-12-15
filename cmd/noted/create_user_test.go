package main

import (
	"errors"
	"strings"
	"testing"

	"noted/internal/auth"
	"noted/internal/testdb"
	"noted/internal/users"
)

func TestCreateUser(t *testing.T) {
	config := testdb.Config(t)
	db := testdb.Open(t, config)
	args := []string{"--email", " smoke@EXAMPLE.TEST ", "--name", "Release smoke"}
	password := "disposable test password"
	if err := createUser(t.Context(), config, args, strings.NewReader(password+"\n")); err != nil {
		t.Fatal(err)
	}
	if err := createUser(t.Context(), config, args, strings.NewReader("a different password")); !errors.Is(err, users.ErrTaken) {
		t.Fatalf("duplicate creation returned %v", err)
	}
	user, hash, err := users.Credentials(t.Context(), db, "smoke@example.test")
	if err != nil || user.Name != "Release smoke" || !auth.Verify(password, hash) {
		t.Fatal("the provisioned account cannot sign in with its original password")
	}
}
