package legacydb

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	_ "modernc.org/sqlite"

	"noted/internal/postgresdb"
)

type table struct {
	name    string
	columns string
	order   string
}

var tables = []table{
	{"users", "id,email,name,password,created_at", "id"},
	{"sessions", "id,owner,digest,label,created_at,expires_at", "id"},
	{"devices", "owner,id,cursor,seen_at", "owner,id"},
	{"folders", "owner,id,revision,data,updated_at", "owner,id"},
	{"notes", "owner,id,revision,data,updated_at", "owner,id"},
	{"note_revisions", "owner,id,revision,data,updated_at", "owner,id,revision"},
	{"tags", "owner,id,revision,data,updated_at", "owner,id"},
	{"note_tags", "owner,note,tag", "owner,note,tag"},
	{"mind_maps", "owner,id,revision,data,updated_at", "owner,id"},
	{"mind_map_nodes", "owner,map,id,data", "owner,map,id"},
	{"mind_map_edges", "owner,map,id,source,target", "owner,map,id"},
	{"user_preferences", "owner,id,revision,data,updated_at", "owner,id"},
	{"change_log", "sequence,owner,record", "sequence"},
	{"processed_mutations", "owner,device,id,fingerprint,result", "owner,device,id"},
	{"tombstones", "owner,kind,id,revision,updated_at", "owner,kind,id"},
	{"note_shares", "owner,note_id,token,mode,show_updated,generation,total_views,last_viewed_at", "owner,note_id"},
	{"note_share_visits", "owner,note_id,visit,viewed_at", "owner,note_id,visit"},
}

func openSource(path string) (*sql.DB, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, errors.New("invalid SQLite source path")
	}
	dsn := url.URL{Scheme: "file", Path: absolute, RawQuery: "mode=ro&_pragma=query_only(ON)&_pragma=busy_timeout(5000)"}
	return sql.Open("sqlite", dsn.String())
}

func validateSource(ctx context.Context, source *sql.Tx) (int, error) {
	var integrity string
	if err := source.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&integrity); err != nil {
		return 0, errors.New("could not read the SQLite snapshot for the integrity check")
	}
	if integrity != "ok" {
		return 0, errors.New("SQLite source integrity check failed")
	}
	rows, err := source.QueryContext(ctx, "PRAGMA foreign_key_check")
	if err != nil {
		return 0, errors.New("SQLite foreign key check failed")
	}
	invalid := rows.Next()
	err = errors.Join(rows.Err(), rows.Close())
	if invalid || err != nil {
		return 0, errors.New("SQLite source contains invalid foreign keys")
	}
	versions, err := source.QueryContext(ctx, "SELECT name FROM migrations ORDER BY name")
	if err != nil {
		return 0, errors.New("could not inspect the noted SQLite schema")
	}
	defer versions.Close()
	known := []string{"001_initial.sql", "002_change_lookup.sql", "003_note_shares.sql", "004_fts_secure_delete.sql"}
	version := 0
	for versions.Next() {
		var name string
		if err := versions.Scan(&name); err != nil || version >= len(known) || name != known[version] {
			return 0, errors.New("unsupported noted SQLite schema")
		}
		version++
	}
	if versions.Err() != nil || version == 0 {
		return 0, errors.New("unsupported noted SQLite schema")
	}
	return version, nil
}

func databaseError(operation string, err error) error {
	var postgresError *pgconn.PgError
	if errors.As(err, &postgresError) {
		return fmt.Errorf("%s failed (SQLSTATE %s)", operation, postgresError.Code)
	}
	return fmt.Errorf("%s failed", operation)
}

func Import(ctx context.Context, sqlitePath, postgresURL string, dryRun bool, progress io.Writer) error {
	sourceDB, err := openSource(sqlitePath)
	if err != nil {
		return err
	}
	defer sourceDB.Close()
	source, err := sourceDB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return errors.New("could not open the SQLite snapshot")
	}
	defer source.Rollback()
	version, err := validateSource(ctx, source)
	if err != nil {
		return err
	}
	fmt.Fprintf(progress, "Verified SQLite schema %d.\n", version)
	targetDB, err := postgresdb.Connect(ctx, postgresURL, 2, 1)
	if err != nil {
		return err
	}
	defer targetDB.Close()
	target, err := targetDB.BeginTx(ctx, nil)
	if err != nil {
		return databaseError("begin PostgreSQL import", err)
	}
	defer target.Rollback()
	if err := verifyEmptyTarget(ctx, target); err != nil {
		return err
	}
	for _, table := range tables {
		if version < 3 && (table.name == "note_shares" || table.name == "note_share_visits") {
			continue
		}
		count, err := copyTable(ctx, source, target, table)
		if err != nil {
			return err
		}
		fmt.Fprintf(progress, "Verified %d rows in %s.\n", count, table.name)
	}
	result, err := target.ExecContext(ctx, `
		INSERT INTO sync_counters(owner,last_sequence)
		SELECT u.id,greatest(
			coalesce((SELECT max(c.sequence) FROM change_log c WHERE c.owner=u.id),0),
			coalesce((SELECT max(d.cursor) FROM devices d WHERE d.owner=u.id),0)
		) FROM users u`)
	if err != nil {
		return databaseError("preserve synchronization sequences", err)
	}
	counters, err := result.RowsAffected()
	if err != nil {
		return errors.New("could not validate synchronization counters")
	}
	var users int64
	if err := target.QueryRowContext(ctx, "SELECT count(*) FROM users").Scan(&users); err != nil || counters != users {
		return errors.New("synchronization counter count did not match the imported accounts")
	}
	if _, err := target.ExecContext(ctx, "SET CONSTRAINTS ALL IMMEDIATE"); err != nil {
		return databaseError("validate imported foreign keys", err)
	}
	if dryRun {
		if err := target.Rollback(); err != nil {
			return databaseError("roll back dry run", err)
		}
		fmt.Fprintln(progress, "Dry run passed. PostgreSQL changes were rolled back.")
		return nil
	}
	if err := target.Commit(); err != nil {
		return databaseError("commit PostgreSQL import", err)
	}
	fmt.Fprintln(progress, "PostgreSQL import committed.")
	return nil
}

