package database

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/uptrace/bun"
)

// FanOutResult holds the results from a single workspace query.
type FanOutResult[T any] struct {
	Workspace string
	Items     []T
	Err       error
}

// FanOutQuery runs a query function against all open scan databases in parallel
// and merges the results. The queryFn receives the workspace name and its *bun.DB.
func FanOutQuery[T any](ctx context.Context, queryFn func(ctx context.Context, workspace string, db *bun.DB) ([]T, error)) ([]T, error) {
	if dm == nil {
		return nil, fmt.Errorf("database manager not initialized")
	}

	workspaces := dm.ListOpenScans()
	if dm.shared {
		var err error
		if workspaces, err = dm.sharedWorkspaces(ctx); err != nil {
			return nil, fmt.Errorf("failed to discover workspaces: %w", err)
		}
	}
	if len(workspaces) == 0 {
		return nil, nil
	}

	results := make([]FanOutResult[T], len(workspaces))
	var wg sync.WaitGroup

	for i, ws := range workspaces {
		wg.Add(1)
		go func(idx int, workspace string) {
			defer wg.Done()
			scanDB, err := dm.Scan(workspace)
			if err != nil {
				results[idx] = FanOutResult[T]{Workspace: workspace, Err: err}
				return
			}
			items, err := queryFn(ctx, workspace, scanDB)
			results[idx] = FanOutResult[T]{Workspace: workspace, Items: items, Err: err}
		}(i, ws)
	}

	wg.Wait()

	var merged []T
	var errs []error
	for _, r := range results {
		if r.Err != nil {
			errs = append(errs, fmt.Errorf("workspace %s: %w", r.Workspace, r.Err))
			continue
		}
		merged = append(merged, r.Items...)
	}

	if len(errs) > 0 && len(merged) == 0 {
		return nil, fmt.Errorf("all workspace queries failed; first: %w", errs[0])
	}

	return merged, nil
}

// FanOutAllWorkspaces runs a query across ALL workspace scan databases,
// including ones not currently open. It discovers workspaces from the filesystem.
func FanOutAllWorkspaces[T any](ctx context.Context, queryFn func(ctx context.Context, workspace string, db *bun.DB) ([]T, error)) ([]T, error) {
	if dm == nil {
		return nil, fmt.Errorf("database manager not initialized")
	}

	workspaces, err := dm.allWorkspaces(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to discover workspaces: %w", err)
	}

	if len(workspaces) == 0 {
		return nil, nil
	}

	results := make([]FanOutResult[T], len(workspaces))
	var wg sync.WaitGroup

	for i, ws := range workspaces {
		wg.Add(1)
		go func(idx int, workspace string) {
			defer wg.Done()
			scanDB, err := dm.Scan(workspace)
			if err != nil {
				results[idx] = FanOutResult[T]{Workspace: workspace, Err: err}
				return
			}
			items, err := queryFn(ctx, workspace, scanDB)
			results[idx] = FanOutResult[T]{Workspace: workspace, Items: items, Err: err}
		}(i, ws)
	}

	wg.Wait()

	var merged []T
	var errs []error
	for _, r := range results {
		if r.Err != nil {
			errs = append(errs, fmt.Errorf("workspace %s: %w", r.Workspace, r.Err))
			continue
		}
		merged = append(merged, r.Items...)
	}

	if len(errs) > 0 && len(merged) == 0 {
		return nil, fmt.Errorf("all workspace queries failed; first: %w", errs[0])
	}

	return merged, nil
}

// discoverWorkspaces finds workspace directories that contain a scan.db file.
func discoverWorkspaces(basePath string) ([]string, error) {
	entries, err := os.ReadDir(basePath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}

	var workspaces []string
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dbPath := filepath.Join(basePath, entry.Name(), "scan.db")
		if _, err := os.Stat(dbPath); err == nil {
			workspaces = append(workspaces, entry.Name())
		}
	}
	return workspaces, nil
}

// allWorkspaces lists every workspace holding scan data: the directories with a
// scan.db file, or in shared mode the workspaces named by the scan tables.
func (dm *DatabaseManager) allWorkspaces(ctx context.Context) ([]string, error) {
	if dm.shared {
		return dm.sharedWorkspaces(ctx)
	}
	return discoverWorkspaces(dm.basePath)
}

// sharedWorkspaces lists the distinct workspaces that own rows in the shared
// scan tables.
func (dm *DatabaseManager) sharedWorkspaces(ctx context.Context) ([]string, error) {
	if err := dm.migrateShared(); err != nil {
		return nil, err
	}
	var workspaces []string
	err := dm.index.NewRaw(`
		SELECT workspace FROM assets WHERE workspace <> ''
		UNION SELECT workspace FROM vulnerabilities WHERE workspace <> ''
		UNION SELECT workspace FROM artifacts WHERE workspace <> ''
		UNION SELECT workspace FROM event_logs WHERE workspace <> ''
		ORDER BY 1`).Scan(ctx, &workspaces)
	if err != nil {
		return nil, err
	}
	return workspaces, nil
}
