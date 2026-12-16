package aiworkspace

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"noted/internal/postgresdb"
	"noted/internal/retrieval"
	"noted/internal/storage"
)

const conversationColumns = `id,title,selection,created_at,updated_at`

type scanner interface{ Scan(...any) error }

func scanConversation(row scanner) (Conversation, error) {
	var c Conversation
	var selection []byte
	var created, updated sql.NullTime
	err := row.Scan(&c.ID, &c.Title, &selection, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrMissing
	}
	if err != nil {
		return c, err
	}
	c.CreatedAt, c.UpdatedAt = created.Time.UnixMilli(), updated.Time.UnixMilli()
	return c, json.Unmarshal(selection, &c.Selection)
}

func (s *Service) List(ctx context.Context, owner, after string) ([]Conversation, error) {
	if after != "" && !storage.ValidID(after) {
		return nil, ErrInput
	}
	return scanConversations(ctx, s.db, `SELECT `+conversationColumns+` FROM ai_conversations
		WHERE owner=$1 AND ($2='' OR (updated_at,id) < (
			SELECT updated_at,id FROM ai_conversations WHERE owner=$1 AND id=nullif($2,'')::uuid
		)) ORDER BY updated_at DESC,id DESC LIMIT 30`, owner, after)
}

func scanConversations(ctx context.Context, db reader, statement, owner string, args ...any) ([]Conversation, error) {
	rows, err := db.QueryContext(ctx, statement, append([]any{owner}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Conversation{}
	for rows.Next() {
		item, err := scanConversation(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (s *Service) Create(ctx context.Context, owner string) (Conversation, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Conversation{}, err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, owner); err != nil {
		return Conversation{}, err
	}
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM ai_conversations WHERE owner=$1`, owner).Scan(&count); err != nil {
		return Conversation{}, err
	}
	if count >= maxThreads {
		return Conversation{}, ErrInput
	}
	var c Conversation
	id := uuid.NewString()
	c, err = scanConversation(tx.QueryRowContext(ctx, `INSERT INTO ai_conversations(owner,id,title)
		VALUES($1,$2,'New conversation') RETURNING `+conversationColumns, owner, id))
	if err != nil {
		return Conversation{}, err
	}
	return c, tx.Commit()
}

func fetchConversation(ctx context.Context, tx reader, owner, id string, lock bool) (Conversation, error) {
	if !storage.ValidID(id) {
		return Conversation{}, ErrMissing
	}
	statement := `SELECT ` + conversationColumns + ` FROM ai_conversations WHERE owner=$1 AND id=$2`
	if lock {
		statement += " FOR UPDATE"
	}
	return scanConversation(tx.QueryRowContext(ctx, statement, owner, id))
}

func (s *Service) Detail(ctx context.Context, owner, id string) (Detail, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return Detail{}, err
	}
	defer tx.Rollback()
	c, err := fetchConversation(ctx, tx, owner, id, false)
	if err != nil {
		return Detail{}, err
	}
	messages, err := readMessages(ctx, tx, owner, id)
	return Detail{Conversation: c, Messages: messages}, err
}

func readMessages(ctx context.Context, tx reader, owner, id string) ([]Message, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id,role,
		CASE WHEN state='streaming' AND lease_until<=now() THEN 'stopped' ELSE state END,
		body,model,context,latency_ms,failure,created_at FROM ai_messages WHERE owner=$1 AND conversation=$2 ORDER BY ordinal`, owner, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Message{}
	for rows.Next() {
		var item Message
		var raw []byte
		var created sql.NullTime
		if err := rows.Scan(&item.ID, &item.Role, &item.State, &item.Text, &item.Model, &raw, &item.LatencyMS,
			&item.Failure, &created); err != nil {
			return nil, err
		}
		item.CreatedAt = created.Time.UnixMilli()
		if raw != nil {
			item.Context = new(retrieval.Result)
			if err := json.Unmarshal(raw, item.Context); err != nil {
				return nil, err
			}
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (s *Service) Delete(ctx context.Context, owner, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := fetchConversation(ctx, tx, owner, id, true); err != nil {
		return err
	}
	var active bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ai_messages WHERE owner=$1 AND conversation=$2
		AND state='streaming' AND lease_until>now())`, owner, id).Scan(&active); err != nil {
		return err
	}
	if active {
		return ErrConflict
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM ai_conversations WHERE owner=$1 AND id=$2`, owner, id); err != nil {
		return err
	}
	return tx.Commit()
}

func Export(ctx context.Context, tx *sql.Tx, owner string) ([]Detail, error) {
	items, err := scanConversations(ctx, tx, `SELECT `+conversationColumns+` FROM ai_conversations WHERE owner=$1 ORDER BY id`, owner)
	if err != nil {
		return nil, err
	}
	result := make([]Detail, 0, len(items))
	for _, item := range items {
		messages, err := readMessages(ctx, tx, owner, item.ID)
		if err != nil {
			return nil, err
		}
		result = append(result, Detail{Conversation: item, Messages: messages})
	}
	return result, nil
}

func titleFor(text string) string {
	title := strings.Join(strings.Fields(text), " ")
	if len(title) <= 80 {
		return title
	}
	end := 77
	for !utf8.RuneStart(title[end]) {
		end--
	}
	return strings.TrimSpace(title[:end]) + "…"
}
