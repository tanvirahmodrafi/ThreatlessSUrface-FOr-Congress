package product

import (
	"context"
	"fmt"
	"strings"

	"github.com/uptrace/bun"
)

func ProductModels() []interface{} {
	return []interface{}{
		(*User)(nil),
		(*APIKey)(nil),
		(*AuditLog)(nil),
		(*PlanConfig)(nil),
		(*Report)(nil),
		(*DocsSettings)(nil),
		(*DocsRevision)(nil),
		(*Notification)(nil),
		(*NotificationRecipient)(nil),
		(*NotificationPreference)(nil),
	}
}

func MigrateProduct(ctx context.Context, db *bun.DB) error {
	for _, model := range ProductModels() {
		_, err := db.NewCreateTable().
			Model(model).
			IfNotExists().
			Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to create product table: %w", err)
		}
	}

	if err := migrateExistingColumns(ctx, db); err != nil {
		return err
	}
	if err := createProductIndexes(ctx, db); err != nil {
		return err
	}

	return nil
}

func migrateExistingColumns(ctx context.Context, db *bun.DB) error {
	migrations := []struct {
		fn   func(context.Context, *bun.DB) error
		desc string
	}{
		{addAssetTriageColumns, "assets triage columns"},
		{addVulnTriageColumns, "vulnerabilities triage columns"},
		{addRunCreatedByColumn, "runs.created_by_uuid"},
		{addOrgProductColumns, "orgs product columns"},
	}

	for _, m := range migrations {
		if err := m.fn(ctx, db); err != nil {
			return fmt.Errorf("migrate product column %s: %w", m.desc, err)
		}
	}
	return nil
}

func addAssetTriageColumns(ctx context.Context, db *bun.DB) error {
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

func addVulnTriageColumns(ctx context.Context, db *bun.DB) error {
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

func addRunCreatedByColumn(ctx context.Context, db *bun.DB) error {
	return addColumnIfNotExists(ctx, db,
		"ALTER TABLE runs ADD COLUMN created_by_uuid TEXT DEFAULT ''")
}

func addOrgProductColumns(ctx context.Context, db *bun.DB) error {
	cols := []string{
		"ALTER TABLE orgs ADD COLUMN status TEXT NOT NULL DEFAULT 'active'",
		"ALTER TABLE orgs ADD COLUMN plan_name TEXT NOT NULL DEFAULT 'starter'",
		"ALTER TABLE orgs ADD COLUMN contact_email TEXT DEFAULT ''",
	}
	for _, ddl := range cols {
		if err := addColumnIfNotExists(ctx, db, ddl); err != nil {
			return err
		}
	}
	return nil
}

func createProductIndexes(ctx context.Context, db *bun.DB) error {
	indexes := []string{
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)",
		"CREATE INDEX IF NOT EXISTS idx_users_org_uuid ON users(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_users_uuid ON users(uuid)",
		"CREATE INDEX IF NOT EXISTS idx_api_keys_key_prefix ON api_keys(key_prefix)",
		"CREATE INDEX IF NOT EXISTS idx_api_keys_org_uuid ON api_keys(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_audit_logs_user_uuid ON audit_logs(user_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at)",
		"CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action)",
		"CREATE INDEX IF NOT EXISTS idx_audit_logs_user_action ON audit_logs(user_uuid, action)",
		"CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_configs_org_uuid ON plan_configs(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_reports_org_uuid ON reports(org_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_reports_scan_uuid ON reports(scan_uuid)",
		"CREATE INDEX IF NOT EXISTS idx_docs_revisions_status_version ON docs_revisions(status, version)",
		"CREATE INDEX IF NOT EXISTS idx_notifications_org_created ON notifications(org_uuid, created_at)",
		"CREATE INDEX IF NOT EXISTS idx_notification_recipients_user ON notification_recipients(user_uuid)",
	}
	for _, idx := range indexes {
		if _, err := db.ExecContext(ctx, idx); err != nil {
			return fmt.Errorf("failed to create product index: %w", err)
		}
	}
	return nil
}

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
