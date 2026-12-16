package shares

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"time"

	"noted/internal/postgresdb"
	"noted/internal/storage"
)

type Store struct {
	DB *postgresdb.Database
}

type Settings struct {
	Mode        string `json:"mode"`
	ShowUpdated bool   `json:"showUpdated"`
	Regenerate  bool   `json:"regenerate,omitempty"`
}

type Status struct {
	Enabled      bool   `json:"enabled"`
	Token        string `json:"-"`
	URL          string `json:"url,omitempty"`
	Mode         string `json:"mode"`
	ShowUpdated  bool   `json:"showUpdated"`
	TotalViews   int64  `json:"totalViews"`
	RecentViews  int64  `json:"recentViews"`
	LastViewedAt int64  `json:"lastViewedAt,omitempty"`
	Live         int    `json:"live"`
}

type Document struct {
	Title     string  `json:"title"`
	Body      *string `json:"body,omitempty"`
	UpdatedAt int64   `json:"updatedAt,omitempty"`
}

type Version struct {
	Note, Share int64
}

const activeShare = ` FROM note_shares s JOIN notes n ON n.owner=s.owner AND n.id=s.note_id
	WHERE s.token=$1 AND n.data->>'state'='active'`

func ValidToken(token string) bool {
	if len(token) != base64.RawURLEncoding.EncodedLen(32) {
		return false
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(token)
	return err == nil && len(raw) == 32
}

func load(ctx context.Context, q storage.Queryer, owner, id string) (Status, error) {
	var status Status
	err := q.QueryRowContext(ctx, `SELECT coalesce(s.token,''), coalesce(s.mode,'full'), coalesce(s.show_updated,false),
		coalesce(s.total_views,0), coalesce(s.last_viewed_at,0),
		(SELECT count(*) FROM note_share_visits v WHERE v.owner=n.owner AND v.note_id=n.id AND v.viewed_at >= $1)
		FROM notes n LEFT JOIN note_shares s ON s.owner=n.owner AND s.note_id=n.id
		WHERE n.owner=$2 AND n.id=$3`, time.Now().Add(-7*24*time.Hour).UnixMilli(), owner, id).
		Scan(&status.Token, &status.Mode, &status.ShowUpdated, &status.TotalViews, &status.LastViewedAt, &status.RecentViews)
	status.Enabled = status.Token != ""
	return status, err
}

func (s Store) Status(ctx context.Context, owner, id string) (Status, error) {
	if !storage.ValidID(id) {
		return Status{}, storage.ErrMissing
	}
	return load(ctx, s.DB, owner, id)
}

// Update applies settings, enabling a fresh link if none exists. A nil settings value revokes the link.
func (s Store) Update(ctx context.Context, owner, id string, settings *Settings) (Status, string, error) {
	if !storage.ValidID(id) {
		return Status{}, "", storage.ErrMissing
	}
	if settings != nil && settings.Mode != "full" && settings.Mode != "title" {
		return Status{}, "", storage.ErrInvalid
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Status{}, "", err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, owner); err != nil {
		return Status{}, "", err
	}
	previous, err := load(ctx, tx, owner, id)
	if err != nil {
		return Status{}, "", err
	}
	if settings == nil {
		_, err = tx.ExecContext(ctx, "UPDATE note_shares SET token=NULL,generation=generation+1 WHERE owner=$1 AND note_id=$2 AND token IS NOT NULL", owner, id)
	} else {
		token := previous.Token
		if token == "" || settings.Regenerate {
			var secret [32]byte
			rand.Read(secret[:])
			token = base64.RawURLEncoding.EncodeToString(secret[:])
		}
		var result sql.Result
		result, err = tx.ExecContext(ctx, `INSERT INTO note_shares(owner,note_id,token,mode,show_updated)
			SELECT owner,id,$1,$2,$3 FROM notes WHERE owner=$4 AND id=$5 AND data->>'state'='active'
			ON CONFLICT(owner,note_id) DO UPDATE SET token=excluded.token, mode=excluded.mode,
			show_updated=excluded.show_updated, generation=note_shares.generation+1`, token, settings.Mode, settings.ShowUpdated, owner, id)
		if err == nil {
			var count int64
			count, err = result.RowsAffected()
			if err == nil && count == 0 {
				err = storage.ErrMissing
			}
		}
	}
	if err != nil {
		return Status{}, "", err
	}
	status, err := load(ctx, tx, owner, id)
	if err == nil {
		err = tx.Commit()
	}
	return status, previous.Token, err
}

func (s Store) Document(ctx context.Context, token string) (Document, error) {
	var doc Document
	err := s.DB.QueryRowContext(ctx, `SELECT n.data->>'title',
		CASE WHEN s.mode='full' THEN n.data->>'body' ELSE NULL END,
		CASE WHEN s.show_updated THEN n.updated_at ELSE 0 END`+activeShare, token).
		Scan(&doc.Title, &doc.Body, &doc.UpdatedAt)
	return doc, err
}

func (s Store) Version(ctx context.Context, token string) (Version, error) {
	var version Version
	err := s.DB.QueryRowContext(ctx, "SELECT n.revision,s.generation"+activeShare, token).Scan(&version.Note, &version.Share)
	return version, err
}

// RecordVisit counts a display once across stream reconnects and retains only recent visit IDs.
func (s Store) RecordVisit(ctx context.Context, token, visit string) (Version, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Version{}, err
	}
	defer tx.Rollback()
	var owner, id string
	var version Version
	if err := tx.QueryRowContext(ctx, "SELECT s.owner,s.note_id,n.revision,s.generation"+activeShare+" FOR NO KEY UPDATE OF s", token).
		Scan(&owner, &id, &version.Note, &version.Share); err != nil {
		return Version{}, err
	}
	now := time.Now()
	result, err := tx.ExecContext(ctx, `INSERT INTO note_share_visits(owner,note_id,visit,viewed_at)
		VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, owner, id, visit, now.UnixMilli())
	if err != nil {
		return Version{}, err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return Version{}, err
	}
	if count > 0 {
		if _, err := tx.ExecContext(ctx, `UPDATE note_shares SET total_views=total_views+1,last_viewed_at=$1
			WHERE owner=$2 AND note_id=$3`, now.UnixMilli(), owner, id); err != nil {
			return Version{}, err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM note_share_visits WHERE owner=$1 AND note_id=$2 AND viewed_at<$3",
			owner, id, now.Add(-30*24*time.Hour).UnixMilli()); err != nil {
			return Version{}, err
		}
	}
	return version, tx.Commit()
}

// Export includes sharing preferences and aggregates without exporting active bearer links.
func Export(ctx context.Context, tx *sql.Tx, owner string) ([]map[string]any, error) {
	rows, err := tx.QueryContext(ctx, `SELECT note_id, token IS NOT NULL, mode, show_updated, total_views, coalesce(last_viewed_at,0)
		FROM note_shares WHERE owner=$1 ORDER BY note_id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	results := []map[string]any{}
	for rows.Next() {
		var id string
		var status Status
		if err := rows.Scan(&id, &status.Enabled, &status.Mode, &status.ShowUpdated, &status.TotalViews, &status.LastViewedAt); err != nil {
			return nil, err
		}
		results = append(results, map[string]any{"noteId": id, "enabled": status.Enabled, "mode": status.Mode, "showUpdated": status.ShowUpdated,
			"totalViews": status.TotalViews, "lastViewedAt": status.LastViewedAt})
	}
	return results, rows.Err()
}

// ActiveNoteIDs returns the owner's current links without returning bearer tokens.
func ActiveNoteIDs(ctx context.Context, db *sql.DB, owner string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT s.note_id FROM note_shares s JOIN notes n ON n.owner=s.owner AND n.id=s.note_id
		WHERE s.owner=$1 AND s.token IS NOT NULL AND n.data->>'state'='active' ORDER BY s.note_id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
