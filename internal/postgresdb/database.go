package postgresdb

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"time"

	"github.com/golang-migrate/migrate/v4"
	migratedriver "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/stdlib"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

//go:embed migrations/*.sql
var migrations embed.FS

// SchemaVersion is the latest PostgreSQL migration bundled with this build.
const SchemaVersion = 3

// Version 3 adds encrypted local-provider settings outside the workspace
// feed. This release can continue serving the existing data after rollback.
const maximumCompatibleSchemaVersion = 3

type Config struct {
	URL          string
	MigrationURL string
	MaxOpen      int
	MaxIdle      int
}

// Database keeps GORM and explicit SQL on the same connection pool.
type Database struct {
	*sql.DB
	ORM *gorm.DB
}

type Transaction struct {
	*sql.Tx
	ORM *gorm.DB
}

func Connect(ctx context.Context, url string, maxOpen, maxIdle int) (*sql.DB, error) {
	if url == "" {
		return nil, errors.New("DATABASE_URL is required")
	}
	config, err := pgx.ParseConfig(url)
	if err != nil {
		return nil, errors.New("invalid PostgreSQL connection configuration")
	}
	if config.ConnectTimeout == 0 {
		config.ConnectTimeout = 5 * time.Second
	}
	db := stdlib.OpenDB(*config)
	db.SetMaxOpenConns(maxOpen)
	db.SetMaxIdleConns(maxIdle)
	db.SetConnMaxIdleTime(5 * time.Minute)
	ping, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	if err := db.PingContext(ping); err != nil {
		db.Close()
		return nil, safeError("connect to PostgreSQL", err)
	}
	return db, nil
}

func safeError(operation string, err error) error {
	var postgresError *pgconn.PgError
	if errors.As(err, &postgresError) {
		return fmt.Errorf("%s failed (SQLSTATE %s)", operation, postgresError.Code)
	}
	return fmt.Errorf("%s failed", operation)
}

func Migrate(ctx context.Context, url string) error {
	db, err := Connect(ctx, url, 2, 1)
	if err != nil {
		return err
	}
	defer db.Close()
	version, dirty, err := readSchema(ctx, db)
	if err == nil && version > SchemaVersion {
		if !schemaCompatible(version, dirty) {
			return errors.New("PostgreSQL schema is not ready")
		}
		return nil
	}
	driver, err := migratedriver.WithInstance(db, &migratedriver.Config{StatementTimeout: 2 * time.Minute})
	if err != nil {
		return safeError("initialize PostgreSQL migration driver", err)
	}
	source, err := iofs.New(migrations, "migrations")
	if err != nil {
		driver.Close()
		return err
	}
	runner, err := migrate.NewWithInstance("iofs", source, "postgres", driver)
	if err != nil {
		source.Close()
		driver.Close()
		return err
	}
	defer runner.Close()
	runner.LockTimeout = 20 * time.Second
	stop := context.AfterFunc(ctx, func() {
		select {
		case runner.GracefulStop <- true:
		default:
		}
	})
	defer stop()
	if err = runner.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		var dirty migrate.ErrDirty
		if errors.As(err, &dirty) {
			return fmt.Errorf("PostgreSQL schema migration %d requires recovery", dirty.Version)
		}
		return safeError("apply PostgreSQL migrations", err)
	}
	return ctx.Err()
}

func Open(ctx context.Context, config Config) (*Database, error) {
	if config.MaxOpen < 1 || config.MaxIdle < 0 || config.MaxIdle > config.MaxOpen {
		return nil, errors.New("invalid PostgreSQL connection pool limits")
	}
	migrationURL := config.MigrationURL
	if migrationURL == "" {
		migrationURL = config.URL
	}
	if err := Migrate(ctx, migrationURL); err != nil {
		return nil, err
	}
	sqlDB, err := Connect(ctx, config.URL, config.MaxOpen, config.MaxIdle)
	if err != nil {
		return nil, err
	}
	if err := checkSchema(ctx, sqlDB); err != nil {
		sqlDB.Close()
		return nil, err
	}
	orm, err := gorm.Open(postgres.New(postgres.Config{Conn: sqlDB}), &gorm.Config{
		DisableAutomaticPing: true,
		Logger:               logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		sqlDB.Close()
		return nil, safeError("initialize GORM PostgreSQL connection", err)
	}
	return &Database{DB: sqlDB, ORM: orm}, nil
}

func readSchema(ctx context.Context, db *sql.DB) (version int, dirty bool, err error) {
	check, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	err = db.QueryRowContext(check, "SELECT version,dirty FROM schema_migrations").Scan(&version, &dirty)
	return
}

func schemaCompatible(version int, dirty bool) bool {
	return !dirty && version >= SchemaVersion && version <= maximumCompatibleSchemaVersion
}

func checkSchema(ctx context.Context, db *sql.DB) error {
	version, dirty, err := readSchema(ctx, db)
	if err != nil {
		return safeError("check PostgreSQL schema", err)
	}
	if !schemaCompatible(version, dirty) {
		return errors.New("PostgreSQL schema is not ready")
	}
	return nil
}

func (d *Database) Ready(ctx context.Context) error {
	return checkSchema(ctx, d.DB)
}

func (d *Database) Begin(ctx context.Context, options *sql.TxOptions) (*Transaction, error) {
	orm := d.ORM.WithContext(ctx).Begin(options)
	if orm.Error != nil {
		return nil, orm.Error
	}
	tx, ok := orm.Statement.ConnPool.(*sql.Tx)
	if !ok {
		orm.Rollback()
		return nil, errors.New("expected a PostgreSQL SQL transaction")
	}
	return &Transaction{Tx: tx, ORM: orm}, nil
}

// LockOwner serializes the account's writers without blocking writes for other owners.
// Writers hold this lock until their changes and synchronization records commit together.
func LockOwner(ctx context.Context, tx *sql.Tx, owner string) error {
	var id string
	return tx.QueryRowContext(ctx, "SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", owner).Scan(&id)
}
