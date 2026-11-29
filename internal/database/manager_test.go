package database

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/sqliteshim"
)

func testIndexDB(t *testing.T, dir string) *bun.DB {
	t.Helper()
	dbPath := filepath.Join(dir, "index.db")
	sqldb, err := sql.Open(sqliteshim.ShimName, dbPath+"?_pragma=journal_mode(WAL)")
	require.NoError(t, err)
	sqldb.SetMaxOpenConns(1)
	indexDB := bun.NewDB(sqldb, sqlitedialect.New())
	require.NoError(t, indexDB.Ping())
	return indexDB
}

func TestNewDatabaseManager(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	defer func() { _ = indexDB.Close() }()

	wsPath := filepath.Join(dir, "workspaces")
	dm := NewDatabaseManager(indexDB, wsPath)

	assert.NotNil(t, dm)
	assert.Equal(t, indexDB, dm.Index())
}

func TestScan_CreatesDB(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	wsPath := filepath.Join(dir, "workspaces")
	dm := NewDatabaseManager(indexDB, wsPath)
	defer func() { _ = dm.Close() }()

	scanDB, err := dm.Scan("example.com")
	require.NoError(t, err)
	assert.NotNil(t, scanDB)

	dbFile := filepath.Join(wsPath, "example.com", "scan.db")
	_, err = os.Stat(dbFile)
	assert.NoError(t, err, "scan.db should exist on disk")
}

func TestScan_AutoMigratesTables(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	wsPath := filepath.Join(dir, "workspaces")
	dm := NewDatabaseManager(indexDB, wsPath)
	defer func() { _ = dm.Close() }()

	scanDB, err := dm.Scan("migrated.com")
	require.NoError(t, err)

	ctx := context.Background()
	for _, table := range []string{"assets", "vulnerabilities", "step_results", "artifacts", "event_logs"} {
		var count int
		err := scanDB.NewRaw("SELECT count(*) FROM "+table).Scan(ctx, &count)
		assert.NoError(t, err, "table %s should exist", table)
	}
}

func TestScan_EmptyWorkspace(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { _ = dm.Close() }()

	_, err := dm.Scan("")
	assert.Error(t, err)
}

func TestScan_CachesConnection(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { _ = dm.Close() }()

	db1, err := dm.Scan("test-ws")
	require.NoError(t, err)

	db2, err := dm.Scan("test-ws")
	require.NoError(t, err)

	assert.Same(t, db1, db2, "same workspace should return the same *bun.DB pointer")
}

func TestScan_ConcurrentAccess(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { _ = dm.Close() }()

	var wg sync.WaitGroup
	errs := make([]error, 10)

	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			ws := "ws-" + string(rune('a'+idx))
			_, errs[idx] = dm.Scan(ws)
		}(i)
	}

	wg.Wait()

	for i, err := range errs {
		assert.NoError(t, err, "goroutine %d should not error", i)
	}

	assert.Len(t, dm.ListOpenScans(), 10)
}

func TestCloseScan(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { _ = dm.Close() }()

	_, err := dm.Scan("target.com")
	require.NoError(t, err)
	assert.Contains(t, dm.ListOpenScans(), "target.com")

	err = dm.CloseScan("target.com")
	assert.NoError(t, err)
	assert.NotContains(t, dm.ListOpenScans(), "target.com")

	// Reopen should work
	scanDB, err := dm.Scan("target.com")
	require.NoError(t, err)
	assert.NotNil(t, scanDB)
	assert.Contains(t, dm.ListOpenScans(), "target.com")
}

func TestCloseScan_NotOpen(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { _ = dm.Close() }()

	err := dm.CloseScan("nonexistent")
	assert.NoError(t, err, "closing a workspace that was never opened should not error")
}

func TestClose_ClosesAll(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))

	workspaces := []string{"ws-alpha", "ws-beta", "ws-gamma"}
	for _, ws := range workspaces {
		_, err := dm.Scan(ws)
		require.NoError(t, err)
	}

	assert.Len(t, dm.ListOpenScans(), 3)

	err := dm.Close()
	assert.NoError(t, err)
	assert.Empty(t, dm.ListOpenScans())
}

func TestListOpenScans_Sorted(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	dm := NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { _ = dm.Close() }()

	for _, ws := range []string{"zz.com", "aa.com", "mm.com"} {
		_, err := dm.Scan(ws)
		require.NoError(t, err)
	}

	names := dm.ListOpenScans()
	assert.Equal(t, []string{"aa.com", "mm.com", "zz.com"}, names)
}

func TestGetScanDB_FallbackBehavior(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)

	oldDB := db
	oldDM := dm
	defer func() {
		db = oldDB
		dm = oldDM
	}()

	t.Run("no manager returns global DB", func(t *testing.T) {
		db = indexDB
		dm = nil
		result := GetScanDB("any-workspace")
		assert.Equal(t, indexDB, result)
	})

	t.Run("empty workspace returns global DB", func(t *testing.T) {
		db = indexDB
		dm = NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
		defer func() { _ = dm.Close() }()
		result := GetScanDB("")
		assert.Equal(t, indexDB, result)
	})

	t.Run("valid workspace returns scan DB", func(t *testing.T) {
		db = indexDB
		dm = NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
		defer func() { _ = dm.Close() }()
		result := GetScanDB("test-workspace")
		assert.NotNil(t, result)
		assert.NotEqual(t, indexDB, result)
	})
}
