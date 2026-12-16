package recovery

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"noted/internal/auth"
	"noted/internal/testdb"
)

type mailbox struct {
	messages chan [2]string
	failed   bool
}

func (m *mailbox) Send(_ context.Context, to, code string) error {
	if m.failed {
		return errMail
	}
	m.messages <- [2]string{to, code}
	return nil
}

func testSecret(t *testing.T) string {
	t.Helper()
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(key)
}

func TestRecoveryCodesExpireAndResetOnlyOnce(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	ctx := t.Context()
	owner := uuid.NewString()
	const email = "reader@example.test"
	previous, err := auth.Hash("original account passphrase")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO users(id,email,name,password,created_at) VALUES($1,$2,'Recovery fixture',$3,now())`, owner, email, previous); err != nil {
		t.Fatal(err)
	}
	inbox := &mailbox{messages: make(chan [2]string, 10)}
	service, err := New(db.DB, Config{Sender: inbox, Secret: testSecret(t)}, "http://localhost:8080", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := service.deliver(ctx, "unknown@example.test"); err != nil || len(inbox.messages) != 0 {
		t.Fatalf("unregistered address caused delivery: %v", err)
	}
	if err := service.deliver(ctx, email); err != nil {
		t.Fatal(err)
	}
	first := <-inbox.messages
	if first[0] != email || !validCode(first[1]) {
		t.Fatal("invalid recovery email")
	}
	var stored []byte
	if err := db.QueryRowContext(ctx, `SELECT code_digest FROM password_recoveries WHERE owner=$1`, owner).Scan(&stored); err != nil || len(stored) != 32 {
		t.Fatalf("code was not stored as a digest: %v", err)
	}
	if err := service.deliver(ctx, email); err != nil || len(inbox.messages) != 0 {
		t.Fatalf("resend cooldown was ignored: %v", err)
	}
	const nextPassword = "a replacement passphrase"
	bad := "00000000"
	if first[1] == bad {
		bad = "00000001"
	}
	for range 5 {
		if _, err := service.Confirm(ctx, email, bad, nextPassword); !errors.Is(err, ErrCode) {
			t.Fatalf("wrong code produced an unexpected result: %v", err)
		}
	}
	if _, err := service.Confirm(ctx, email, first[1], nextPassword); !errors.Is(err, ErrCode) {
		t.Fatalf("five failed attempts did not lock the code: %v", err)
	}
	forceResend := func(query string) {
		t.Helper()
		if _, err := db.ExecContext(ctx, query, owner); err != nil {
			t.Fatal(err)
		}
		if err := service.deliver(ctx, email); err != nil {
			t.Fatal(err)
		}
	}
	forceResend(`UPDATE password_recoveries SET issued_at=now()-interval '90 seconds' WHERE owner=$1`)
	second := <-inbox.messages
	if _, err := db.ExecContext(ctx, `UPDATE password_recoveries SET expires_at=now()-interval '1 second' WHERE owner=$1`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Confirm(ctx, email, second[1], nextPassword); !errors.Is(err, ErrCode) {
		t.Fatalf("expired code was accepted: %v", err)
	}
	forceResend(`UPDATE password_recoveries SET issued_at=now()-interval '90 seconds' WHERE owner=$1`)
	third := <-inbox.messages
	if _, err := db.ExecContext(ctx, `UPDATE users SET password=$2 WHERE id=$1`, owner, previous+"changed"); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Confirm(ctx, email, third[1], nextPassword); !errors.Is(err, ErrCode) {
		t.Fatalf("code survived an intervening password change: %v", err)
	}
	forceResend(`UPDATE password_recoveries SET issued_at=now()-interval '90 seconds' WHERE owner=$1`)
	fourth := <-inbox.messages
	forceResend(`UPDATE password_recoveries SET issued_at=now()-interval '90 seconds' WHERE owner=$1`)
	if len(inbox.messages) != 0 {
		t.Fatal("hourly per-account quota was ignored")
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO sessions(id,owner,digest,label,expires_at,created_at)
		VALUES($1,$2,$3,'Recovery fixture',now()+interval '1 hour',now())`, uuid.NewString(), owner, make([]byte, 32)); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Confirm(ctx, "someone-else@example.test", fourth[1], nextPassword); !errors.Is(err, ErrCode) {
		t.Fatalf("code accepted for a different account: %v", err)
	}
	result := make(chan error, 2)
	for range 2 {
		go func() { _, err := service.Confirm(ctx, email, fourth[1], nextPassword); result <- err }()
	}
	var succeeded int
	for range 2 {
		if err := <-result; err == nil {
			succeeded++
		} else if !errors.Is(err, ErrCode) {
			t.Fatal(err)
		}
	}
	if succeeded != 1 {
		t.Fatalf("a single code authorized %d password changes", succeeded)
	}
	var hash string
	var sessions int
	if err := db.QueryRowContext(ctx, `SELECT password,(SELECT count(*) FROM sessions WHERE owner=$1) FROM users WHERE id=$1`, owner).Scan(&hash, &sessions); err != nil {
		t.Fatal(err)
	}
	if !auth.Verify(nextPassword, hash) || sessions != 0 {
		t.Fatal("password change did not commit with session revocation")
	}
	inbox.failed = true
	if err := service.deliver(ctx, email); !errors.Is(err, errMail) {
		t.Fatalf("relay error missing: %v", err)
	}
	var expiry time.Time
	if err := db.QueryRowContext(ctx, `SELECT expires_at FROM password_recoveries WHERE owner=$1`, owner).Scan(&expiry); err != nil || expiry.After(time.Now()) {
		t.Fatalf("failed delivery left an active code: %v", err)
	}
}