func verifyEmptyTarget(ctx context.Context, target *sql.Tx) error {
	var version int
	var dirty bool
	if err := target.QueryRowContext(ctx, "SELECT version,dirty FROM schema_migrations").Scan(&version, &dirty); err != nil ||
		version < 1 || version > postgresdb.SchemaVersion || dirty {
		return errors.New("target must have a clean, supported noted PostgreSQL schema")
	}
	names := []string{"sync_counters"}
	if version >= 2 {
		names = append(names, "knowledge_graphs")
	}
	if version >= 3 {
		names = append(names, "local_providers")
	}
	if version >= 4 {
		names = append(names, "embedding_profiles")
	}
	if version >= 5 {
		names = append(names, "ai_conversations")
	}
	if version >= 6 {
		names = append(names, "password_recoveries")
	}
	if version >= 7 {
		names = append(names, "knowledge_api_tokens")
	}
	for _, table := range tables {
		names = append(names, table.name)
	}
	if _, err := target.ExecContext(ctx, "LOCK TABLE "+strings.Join(names, ",")+" IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		return databaseError("lock PostgreSQL import tables", err)
	}
	for _, name := range names {
		var populated bool
		if err := target.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM "+name+")").Scan(&populated); err != nil {
			return databaseError("inspect target "+name, err)
		}
		if populated {
			return fmt.Errorf("target %s already contains data", name)
		}
	}
	return nil
}

func copyTable(ctx context.Context, source, target *sql.Tx, table table) (int64, error) {
	rows, err := source.QueryContext(ctx, "SELECT "+table.columns+" FROM "+table.name+" ORDER BY "+table.order)
	if err != nil {
		return 0, fmt.Errorf("could not read SQLite table %s", table.name)
	}
	defer rows.Close()
	columns := strings.Split(table.columns, ",")
	placeholders, comparisons := make([]string, len(columns)), make([]string, len(columns))
	values, destinations := make([]any, len(columns)), make([]any, len(columns))
	for index, column := range columns {
		parameter := fmt.Sprintf("$%d", index+1)
		placeholders[index] = parameter
		comparisons[index] = column + " IS NOT DISTINCT FROM " + parameter
		destinations[index] = &values[index]
	}
	insert, err := target.PrepareContext(ctx, "INSERT INTO "+table.name+"("+table.columns+") VALUES("+
		strings.Join(placeholders, ",")+") RETURNING "+strings.Join(comparisons, " AND "))
	if err != nil {
		return 0, databaseError("prepare import for "+table.name, err)
	}
	defer insert.Close()
	var count int64
	for rows.Next() {
		if err := rows.Scan(destinations...); err != nil {
			return 0, fmt.Errorf("could not read a SQLite row in %s", table.name)
		}
		for index, column := range columns {
			if err := convertValue(table.name, column, &values[index]); err != nil {
				return 0, fmt.Errorf("could not convert %s.%s", table.name, column)
			}
		}
		var matches bool
		if err := insert.QueryRowContext(ctx, values...).Scan(&matches); err != nil {
			return 0, databaseError("import "+table.name, err)
		}
		if !matches {
			return 0, fmt.Errorf("content check failed for %s", table.name)
		}
		count++
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return 0, fmt.Errorf("could not finish reading SQLite table %s", table.name)
	}
	var expected, actual int64
	if err := source.QueryRowContext(ctx, "SELECT count(*) FROM "+table.name).Scan(&expected); err != nil {
		return 0, fmt.Errorf("could not count SQLite table %s", table.name)
	}
	if err := target.QueryRowContext(ctx, "SELECT count(*) FROM "+table.name).Scan(&actual); err != nil {
		return 0, databaseError("count target "+table.name, err)
	}
	if count != expected || count != actual {
		return 0, fmt.Errorf("row count mismatch for %s", table.name)
	}
	return count, nil
}

func convertValue(table, column string, value *any) error {
	switch {
	case (table == "users" || table == "sessions") && (column == "created_at" || column == "expires_at"):
		millis, ok := (*value).(int64)
		if !ok {
			return errors.New("expected a timestamp")
		}
		*value = time.UnixMilli(millis).UTC()
	case table == "note_shares" && column == "show_updated":
		integer, ok := (*value).(int64)
		if !ok || integer < 0 || integer > 1 {
			return errors.New("expected a boolean")
		}
		*value = integer == 1
	}
	return nil
}
