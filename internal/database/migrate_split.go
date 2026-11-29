package database

import (
	"context"
	"fmt"
	"strings"

	"github.com/uptrace/bun"
)

// IndexModels returns the models that live in the index database.
// These are cross-workspace metadata tables.
func IndexModels() []interface{} {
	return []interface{}{
		(*Run)(nil),
		(*Schedule)(nil),
		(*Workspace)(nil),
		(*WorkflowMeta)(nil),
		(*Org)(nil),
		(*AuthProfile)(nil),
		(*Scan)(nil),
	}
}

// ScanModels returns the models that live in per-workspace scan databases.
// These are workspace-scoped data tables.
func ScanModels() []interface{} {
	return []interface{}{
		(*Asset)(nil),
		(*Vulnerability)(nil),
		(*StepResult)(nil),
		(*Artifact)(nil),
		(*EventLog)(nil),
		(*AssetDiffSnapshot)(nil),
		(*VulnDiffSnapshot)(nil),
		(*AgentSession)(nil),
		(*WorkspaceFile)(nil),
		(*WorkspaceFileChunk)(nil),
	}
}

// MigrateIndex creates tables and indexes for the index database.
func MigrateIndex(ctx context.Context, db *bun.DB) error {
	for _, model := range IndexModels() {
		_, err := db.NewCreateTable().
			Model(model).
			IfNotExists().
			Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to create index table: %w", err)
		}
	}

	if err := migrateIndexColumns(ctx, db); err != nil {
		return err
	}
	if err := createIndexIndexes(ctx, db); err != nil {
		return err
	}

	if err := seedDefaultOrg(ctx); err != nil {
		return err
	}
	if err := backfillOrgUUIDOn(ctx, db, []string{"workspaces", "runs", "scans"}); err != nil {
		return err
	}

	return nil
}

// MigrateScan creates tables and indexes for a per-workspace scan database.
func MigrateScan(ctx context.Context, db *bun.DB) error {
	for _, model := range ScanModels() {
		_, err := db.NewCreateTable().
			Model(model).
			IfNotExists().
			Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to create scan table: %w", err)
		}
	}

	if err := migrateScanColumns(ctx, db); err != nil {
		return err
	}
	if err := createScanDBIndexes(ctx, db); err != nil {
		return err
	}
	if err := backfillOrgUUIDOn(ctx, db, []string{"assets", "vulnerabilities"}); err != nil {
		return err
	}

	return nil
}

// migrateIndexColumns adds columns to index tables for existing databases.
func migrateIndexColumns(ctx context.Context, db *bun.DB) error {
	indexColumnMigrations := []struct {
		fn   func(context.Context, *bun.DB) error
		desc string
	}{
		{addRunsPIDColumnOn, "runs.current_pid"},
		{addRunsQueueColumnsOn, "runs queue columns"},
		{addRunsWebhookColumnsOn, "runs webhook columns"},
		{addRunsCheckpointColumnsOn, "runs checkpoint columns"},
		{addRunsScanUUIDColumnOn, "runs.scan_uuid"},
		{addRunsParentRunUUIDColumnOn, "runs.parent_run_uuid"},
		{addOrgUUIDColumnsIndexOn, "org_uuid on index tables"},
		{addWorkspaceVulnInfoColumnOn, "workspaces.vuln_info"},
	}

	for _, m := range indexColumnMigrations {
		if err := m.fn(ctx, db); err != nil {
			return fmt.Errorf("migrate index column %s: %w", m.desc, err)
		}
	}
	return nil
}

