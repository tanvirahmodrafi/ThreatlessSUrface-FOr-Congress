package intelligence

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestTwoOrgDigestRestart(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	exec := func(q string, args ...any) { _, err := db.Exec(q, args...); require.NoError(t, err) }
	exec("CREATE TABLE users (org_uuid TEXT,uuid TEXT,email TEXT,created_at TIMESTAMP,status TEXT)")
	exec("CREATE TABLE orgs (uuid TEXT PRIMARY KEY)")
	exec("INSERT INTO orgs VALUES('a'),('b')")
	hour := time.Now().UTC().Truncate(time.Hour).Unix()
	for _, user := range []string{"a", "b", "optout", "suppressed", "inactive", "orphan"} {
		org := "a"
		if user == "b" || user == "orphan" {
			org = user
		}
		exec("INSERT INTO users VALUES(?,?,?,?,?)", org, user, user+"@example.invalid", time.Unix(hour-7200, 0).UTC(), "active")
	}
	require.NoError(t, MigrateMembership(ctx, db))
	exec("UPDATE users SET status='disabled' WHERE uuid='inactive'")
	exec("UPDATE intel_preferences SET email_on=0 WHERE account='optout'")
	exec("UPDATE intel_preferences SET suppressed=1 WHERE account='suppressed'")
	_, err := s.checkpoint(ctx, "mail:"+digest([]byte("all")), hour-3600)
	require.NoError(t, err)
	for i := range 25 {
		id := fmt.Sprintf("CVE-2099-%04d", 2000+i)
		b := fixture(id, stamp(hour-600), stamp(hour-500), "PUBLISHED")
		r, err := parseRecord(id, b)
		require.NoError(t, err)
		for range 2 {
			require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, b, hour-7200) }))
		}
	}
	exec("UPDATE intel_events SET occurred=?", hour-1)
	m := Mailer{S: s, Audience: "all", From: "alerts@example.invalid", Origin: "https://app.example"}
	// Emulate a crash after reservation and before submission.
	require.NoError(t, m.reserve(ctx, recipient{Org: "a", Account: "a", Email: "a@example.invalid"}, hour-3600, hour))
	accepted := map[string]string{}
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		var msg struct{ To, Text string }
		require.NoError(t, json.NewDecoder(req.Body).Decode(&msg))
		require.Contains(t, []string{"a@example.invalid", "b@example.invalid"}, msg.To)
		require.NotContains(t, accepted, msg.To)
		key := req.Header.Get("Idempotency-Key")
		accepted[msg.To] = key
		require.Contains(t, msg.Text, "/alerts/digests/"+key)
		require.Equal(t, 10, strings.Count(msg.Text, "https://www.cve.org"))
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"id":"` + key + `"}`))}, nil
	})
	for range 2 {
		require.NoError(t, m.Tick(ctx))
	}
	require.Len(t, accepted, 2)
	require.NotEqual(t, accepted["a@example.invalid"], accepted["b@example.invalid"])
	a, b := Account{"a", "a", hour - 7200}, Account{"b", "b", hour - 7200}
	f := Filter{Digest: accepted["a@example.invalid"], Limit: 50}
	page, err := s.Alerts(ctx, a, f)
	require.NoError(t, err)
	require.Len(t, page.Items, 25)
	require.Equal(t, 25, page.Unread)
	_, err = s.Alerts(ctx, b, f)
	require.Error(t, err)
	require.NoError(t, s.Read(ctx, a, page.Items[0].ID, *page.Items[0].EventID))
	page, err = s.Alerts(ctx, b, Filter{Limit: 50})
	require.NoError(t, err)
	require.Equal(t, 25, page.Unread)
	var events int
	require.NoError(t, db.NewRaw("SELECT COUNT(*) FROM intel_events").Scan(ctx, &events))
	require.Equal(t, 25, events)
}
