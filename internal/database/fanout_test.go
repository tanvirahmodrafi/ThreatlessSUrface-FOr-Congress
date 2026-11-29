package database

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestFanOutQuery_NoWorkspaces(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	defer func() { _ = indexDB.Close() }()

	oldDM := dm
	dm = NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() { dm = oldDM }()

	results, err := FanOutQuery[string](context.Background(), func(ctx context.Context, ws string, db *bun.DB) ([]string, error) {
		return []string{ws}, nil
	})

	assert.NoError(t, err)
	assert.Empty(t, results)
}

func TestFanOutQuery_MergesResults(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)

	oldDM := dm
	dm = NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() {
		_ = dm.Close()
		dm = oldDM
	}()

	for _, ws := range []string{"alpha.com", "beta.com", "gamma.com"} {
		_, err := dm.Scan(ws)
		require.NoError(t, err)
	}

	results, err := FanOutQuery[string](context.Background(), func(ctx context.Context, ws string, db *bun.DB) ([]string, error) {
		return []string{"asset-" + ws}, nil
	})

	assert.NoError(t, err)
	assert.Len(t, results, 3)
	assert.Contains(t, results, "asset-alpha.com")
	assert.Contains(t, results, "asset-beta.com")
	assert.Contains(t, results, "asset-gamma.com")
}

func TestFanOutQuery_SkipsErrors(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)

	oldDM := dm
	dm = NewDatabaseManager(indexDB, filepath.Join(dir, "workspaces"))
	defer func() {
		_ = dm.Close()
		dm = oldDM
	}()

	_, err := dm.Scan("good.com")
	require.NoError(t, err)
	_, err = dm.Scan("bad.com")
	require.NoError(t, err)

	results, err := FanOutQuery[string](context.Background(), func(ctx context.Context, ws string, db *bun.DB) ([]string, error) {
		if ws == "bad.com" {
			return nil, assert.AnError
		}
		return []string{"found-" + ws}, nil
	})

	assert.NoError(t, err)
	assert.Len(t, results, 1)
	assert.Contains(t, results, "found-good.com")
}

func TestFanOutAllWorkspaces_DiscoversFromDisk(t *testing.T) {
	dir := t.TempDir()
	indexDB := testIndexDB(t, dir)
	wsPath := filepath.Join(dir, "workspaces")

	oldDM := dm
	dm = NewDatabaseManager(indexDB, wsPath)
	defer func() {
		_ = dm.Close()
		dm = oldDM
	}()

	for _, ws := range []string{"ws-a", "ws-b"} {
		scanDB, err := dm.Scan(ws)
		require.NoError(t, err)
		_ = scanDB
	}

	err := dm.CloseScan("ws-a")
	require.NoError(t, err)
	err = dm.CloseScan("ws-b")
	require.NoError(t, err)

	results, err := FanOutAllWorkspaces[string](context.Background(), func(ctx context.Context, ws string, db *bun.DB) ([]string, error) {
		return []string{ws}, nil
	})

	assert.NoError(t, err)
	assert.Len(t, results, 2)
	assert.Contains(t, results, "ws-a")
	assert.Contains(t, results, "ws-b")
}

func TestDiscoverWorkspaces(t *testing.T) {
	dir := t.TempDir()
	wsPath := filepath.Join(dir, "workspaces")

	require.NoError(t, os.MkdirAll(filepath.Join(wsPath, "has-db"), 0755))
	require.NoError(t, os.WriteFile(filepath.Join(wsPath, "has-db", "scan.db"), []byte{}, 0644))

	require.NoError(t, os.MkdirAll(filepath.Join(wsPath, "no-db"), 0755))

	workspaces, err := discoverWorkspaces(wsPath)
	assert.NoError(t, err)
	assert.Equal(t, []string{"has-db"}, workspaces)
}

func TestDiscoverWorkspaces_NonExistentPath(t *testing.T) {
	workspaces, err := discoverWorkspaces("/nonexistent/path/123")
	assert.NoError(t, err)
	assert.Empty(t, workspaces)
}

func TestFanOutQuery_NilManager(t *testing.T) {
	oldDM := dm
	dm = nil
	defer func() { dm = oldDM }()

	_, err := FanOutQuery[string](context.Background(), func(ctx context.Context, ws string, db *bun.DB) ([]string, error) {
		return nil, nil
	})
	assert.Error(t, err)
}