// migrateScanColumns adds columns to scan tables for existing databases.
func migrateScanColumns(ctx context.Context, db *bun.DB) error {
	scanColumnMigrations := []struct {
		fn   func(context.Context, *bun.DB) error
		desc string
	}{
		{addArtifactsOptionalColumnOn, "artifacts.optional"},
		{addAssetRemarksColumnOn, "assets.remarks"},
		{addAssetLanguageColumnOn, "assets.language"},
		{addAssetBlobContentColumnOn, "assets.blob_content"},
		{addAssetExternalURLColumnOn, "assets.external_url"},
		{addAssetSizeColumnOn, "assets.size"},
		{addAssetLOCColumnOn, "assets.loc"},
		{addAssetCDNColumnsOn, "assets CDN columns"},
		{addAssetPortColumnsOn, "assets port columns"},
		{addVulnFindingHashColumnOn, "vulnerabilities.finding_hash"},
		{addAssetScoreColumnsOn, "assets score columns"},
		{addOrgUUIDColumnsScanOn, "org_uuid on scan tables"},
		{addAssetTriageColumnsOn, "assets triage columns"},
		{addVulnTriageColumnsOn, "vulnerabilities triage columns"},
	}

	for _, m := range scanColumnMigrations {
		if err := m.fn(ctx, db); err != nil {
			return fmt.Errorf("migrate scan column %s: %w", m.desc, err)
		}
	}
	return nil
}

// createIndexIndexes creates indexes on index DB tables.
func createIndexIndexes(ctx context.Context, db *bun.DB) error {
	indexCreators := []func(context.Context, *bun.DB) error{
		createRunIndexesOn,
		createWorkflowMetaIndexesOn,
		createWorkspaceIndexesOn,
		createScanIndexesOn,
		createOrgIndexesOn,
	}
	for _, fn := range indexCreators {
		if err := fn(ctx, db); err != nil {
			return err
		}
	}
	return nil
}

// createScanDBIndexes creates indexes on scan DB tables.
func createScanDBIndexes(ctx context.Context, db *bun.DB) error {
	indexCreators := []func(context.Context, *bun.DB) error{
		createAssetIndexesOn,
		createEventLogIndexesOn,
		createVulnerabilityIndexesOn,
		createAssetDiffIndexesOn,
		createVulnDiffIndexesOn,
		createScanOrgIndexesOn,
		createWorkspaceFileIndexesOn,
	}
	for _, fn := range indexCreators {
		if err := fn(ctx, db); err != nil {
			return err
		}
	}
	return nil
}

// addColumnIfNotExists is a helper that adds a column to a table, ignoring
// "duplicate column" errors from databases where the column already exists.
func addColumnIfNotExists(ctx context.Context, db *bun.DB, ddl string) error {
	if _, err := db.ExecContext(ctx, ddl); err != nil {
		errStr := strings.ToLower(err.Error())
		if strings.Contains(errStr, "duplicate column") || strings.Contains(errStr, "already exists") {
			return nil
		}
		return err
	}
	return nil
}

// Below are the "On" variants that accept an explicit *bun.DB parameter
// instead of using the package-level global. The existing functions in
// database.go use the global db; these wrappers let the split migration
// target either the index or scan database.

func addRunsPIDColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE runs ADD COLUMN current_pid INTEGER DEFAULT 0")
}

func addRunsQueueColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE runs ADD COLUMN is_queued BOOLEAN DEFAULT FALSE",
		"ALTER TABLE runs ADD COLUMN input_is_file BOOLEAN DEFAULT FALSE",
		"ALTER TABLE runs ADD COLUMN input_file_path TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addRunsWebhookColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE runs ADD COLUMN webhook_uuid TEXT DEFAULT ''",
		"ALTER TABLE runs ADD COLUMN webhook_auth_key TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addRunsCheckpointColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE runs ADD COLUMN checkpoint_data TEXT DEFAULT ''",
		"ALTER TABLE runs ADD COLUMN checkpoint_module TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addRunsScanUUIDColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE runs ADD COLUMN scan_uuid TEXT DEFAULT ''")
}

func addRunsParentRunUUIDColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE runs ADD COLUMN parent_run_uuid TEXT DEFAULT ''")
}

func addArtifactsOptionalColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE artifacts ADD COLUMN optional BOOLEAN DEFAULT FALSE")
}

func addAssetRemarksColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE assets ADD COLUMN remarks JSON")
}

func addAssetLanguageColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE assets ADD COLUMN language TEXT DEFAULT ''")
}

func addAssetBlobContentColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE assets ADD COLUMN blob_content TEXT DEFAULT ''")
}

func addAssetExternalURLColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE assets ADD COLUMN external_url TEXT DEFAULT ''")
}

func addAssetSizeColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE assets ADD COLUMN size INTEGER DEFAULT 0")
}

func addAssetLOCColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE assets ADD COLUMN loc INTEGER DEFAULT 0")
}

func addAssetCDNColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE assets ADD COLUMN is_cdn BOOLEAN DEFAULT FALSE",
		"ALTER TABLE assets ADD COLUMN is_cloud BOOLEAN DEFAULT FALSE",
		"ALTER TABLE assets ADD COLUMN is_waf BOOLEAN DEFAULT FALSE",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addAssetPortColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE assets ADD COLUMN open_ports TEXT DEFAULT '[]'",
		"ALTER TABLE assets ADD COLUMN port_json_data TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addVulnFindingHashColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE vulnerabilities ADD COLUMN finding_hash TEXT DEFAULT ''")
}

func addAssetScoreColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE assets ADD COLUMN attack_surface_score REAL DEFAULT 0",
		"ALTER TABLE assets ADD COLUMN score_last_computed TIMESTAMP",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func backfillOrgUUIDOn(ctx context.Context, db *bun.DB, tables []string) error {
	for _, table := range tables {
		var stranded int
		probe := fmt.Sprintf("SELECT COUNT(*) FROM (SELECT 1 FROM %s WHERE org_uuid = '' LIMIT 1) t", table)
		if err := db.NewRaw(probe).Scan(ctx, &stranded); err != nil {
			return fmt.Errorf("failed to probe org_uuid on %s: %w", table, err)
		}
		if stranded == 0 {
			continue
		}
		q := fmt.Sprintf("UPDATE %s SET org_uuid = ? WHERE org_uuid = ''", table)
		if _, err := db.ExecContext(ctx, q, DefaultOrgUUID); err != nil {
			return fmt.Errorf("failed to backfill org_uuid on %s: %w", table, err)
		}
	}
	return nil
}

func addOrgUUIDColumnsIndexOn(ctx context.Context, db *bun.DB) error {
	indexTables := []string{"workspaces", "runs", "scans"}
	for _, table := range indexTables {
		ddl := fmt.Sprintf("ALTER TABLE %s ADD COLUMN org_uuid TEXT NOT NULL DEFAULT '%s'", table, DefaultOrgUUID)
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addWorkspaceVulnInfoColumnOn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE workspaces ADD COLUMN vuln_info INTEGER DEFAULT 0")
}

func addOrgUUIDColumnsScanOn(ctx context.Context, db *bun.DB) error {
	scanTables := []string{"assets", "vulnerabilities"}
	for _, table := range scanTables {
		ddl := fmt.Sprintf("ALTER TABLE %s ADD COLUMN org_uuid TEXT NOT NULL DEFAULT '%s'", table, DefaultOrgUUID)
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addAssetTriageColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE assets ADD COLUMN triage_scope TEXT DEFAULT ''",
		"ALTER TABLE assets ADD COLUMN triage_priority TEXT DEFAULT ''",
		"ALTER TABLE assets ADD COLUMN triage_owner TEXT DEFAULT ''",
		"ALTER TABLE assets ADD COLUMN triage_notes TEXT DEFAULT ''",
		"ALTER TABLE assets ADD COLUMN triaged_at TIMESTAMP",
		"ALTER TABLE assets ADD COLUMN triaged_by_uuid TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func addVulnTriageColumnsOn(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE vulnerabilities ADD COLUMN triage_status TEXT DEFAULT ''",
		"ALTER TABLE vulnerabilities ADD COLUMN triage_priority TEXT DEFAULT ''",
		"ALTER TABLE vulnerabilities ADD COLUMN triage_owner TEXT DEFAULT ''",
		"ALTER TABLE vulnerabilities ADD COLUMN triage_notes TEXT DEFAULT ''",
		"ALTER TABLE vulnerabilities ADD COLUMN triage_due_date TEXT DEFAULT ''",
		"ALTER TABLE vulnerabilities ADD COLUMN triaged_at TIMESTAMP",
		"ALTER TABLE vulnerabilities ADD COLUMN triaged_by_uuid TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

// Index creation functions that accept an explicit *bun.DB.
// These use the provided database instead of the package-level global.

func createRunIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_runs_run_uuid ON runs(run_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_runs_run_group_id ON runs(run_group_id)",
		"CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status)",
		"CREATE INDEX IF NOT EXISTS idx_runs_workflow_name ON runs(workflow_name)",
		"CREATE INDEX IF NOT EXISTS idx_runs_target ON runs(target)",
		"CREATE INDEX IF NOT EXISTS idx_runs_is_queued ON runs(is_queued)",
		"CREATE INDEX IF NOT EXISTS idx_runs_webhook_uuid ON runs(webhook_uuid)",
	}
	return execIndexes(ctx, db, indexes)
}

func createWorkflowMetaIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_workflow_meta_kind ON workflow_meta(kind)",
		"CREATE INDEX IF NOT EXISTS idx_workflow_meta_checksum ON workflow_meta(checksum)",
	}
	return execIndexes(ctx, db, indexes)
}

func createWorkspaceIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_workspaces_data_source ON workspaces(data_source)",
	}
	return execIndexes(ctx, db, indexes)
}

func createScanIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_scans_scan_uuid ON scans(scan_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_scans_target ON scans(target)",
		"CREATE INDEX IF NOT EXISTS idx_scans_status ON scans(status)",
		"CREATE INDEX IF NOT EXISTS idx_scans_phase ON scans(phase)",
		"CREATE INDEX IF NOT EXISTS idx_scans_org_uuid ON scans(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_runs_scan_uuid ON runs(scan_uuid)",
	}
	return execIndexes(ctx, db, indexes)
}

func createOrgIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_workspaces_org_uuid ON workspaces(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_runs_org_uuid ON runs(org_uuid)",
	}
	return execIndexes(ctx, db, indexes)
}

func createScanOrgIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_org_uuid ON vulnerabilities(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_assets_org_workspace ON assets(org_uuid, workspace)",
	}
	return execIndexes(ctx, db, indexes)
}

func createAssetIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_assets_workspace ON assets(workspace)",
		"CREATE INDEX IF NOT EXISTS idx_assets_asset_value ON assets(asset_value)",
		"CREATE INDEX IF NOT EXISTS idx_assets_status_code ON assets(status_code)",
		"CREATE INDEX IF NOT EXISTS idx_assets_host_ip ON assets(host_ip)",
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_unique ON assets(workspace, asset_value, url)",
	}
	return execIndexes(ctx, db, indexes)
}

func createEventLogIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_event_logs_topic ON event_logs(topic)",
		"CREATE INDEX IF NOT EXISTS idx_event_logs_workspace ON event_logs(workspace)",
		"CREATE INDEX IF NOT EXISTS idx_event_logs_run_id ON event_logs(run_id)",
		"CREATE INDEX IF NOT EXISTS idx_event_logs_created_at ON event_logs(created_at)",
		"CREATE INDEX IF NOT EXISTS idx_event_logs_processed_created ON event_logs(processed, created_at)",
	}
	return execIndexes(ctx, db, indexes)
}

func createVulnerabilityIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_workspace ON vulnerabilities(workspace)",
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_severity ON vulnerabilities(severity)",
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_confidence ON vulnerabilities(confidence)",
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_asset_value ON vulnerabilities(asset_value)",
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_finding_hash ON vulnerabilities(finding_hash)",
		"CREATE INDEX IF NOT EXISTS idx_vulnerabilities_dedup ON vulnerabilities(workspace, vuln_info, asset_value)",
	}
	return execIndexes(ctx, db, indexes)
}

func createAssetDiffIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_asset_diffs_workspace ON asset_diffs(workspace_name)",
		"CREATE INDEX IF NOT EXISTS idx_asset_diffs_created_at ON asset_diffs(created_at)",
	}
	return execIndexes(ctx, db, indexes)
}

func createVulnDiffIndexesOn(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE INDEX IF NOT EXISTS idx_vuln_diffs_workspace ON vuln_diffs(workspace_name)",
		"CREATE INDEX IF NOT EXISTS idx_vuln_diffs_created_at ON vuln_diffs(created_at)",
	}
	return execIndexes(ctx, db, indexes)
}

func execIndexes(ctx context.Context, db *bun.DB, indexes []string) error {
	for _, idx := range indexes {
		if _, err := db.ExecContext(ctx, idx); err != nil {
			return fmt.Errorf("failed to create index: %w", err)
		}
	}
	return nil
}
