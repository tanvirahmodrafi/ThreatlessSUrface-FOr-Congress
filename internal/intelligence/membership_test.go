package intelligence

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestMembershipCutoffs(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	exec := func(q string, args ...any) { _, err := db.Exec(q, args...); require.NoError(t, err) }
	exec("CREATE TABLE users (org_uuid TEXT,uuid TEXT,email TEXT,created_at TIMESTAMP,status TEXT)")
	exec("INSERT INTO users VALUES('a','u','first@example.invalid',CURRENT_TIMESTAMP,'active')")
	for range 2 {
		require.NoError(t, MigrateMembership(ctx, db))
	}
	var p struct {
		ActiveFrom, EmailFrom int64
		EmailOn, Suppressed   int
	}
	read := func(org, user string) {
		require.NoError(t, db.NewRaw("SELECT active_from,email_from,email_on,suppressed FROM intel_preferences WHERE org=? AND account=?", org, user).Scan(ctx, &p))
	}
	read("a", "u")
	require.Positive(t, p.ActiveFrom)
	exec("INSERT INTO users VALUES('b','v','second@example.invalid',CURRENT_TIMESTAMP,'active')")
	read("b", "v")
	now := time.Now().Unix()
	exec("UPDATE intel_preferences SET active_from=1,email_from=1,email_on=0,suppressed=1 WHERE account='u'")
	exec("INSERT INTO intel_deliveries(delivery_key,org,account,cutoff,address_hash,status) VALUES('pending','a','u',1,'test','pending')")
	exec("UPDATE users SET status='disabled' WHERE uuid='u'")
	var status string
	require.NoError(t, db.NewRaw("SELECT status FROM intel_deliveries WHERE delivery_key='pending'").Scan(ctx, &status))
	require.Equal(t, "cancelled", status)
	exec("UPDATE users SET status='active' WHERE uuid='u'")
	read("a", "u")
	require.GreaterOrEqual(t, p.ActiveFrom, now)
	require.GreaterOrEqual(t, p.EmailFrom, now)
	require.Equal(t, 0, p.EmailOn)
	require.Equal(t, 1, p.Suppressed)
	exec("UPDATE intel_preferences SET active_from=1,email_from=1 WHERE account='u'")
	exec("UPDATE users SET email='other@example.invalid' WHERE uuid='u'")
	read("a", "u")
	require.Equal(t, int64(1), p.ActiveFrom)
	require.GreaterOrEqual(t, p.EmailFrom, now)
	exec("UPDATE users SET org_uuid='b' WHERE uuid='u'")
	read("b", "u")
	require.GreaterOrEqual(t, p.ActiveFrom, now)
	require.Equal(t, 0, p.EmailOn)
}
