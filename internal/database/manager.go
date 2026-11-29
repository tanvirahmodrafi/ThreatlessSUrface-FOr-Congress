package database

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"

	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/sqliteshim"
	"go.uber.org/zap"
)

// DatabaseManager manages the dual-DB architecture: a single index DB for
// cross-workspace metadata and per-workspace scan DBs for workspace-scoped data.
//
// In shared mode (PostgreSQL) there are no per-workspace files: every
// workspace's scan tables live in the index DB, and rows are told apart by
// their workspace column.
type DatabaseManager struct {
	index    *bun.DB
	scans    sync.Map
	basePath string
	mu       sync.Mutex

	shared        bool
	sharedMigrate sync.Once
	sharedErr     error
}

// NewDatabaseManager creates a manager with the given index DB and workspace base path.
func NewDatabaseManager(indexDB *bun.DB, workspacesPath string) *DatabaseManager {
	return &DatabaseManager{
		index:    indexDB,
		basePath: workspacesPath,
	}
}

// NewSharedDatabaseManager creates a manager whose scan data lives in the index
// DB itself. Used for PostgreSQL, where one server database serves every
// workspace and per-workspace SQLite files would sit outside it.
func NewSharedDatabaseManager(indexDB *bun.DB, workspacesPath string) *DatabaseManager {
	return &DatabaseManager{
		index:    indexDB,
		basePath: workspacesPath,
		shared:   true,
	}
}

// Shared reports whether scan data lives in the index DB.
func (dm *DatabaseManager) Shared() bool {
	return dm.shared
}

// Index returns the index database connection.
func (dm *DatabaseManager) Index() *bun.DB {
	return dm.index
}

// Scan returns a cached or newly opened scan DB for the given workspace.
// The database file is created at <basePath>/<workspace>/scan.db on first access.
func (dm *DatabaseManager) Scan(workspace string) (*bun.DB, error) {
	if workspace == "" {
		return nil, fmt.Errorf("workspace name is required")
	}

	if dm.shared {
		if err := dm.migrateShared(); err != nil {
			return nil, err
		}
		return dm.index, nil
	}

	if v, ok := dm.scans.Load(workspace); ok {
		return v.(*bun.DB), nil
	}

	dm.mu.Lock()
	defer dm.mu.Unlock()

	if v, ok := dm.scans.Load(workspace); ok {
		return v.(*bun.DB), nil
	}

	scanDB, err := dm.openScanDB(workspace)
	if err != nil {
		return nil, err
	}

	dm.scans.Store(workspace, scanDB)
	logger.Get().Debug("opened scan database", zap.String("workspace", workspace))
	return scanDB, nil
}

// migrateShared creates the scan tables in the shared index DB once, the first
// time any workspace needs them, so a server that never ran `tango db migrate`
// still works.
func (dm *DatabaseManager) migrateShared() error {
	dm.sharedMigrate.Do(func() {
		dm.sharedErr = MigrateScan(context.Background(), dm.index)
	})
	if dm.sharedErr != nil {
		return fmt.Errorf("failed to migrate scan tables: %w", dm.sharedErr)
	}
	return nil
}

// CloseScan closes the scan DB for a workspace and removes it from the cache.
func (dm *DatabaseManager) CloseScan(workspace string) error {
	v, ok := dm.scans.LoadAndDelete(workspace)
	if !ok {
		return nil
	}
	scanDB := v.(*bun.DB)
	if err := scanDB.Close(); err != nil {
		return fmt.Errorf("failed to close scan DB for %s: %w", workspace, err)
	}
	logger.Get().Debug("closed scan database", zap.String("workspace", workspace))
	return nil
}

// Close closes the index DB and all open scan DBs.
func (dm *DatabaseManager) Close() error {
	var firstErr error

	dm.scans.Range(func(key, value any) bool {
		ws := key.(string)
		scanDB := value.(*bun.DB)
		if err := scanDB.Close(); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("failed to close scan DB for %s: %w", ws, err)
		}
		dm.scans.Delete(key)
		return true
	})

	if dm.index != nil {
		if err := dm.index.Close(); err != nil && firstErr == nil {
			firstErr = fmt.Errorf("failed to close index DB: %w", err)
		}
	}

	return firstErr
}

// ListOpenScans returns the workspace names with open scan DB connections.
func (dm *DatabaseManager) ListOpenScans() []string {
	var names []string
	dm.scans.Range(func(key, _ any) bool {
		names = append(names, key.(string))
		return true
	})
	sort.Strings(names)
	return names
}

// openScanDB creates and opens a SQLite database at the workspace's scan.db path.
func (dm *DatabaseManager) openScanDB(workspace string) (*bun.DB, error) {
	dbPath := filepath.Join(dm.basePath, workspace, "scan.db")

	if err := os.MkdirAll(filepath.Dir(dbPath), 0755); err != nil {
		return nil, fmt.Errorf("failed to create workspace directory: %w", err)
	}

	dsn := fmt.Sprintf("%s?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)", dbPath)

	sqldb, err := sql.Open(sqliteshim.ShimName, dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open scan database: %w", err)
	}

	sqldb.SetMaxOpenConns(1)
	sqldb.SetMaxIdleConns(1)

	scanDB := bun.NewDB(sqldb, sqlitedialect.New())

	if err := scanDB.Ping(); err != nil {
		_ = scanDB.Close()
		return nil, fmt.Errorf("failed to ping scan database: %w", err)
	}

	ctx := context.Background()
	pragmas := []string{
		"PRAGMA synchronous = NORMAL",
		"PRAGMA cache_size = -5000",
		"PRAGMA temp_store = MEMORY",
		"PRAGMA mmap_size = 41943040",
	}
	for _, p := range pragmas {
		_, _ = scanDB.ExecContext(ctx, p)
	}

	if err := MigrateScan(ctx, scanDB); err != nil {
		_ = scanDB.Close()
		return nil, fmt.Errorf("failed to migrate scan database for %s: %w", workspace, err)
	}

	return scanDB, nil
}
