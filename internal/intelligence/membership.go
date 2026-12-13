package intelligence

import (
	"context"
	"fmt"
	"strings"

	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect"
)

// CLI, HTTP and bootstrap all write users. Keep membership changes atomic
// with the user write, including when a pending digest has already been reserved.
func MigrateMembership(ctx context.Context, db *bun.DB) error {
	pg := db.Dialect().Name() == dialect.PG
	now, created := "unixepoch()", "unixepoch(created_at)"
	if pg {
		now, created = "FLOOR(EXTRACT(EPOCH FROM CURRENT_TIMESTAMP))::BIGINT", "FLOOR(EXTRACT(EPOCH FROM created_at))::BIGINT"
	}
	seed := `INSERT INTO intel_preferences(org,account,active_from,email_from)
 SELECT org_uuid,uuid,` + created + "," + created + ` FROM users WHERE status='active' AND org_uuid<>'' ON CONFLICT DO NOTHING`
	insert := `INSERT INTO intel_preferences(org,account,active_from,email_from)
 VALUES(NEW.org_uuid,NEW.uuid,@now,@now) ON CONFLICT DO NOTHING;`
	update := `UPDATE intel_deliveries SET status='cancelled' WHERE org=OLD.org_uuid AND account=OLD.uuid AND status IN ('pending','retryable');
 INSERT INTO intel_preferences(org,account,active_from,email_from,email_on,suppressed)
 SELECT NEW.org_uuid,NEW.uuid,@now,@now,
 COALESCE((SELECT email_on FROM intel_preferences WHERE org=OLD.org_uuid AND account=OLD.uuid),1),
 COALESCE((SELECT suppressed FROM intel_preferences WHERE org=OLD.org_uuid AND account=OLD.uuid),0)
 WHERE NEW.status='active' AND NEW.org_uuid<>''
 ON CONFLICT(org,account) DO UPDATE SET
 active_from=CASE WHEN OLD.org_uuid<>NEW.org_uuid OR OLD.status<>NEW.status THEN @now ELSE intel_preferences.active_from END,
 email_from=@now,email_on=excluded.email_on,suppressed=excluded.suppressed;`
	return db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		if _, err := tx.ExecContext(ctx, seed); err != nil {
			return err
		}
		for _, t := range []struct{ name, event, when, body string }{
			{"intel_user_join", "INSERT", "NEW.status='active' AND NEW.org_uuid<>''", insert},
			{"intel_user_change", "UPDATE OF status,org_uuid,email", "OLD.status<>NEW.status OR OLD.org_uuid<>NEW.org_uuid OR OLD.email<>NEW.email", update},
		} {
			body := strings.ReplaceAll(t.body, "@now", now)
			prefix := fmt.Sprintf("AFTER %s ON users FOR EACH ROW WHEN (%s)", t.event, t.when)
			ddl := "CREATE TRIGGER IF NOT EXISTS " + t.name + " " + prefix + " BEGIN " + body + " END"
			if pg {
				if _, err := tx.ExecContext(ctx, "CREATE OR REPLACE FUNCTION "+t.name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "+body+" RETURN NEW; END; $$"); err != nil {
					return err
				}
				ddl = "CREATE OR REPLACE TRIGGER " + t.name + " " + prefix + " EXECUTE FUNCTION " + t.name + "()"
			}
			if _, err := tx.ExecContext(ctx, ddl); err != nil {
				return err
			}
		}
		return nil
	})
}
