package database

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/uptrace/bun"
)

// ClearScanDataResult reports how many rows ClearScanData removed per table.
type ClearScanDataResult struct {
	Tables     map[string]int64 `json:"tables"`
	Workspaces int              `json:"workspaces"`
}

// activeRunStatuses are the run states that mean work is still in flight, so
// its rows must not be deleted underneath it.
var activeRunStatuses = []string{"pending", "queued", "running", "paused"}

// CountActiveScanWork returns how many runs and CTEM scans are still in flight.
// A scan record is bookkeeping only: nothing executes it server-side, and a
// guided scan sits in "awaiting_input" (or keeps a stale status after a
// restart) indefinitely. So a scan counts only while one of its linked runs is
// active, not by its own status.
func CountActiveScanWork(ctx context.Context) (runs, scans int, err error) {
	if db == nil {
		return 0, 0, fmt.Errorf("database not connected")
	}
	runs, err = db.NewSelect().Model((*Run)(nil)).
		Where("status IN (?)", bun.In(activeRunStatuses)).Count(ctx)
	if err != nil {
		return 0, 0, fmt.Errorf("count active runs: %w", err)
	}
	activeRuns := db.NewSelect().Model((*Run)(nil)).Column("run_uuid").
		Where("status IN (?)", bun.In(activeRunStatuses))
	scans, err = db.NewSelect().Model((*Scan)(nil)).
		WhereOr("discovery_run_uuid IN (?)", activeRuns).
		WhereOr("easm_run_uuid IN (?)", activeRuns).
		WhereOr("deep_scan_run_uuid IN (?)", activeRuns).
		Count(ctx)
	if err != nil {
		return 0, 0, fmt.Errorf("count active scans: %w", err)
	}
	return runs, scans, nil
}

// ClearScanData deletes every scan, run and the results they produced (steps,
// artifacts, event logs, assets, vulnerabilities and their diffs) across all
// workspaces and orgs. Orgs, schedules, auth profiles, the workflow index and
// agent sessions are kept. Files under the workspaces folder are not touched.
//
// Callers should check CountActiveScanWork first: rows of a running scan would
// be deleted while it keeps writing new ones.
func ClearScanData(ctx context.Context) (*ClearScanDataResult, error) {
	if db == nil {
		return nil, fmt.Errorf("database not connected")
	}

	res := &ClearScanDataResult{Tables: map[string]int64{}}

	scanTables := []struct {
		name  string
		model interface{}
	}{
		{"step_results", (*StepResult)(nil)},
		{"artifacts", (*Artifact)(nil)},
		{"event_logs", (*EventLog)(nil)},
		{"assets", (*Asset)(nil)},
		{"vulnerabilities", (*Vulnerability)(nil)},
		{"asset_diffs", (*AssetDiffSnapshot)(nil)},
		{"vuln_diffs", (*VulnDiffSnapshot)(nil)},
		{"workspace_files", (*WorkspaceFile)(nil)},
		{"workspace_file_chunks", (*WorkspaceFileChunk)(nil)},
	}

	// Collect workspace names before deleting, to drop their cached summaries.
	workspaces := map[string]bool{}
	var names []string
	if err := db.NewSelect().Model((*Workspace)(nil)).Column("name").Scan(ctx, &names); err == nil {
		for _, n := range names {
			workspaces[n] = true
		}
	}
	if dm != nil {
		if found, err := dm.allWorkspaces(ctx); err == nil {
			for _, n := range found {
				workspaces[n] = true
			}
		}
	}

	if perWorkspaceScanDBs() {
		// One SQLite scan.db per workspace directory
		dirs, err := discoverWorkspaces(dm.basePath)
		if err != nil {
			return nil, fmt.Errorf("list workspace databases: %w", err)
		}
		for _, ws := range dirs {
			scanDB, err := dm.Scan(ws)
			if err != nil {
				return nil, fmt.Errorf("open scan database for %s: %w", ws, err)
			}
			for _, t := range scanTables {
				n, err := deleteAll(ctx, scanDB, t.model)
				if err != nil {
					return nil, fmt.Errorf("clear %s in workspace %s: %w", t.name, ws, err)
				}
				res.Tables[t.name] += n
			}
		}
	} else {
		for _, t := range scanTables {
			n, err := deleteAll(ctx, db, t.model)
			if err != nil {
				return nil, fmt.Errorf("clear %s: %w", t.name, err)
			}
			res.Tables[t.name] += n
		}
	}

	// Index tables go together, so a failure leaves no half-cleared index
	indexTables := []struct {
		name  string
		model interface{}
	}{
		{"runs", (*Run)(nil)},
		{"scans", (*Scan)(nil)},
		{"workspaces", (*Workspace)(nil)},
	}
	err := db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		for _, t := range indexTables {
			r, err := tx.NewDelete().Model(t.model).Where("1=1").Exec(ctx)
			if err != nil {
				return fmt.Errorf("clear %s: %w", t.name, err)
			}
			res.Tables[t.name] = rowsAffected(r)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	cache := GetCache()
	for ws := range workspaces {
		cache.InvalidateWorkspace(ws)
	}
	res.Workspaces = len(workspaces)
	return res, nil
}

func deleteAll(ctx context.Context, conn bun.IDB, model interface{}) (int64, error) {
	r, err := conn.NewDelete().Model(model).Where("1=1").Exec(ctx)
	if err != nil {
		return 0, err
	}
	return rowsAffected(r), nil
}

func rowsAffected(r sql.Result) int64 {
	n, err := r.RowsAffected()
	if err != nil {
		return 0
	}
	return n
}
