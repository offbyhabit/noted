package localai

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	"noted/internal/testdb"
)

func TestCredentialsAreEncryptedScopedAndBoundToTheEndpoint(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	ctx := t.Context()
	owner, other := uuid.NewString(), uuid.NewString()
	for _, id := range []string{owner, other} {
		if _, err := db.ExecContext(ctx, "INSERT INTO users(id,email,name,password,created_at) VALUES($1,$2,'Test','unused',now())", id, id+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	credential := "local-test-credential"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+credential {
			http.Error(w, "denied", 401)
			return
		}
		fmt.Fprint(w, `{"data":[{"id":"local-chat"},{"id":"local-embed"}]}`)
	}))
	defer server.Close()
	key := make([]byte, 32)
	rand.Read(key)
	service, err := NewService(db.DB, Config{Enabled: true, Admins: "admin@example.test",
		Endpoints: server.URL + ",http://127.0.0.1:43132", Key: base64.StdEncoding.EncodeToString(key)})
	if err != nil {
		t.Fatal(err)
	}
	if !service.CanManage("ADMIN@example.test") || service.CanManage("member@example.test") {
		t.Fatal("administrator allowlist was ignored")
	}
	input := Change{Settings: fixtureSettings(server.URL, OpenAICompatible), APIKey: &credential}
	provider, err := service.Save(ctx, owner, "", input)
	if err != nil || !provider.CredentialConfigured {
		t.Fatalf("save: %+v (%v)", provider, err)
	}
	var ciphertext []byte
	if err := db.QueryRowContext(ctx, "SELECT credential FROM local_providers WHERE owner=$1 AND id=$2", owner, provider.ID).Scan(&ciphertext); err != nil {
		t.Fatal(err)
	}
	if len(ciphertext) <= len(credential) || bytes.Contains(ciphertext, []byte(credential)) {
		t.Fatal("credential was stored as plaintext")
	}
	health, err := service.Health(ctx, owner, provider.ID)
	if err != nil || !health.ChatModelAvailable || !health.EmbeddingModelAvailable {
		t.Fatalf("credential or discovery failed: %+v (%v)", health, err)
	}
	if _, err := service.Health(ctx, other, provider.ID); !errors.Is(err, ErrMissing) {
		t.Fatalf("cross-account health check was allowed: %v", err)
	}
	if err := service.Delete(ctx, other, provider.ID); !errors.Is(err, ErrMissing) {
		t.Fatalf("cross-account deletion was allowed: %v", err)
	}
	input.Endpoint, input.APIKey = "http://127.0.0.1:43132", nil
	if _, err := service.Save(ctx, owner, provider.ID, input); !errors.Is(err, ErrCredentials) {
		t.Fatalf("retargeting an existing credential was allowed: %v", err)
	}
	if _, err := service.sealer.Open(nil, nil, ciphertext, aad(other, provider.ID, provider.Endpoint)); err == nil {
		t.Fatal("ciphertext authentication ignored the account binding")
	}
	release, err := service.acquire(owner, provider.ID, provider.Settings)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.Health(ctx, owner, provider.ID); !errors.Is(err, ErrBusy) {
		t.Fatalf("provider concurrency limit ignored: %v", err)
	}
	release()
	if err := service.Delete(ctx, owner, provider.ID); err != nil {
		t.Fatal(err)
	}
}
