package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/pgdriver"
	"github.com/uptrace/bun/driver/sqliteshim"
	"go.uber.org/zap"
)

var (
	db         *bun.DB
	dm         *DatabaseManager
	lazyConfig *config.Config
	lazyMu     sync.Mutex
)

// Connect establishes a database connection based on configuration.
// For SQLite, it also initializes the DatabaseManager for per-scan DB support.
func Connect(cfg *config.Config) (*bun.DB, error) {
	var indexDB *bun.DB
	var err error

	switch {
	case cfg.IsPostgres():
		indexDB, err = connectPostgres(cfg)
	case cfg.IsSQLite():
		indexDB, err = connectSQLite(cfg)
	default:
		return nil, fmt.Errorf("unsupported database engine: %s", cfg.Database.DBEngine)
	}
	if err != nil {
		return nil, err
	}

	wsPath := cfg.WorkspacesPath
	if wsPath == "" {
		wsPath = filepath.Join(cfg.BaseFolder, "workspaces")
	}
	if cfg.IsPostgres() {
		dm = NewSharedDatabaseManager(indexDB, wsPath)
	} else {
		dm = NewDatabaseManager(indexDB, wsPath)
	}

	return indexDB, nil
}

// connectSQLite establishes a SQLite connection
func connectSQLite(cfg *config.Config) (*bun.DB, error) {
	dbPath := cfg.GetDBPath()

	// Ensure directory exists
	dir := filepath.Dir(dbPath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return nil, fmt.Errorf("failed to create database directory: %w", err)
	}

	// Build DSN with pragmas for better performance
	dsn := fmt.Sprintf("%s?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)", dbPath)

	sqldb, err := sql.Open(sqliteshim.ShimName, dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open SQLite database: %w", err)
	}

	// SQLite connection pooling settings
	sqldb.SetMaxOpenConns(1) // SQLite only supports one writer at a time
	sqldb.SetMaxIdleConns(1)

	db = bun.NewDB(sqldb, sqlitedialect.New())

	// Test connection
	if err := db.Ping(); err != nil {
		return nil, fmt.Errorf("failed to ping SQLite database: %w", err)
	}

	// Apply additional performance pragmas
	applySQLitePerformancePragmas(context.Background())

	// Initialize cache after successful connection
	_ = InitCache(nil)

	return db, nil
}

// applySQLitePerformancePragmas applies additional SQLite performance settings
func applySQLitePerformancePragmas(ctx context.Context) {
	if db == nil {
		return
	}

	pragmas := []string{
		"PRAGMA synchronous = NORMAL", // Faster writes, safe with WAL
		"PRAGMA cache_size = -10000",  // 10MB cache (negative = KB)
		"PRAGMA temp_store = MEMORY",  // Temp tables in memory
		"PRAGMA mmap_size = 83886080", // 80MB memory-mapped I/O
	}

	for _, pragma := range pragmas {
		_, _ = db.ExecContext(ctx, pragma)
	}
}

// connectPostgres establishes a PostgreSQL connection
func connectPostgres(cfg *config.Config) (*bun.DB, error) {
	dsn := cfg.GetDSN()
	// pgdriver panics on a DSN without a user, so reject it with a usable message.
	if err := validatePostgresDSN(dsn); err != nil {
		return nil, err
	}
	opts := []pgdriver.Option{pgdriver.WithDSN(dsn)}
	if cfg.Database.ConnectionTimeout > 0 {
		opts = append(opts, pgdriver.WithDialTimeout(time.Duration(cfg.Database.ConnectionTimeout)*time.Second))
	}
	sqldb := sql.OpenDB(pgdriver.NewConnector(opts...))

	maxOpen := 25
	if cfg.Database.MaxOpenConns > 0 {
		maxOpen = cfg.Database.MaxOpenConns
	}
	maxIdle := 5
	if cfg.Database.MaxIdleConns > 0 {
		maxIdle = cfg.Database.MaxIdleConns
	}
	maxLifetime := 60
	if cfg.Database.ConnMaxLifetimeMin > 0 {
		maxLifetime = cfg.Database.ConnMaxLifetimeMin
	}
	maxIdleTime := 10
	if cfg.Database.ConnMaxIdleTimeMin > 0 {
		maxIdleTime = cfg.Database.ConnMaxIdleTimeMin
	}
	sqldb.SetMaxOpenConns(maxOpen)
	sqldb.SetMaxIdleConns(maxIdle)
	sqldb.SetConnMaxLifetime(time.Duration(maxLifetime) * time.Minute)
	sqldb.SetConnMaxIdleTime(time.Duration(maxIdleTime) * time.Minute)

	db = bun.NewDB(sqldb, pgdialect.New())

	// Test connection
	if err := db.Ping(); err != nil {
		return nil, fmt.Errorf("failed to connect to PostgreSQL (%s): %w", cfg.DatabaseDisplay(), err)
	}

	return db, nil
}

// validatePostgresDSN checks the parts pgdriver needs. Errors never echo the
// DSN, since it carries the password.
func validatePostgresDSN(dsn string) error {
	u, err := url.Parse(dsn)
	if err != nil {
		// url.Error text can quote fragments of the password, so drop it.
		return errors.New("invalid PostgreSQL URL: cannot parse it; expected postgres://user:password@host:5432/dbname " +
			"(percent-encode @ : / # ? in the password)")
	}
	if u.Scheme != "postgres" && u.Scheme != "postgresql" {
		return fmt.Errorf("invalid PostgreSQL URL: scheme must be postgres:// or postgresql://, got %q", u.Scheme)
	}
	if u.User == nil || u.User.Username() == "" {
		return errors.New("invalid PostgreSQL URL: no user; expected postgres://user:password@host:5432/dbname " +
			"(percent-encode @ : / # ? in the password)")
	}
	if u.Hostname() == "" {
		return errors.New("invalid PostgreSQL URL: no host; expected postgres://user:password@host:5432/dbname")
	}
	return nil
}

// SetLazyConfig stores a config for deferred database connection.
// The actual connection is established on the first GetDB() call.
func SetLazyConfig(cfg *config.Config) {
	lazyMu.Lock()
	defer lazyMu.Unlock()
	lazyConfig = cfg
}

// GetDB returns the index database instance (cross-workspace metadata).
// Connects lazily if SetLazyConfig was called but Connect has not yet been invoked.
func GetDB() *bun.DB {
	if dm != nil {
		return dm.Index()
	}
	if db != nil {
		return db
	}
	lazyMu.Lock()
	defer lazyMu.Unlock()
	if dm != nil {
		return dm.Index()
	}
	if db != nil {
		return db
	}
	if lazyConfig == nil {
		return nil
	}
	cfg := lazyConfig
	lazyConfig = nil
	if _, err := Connect(cfg); err != nil {
		return nil
	}
	if dm != nil {
		return dm.Index()
	}
	return db
}

// GetScanDB returns the scan database for a specific workspace.
// Scan DBs are opened lazily and cached by the DatabaseManager.
func GetScanDB(workspace string) *bun.DB {
	if dm == nil {
		return GetDB()
	}
	if workspace == "" {
		return GetDB()
	}
	scanDB, err := dm.Scan(workspace)
	if err != nil {
		logger.Get().Warn("GetScanDB: workspace DB unavailable",
			zap.String("workspace", workspace),
			zap.Error(err))
		return nil
	}
	return scanDB
}

// ScanDBShared reports whether every workspace's scan data lives in the one
// index database (PostgreSQL) rather than per-workspace scan.db files.
func ScanDBShared() bool {
	return dm != nil && dm.shared
}

// perWorkspaceScanDBs reports whether scan data is split into per-workspace
// SQLite files that have to be visited one by one.
func perWorkspaceScanDBs() bool {
	return dm != nil && !dm.shared
}

// PerWorkspaceScanDBs is the exported form of perWorkspaceScanDBs.
func PerWorkspaceScanDBs() bool {
	return perWorkspaceScanDBs()
}

// GetManager returns the DatabaseManager, or nil if not initialized.
func GetManager() *DatabaseManager {
	return dm
}

// SetDB sets the global database instance (for testing)
func SetDB(newDB *bun.DB) {
	db = newDB
}

// Close closes the database connection and cache
func Close() error {
	closeGlobalCache()

	if dm != nil {
		err := dm.Close()
		dm = nil
		db = nil
		return err
	}
	if db != nil {
		err := db.Close()
		db = nil
		return err
	}
	return nil
}

// Migrate runs database migrations
func Migrate(ctx context.Context) error {
	if err := MigrateIndex(ctx, db); err != nil {
		return err
	}
	return MigrateScan(ctx, db)
}

// orgScopedTables are the tables carrying an org_uuid column.
var orgScopedTables = []string{"workspaces", "assets", "vulnerabilities", "runs", "scans"}

// seedDefaultOrg inserts the built-in default org. Idempotent.
//
// The existence check keeps the steady-state path read-only; see backfillOrgUUID
// for why that matters on a Migrate that runs on nearly every command.
func seedDefaultOrg(ctx context.Context) error {
	exists, err := db.NewSelect().Model((*Org)(nil)).Where("uuid = ?", DefaultOrgUUID).Exists(ctx)
	if err != nil {
		return fmt.Errorf("failed to check for default org: %w", err)
	}
	if exists {
		return nil
	}

	org := &Org{
		UUID:        DefaultOrgUUID,
		Name:        DefaultOrgName,
		Description: "Default org for data not assigned to a specific org",
		CreatedAt:   time.Now(),
		UpdatedAt:   time.Now(),
	}

	_, err = db.NewInsert().
		Model(org).
		On("CONFLICT (uuid) DO NOTHING").
		Exec(ctx)
	if err != nil {
		return fmt.Errorf("failed to seed default org: %w", err)
	}
	return nil
}

// Transaction wraps a function in a database transaction
func Transaction(ctx context.Context, fn func(ctx context.Context, tx bun.Tx) error) error {
	return db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		return fn(ctx, tx)
	})
}

// IsSQLite returns true if the current database is SQLite
func IsSQLite() bool {
	if db == nil {
		return false
	}
	return db.Dialect().Name().String() == "sqlite"
}

// IsPostgres returns true if the current database is PostgreSQL
func IsPostgres() bool {
	if db == nil {
		return false
	}
	return db.Dialect().Name().String() == "pg"
}
