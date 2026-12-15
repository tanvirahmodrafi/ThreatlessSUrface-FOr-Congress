package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const testServiceKey = "svc-key-for-tests"

var testUsers = map[string]*product.ProductClaims{
	"alice": {UserUUID: "u-alice", Email: "alice@a", Role: product.RoleAnalyst, OrgUUID: "org-a"},
	"bob":   {UserUUID: "u-bob", Email: "bob@b", Role: product.RoleAnalyst, OrgUUID: "org-b"},
	"root":  {UserUUID: "u-root", Email: "root@t", Role: product.RoleSuperAdmin, OrgUUID: database.DefaultOrgUUID},
}

func newNotificationsApp(t *testing.T) *fiber.App {
	t.Helper()
	base := t.TempDir()
	cfg := &config.Config{
		BaseFolder:     base,
		WorkspacesPath: filepath.Join(base, "workspaces"),
		Database:       config.DatabaseConfig{DBEngine: "sqlite", DBPath: filepath.Join(base, "index.sqlite")},
	}
	cfg.Server.NotifyServiceKey = testServiceKey
	// Production runs PostgreSQL: TANGO_TEST_PG_URL (a throwaway database)
	// runs these tests there too; every table is dropped first.
	if url := os.Getenv("TANGO_TEST_PG_URL"); url != "" {
		cfg.Database = config.DatabaseConfig{DBEngine: "postgresql", URL: url}
	}
	db, err := database.Connect(cfg)
	require.NoError(t, err)
	if cfg.Database.URL != "" {
		_, err = db.ExecContext(context.Background(), "DROP SCHEMA public CASCADE; CREATE SCHEMA public")
		require.NoError(t, err)
	}
	require.NoError(t, database.Migrate(context.Background()))
	require.NoError(t, product.MigrateProduct(context.Background(), db))
	for _, org := range []string{"org-a", "org-b"} {
		_, err := db.NewInsert().Model(&database.Org{UUID: org, Name: org}).Exec(context.Background())
		require.NoError(t, err)
	}
	t.Cleanup(func() {
		_ = database.Close()
		database.SetDB(nil)
	})

	app := fiber.New()
	app.Post("/tango/api/notifications/ingest", IngestNotification(cfg))
	// Stand-in for UnifiedAuth: X-Test-User picks the caller.
	p := app.Group("/tango/api/product", func(c *fiber.Ctx) error {
		if claims, ok := testUsers[c.Get("X-Test-User")]; ok {
			c.Locals("product_claims", claims)
		}
		return c.Next()
	})
	p.Get("/notifications", ListNotifications(cfg))
	p.Get("/notifications/unread-count", NotificationsUnreadCount(cfg))
	p.Post("/notifications/read-all", MarkAllNotificationsRead(cfg))
	p.Post("/notifications/dismiss-all", DismissAllNotifications(cfg))
	p.Post("/notifications/broadcast", BroadcastNotification(cfg))
	p.Post("/notifications/:uuid/read", MarkNotificationRead(cfg))
	p.Post("/notifications/:uuid/dismiss", DismissNotification(cfg))
	p.Get("/notification-preferences", GetNotificationPreferences(cfg))
	p.Put("/notification-preferences", PutNotificationPreferences(cfg))
	return app
}

func call(t *testing.T, app *fiber.App, method, url, user, key string, body any) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		reader = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, url, reader)
	req.Header.Set("Content-Type", "application/json")
	if user != "" {
		req.Header.Set("X-Test-User", user)
	}
	if key != "" {
		req.Header.Set("X-Service-Key", key)
	}
	resp, err := app.Test(req)
	require.NoError(t, err)
	raw, _ := io.ReadAll(resp.Body)
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	return resp.StatusCode, out
}

func ingest(t *testing.T, app *fiber.App, body map[string]any) (int, map[string]any) {
	return call(t, app, "POST", "/tango/api/notifications/ingest", "", testServiceKey, body)
}

func titles(t *testing.T, app *fiber.App, user string) []string {
	_, out := call(t, app, "GET", "/tango/api/product/notifications", user, "", nil)
	var got []string
	for _, item := range out["data"].([]any) {
		got = append(got, item.(map[string]any)["title"].(string))
	}
	return got
}

func TestIngestRequiresServiceKey(t *testing.T) {
	app := newNotificationsApp(t)
	body := map[string]any{"org_uuid": "org-a", "kind": "emerging_issue", "level": "warning", "title": "x"}
	code, _ := call(t, app, "POST", "/tango/api/notifications/ingest", "", "wrong", body)
	assert.Equal(t, 401, code)
	code, _ = call(t, app, "POST", "/tango/api/notifications/ingest", "", "", body)
	assert.Equal(t, 401, code)
}

func TestIngestValidatesAndDedupes(t *testing.T) {
	app := newNotificationsApp(t)
	for name, body := range map[string]map[string]any{
		"bad level":     {"kind": "emerging_issue", "level": "loud", "title": "x"},
		"unsafe link":   {"kind": "emerging_issue", "level": "info", "title": "x", "link": "javascript:alert(1)"},
		"unknown org":   {"org_uuid": "org-zzz", "kind": "emerging_issue", "level": "info", "title": "x"},
		"broadcast":     {"kind": "admin_broadcast", "level": "info", "title": "x"},
		"missing title": {"kind": "emerging_issue", "level": "info"},
	} {
		code, _ := ingest(t, app, body)
		assert.Equal(t, 400, code, name)
	}

	body := map[string]any{"org_uuid": "org-a", "kind": "emerging_issue", "level": "critical",
		"title": "Urgent: PHP", "link": "/issues/1", "dedupe_key": "intel_alert:1"}
	code, first := ingest(t, app, body)
	require.Equal(t, 201, code)
	assert.Equal(t, true, first["created"])
	code, again := ingest(t, app, body)
	assert.Equal(t, 200, code)
	assert.Equal(t, false, again["created"])
	assert.Equal(t, first["uuid"], again["uuid"])
	assert.Equal(t, []string{"Urgent: PHP"}, titles(t, app, "alice"))
}

func TestVisibilityFollowsOrgs(t *testing.T) {
	app := newNotificationsApp(t)
	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-a", "kind": "emerging_issue", "level": "warning", "title": "for A"})
	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-b", "kind": "cve_match", "level": "warning", "title": "for B"})
	code, _ := call(t, app, "POST", "/tango/api/product/notifications/broadcast", "root", "",
		map[string]any{"level": "info", "title": "for everyone"})
	require.Equal(t, 201, code)

	assert.ElementsMatch(t, []string{"for A", "for everyone"}, titles(t, app, "alice"))
	assert.ElementsMatch(t, []string{"for B", "for everyone"}, titles(t, app, "bob"))
	assert.ElementsMatch(t, []string{"for A", "for B", "for everyone"}, titles(t, app, "root"))
}

func TestReadStateIsPerUser(t *testing.T) {
	app := newNotificationsApp(t)
	_, a := ingest(t, app, map[string]any{"kind": "system", "level": "info", "title": "one"})
	_, _ = ingest(t, app, map[string]any{"kind": "system", "level": "info", "title": "two"})

	_, out := call(t, app, "GET", "/tango/api/product/notifications/unread-count", "alice", "", nil)
	assert.Equal(t, float64(2), out["unread"])
	code, _ := call(t, app, "POST", "/tango/api/product/notifications/"+a["uuid"].(string)+"/read", "alice", "", nil)
	require.Equal(t, 200, code)
	_, out = call(t, app, "GET", "/tango/api/product/notifications/unread-count", "alice", "", nil)
	assert.Equal(t, float64(1), out["unread"])
	_, out = call(t, app, "GET", "/tango/api/product/notifications/unread-count", "bob", "", nil)
	assert.Equal(t, float64(2), out["unread"], "alice's read state must not touch bob's")

	_, out = call(t, app, "POST", "/tango/api/product/notifications/read-all", "alice", "", nil)
	assert.Equal(t, float64(1), out["marked"])
	_, out = call(t, app, "GET", "/tango/api/product/notifications/unread-count", "alice", "", nil)
	assert.Equal(t, float64(0), out["unread"])

	code, _ = call(t, app, "POST", "/tango/api/product/notifications/"+a["uuid"].(string)+"/dismiss", "bob", "", nil)
	require.Equal(t, 200, code)
	assert.Equal(t, []string{"two"}, titles(t, app, "bob"))
}

func TestCannotTouchAnotherOrgsNotification(t *testing.T) {
	app := newNotificationsApp(t)
	_, a := ingest(t, app, map[string]any{"org_uuid": "org-a", "kind": "cve_match", "level": "info", "title": "A only"})
	code, _ := call(t, app, "POST", "/tango/api/product/notifications/"+a["uuid"].(string)+"/read", "bob", "", nil)
	assert.Equal(t, 404, code)
}

func TestPreferencesHideLowerLevels(t *testing.T) {
	app := newNotificationsApp(t)
	_, _ = ingest(t, app, map[string]any{"kind": "emerging_issue", "level": "warning", "title": "advisory"})
	_, _ = ingest(t, app, map[string]any{"kind": "emerging_issue", "level": "critical", "title": "urgent"})
	_, _ = ingest(t, app, map[string]any{"kind": "cve_match", "level": "info", "title": "match"})

	code, _ := call(t, app, "PUT", "/tango/api/product/notification-preferences", "alice", "",
		[]map[string]any{{"kind": "emerging_issue", "channel": "in_app", "min_level": "critical", "enabled": true}})
	require.Equal(t, 200, code)
	assert.ElementsMatch(t, []string{"urgent", "match"}, titles(t, app, "alice"))

	code, _ = call(t, app, "PUT", "/tango/api/product/notification-preferences", "alice", "",
		[]map[string]any{{"kind": "cve_match", "channel": "in_app", "min_level": "info", "enabled": false}})
	require.Equal(t, 200, code)
	assert.ElementsMatch(t, []string{"urgent"}, titles(t, app, "alice"))

	code, _ = call(t, app, "PUT", "/tango/api/product/notification-preferences", "alice", "",
		[]map[string]any{{"kind": "nope", "channel": "in_app", "min_level": "info", "enabled": true}})
	assert.Equal(t, 400, code)
}

func TestLivePushIsOrgScoped(t *testing.T) {
	app := newNotificationsApp(t)
	ch, stop, err := product.SubscribeNotifications(product.Viewer{UserUUID: "u-bob", OrgUUID: "org-b"})
	require.NoError(t, err)
	defer stop()

	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-a", "kind": "cve_match", "level": "info", "title": "A"})
	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-b", "kind": "cve_match", "level": "info", "title": "B"})
	select {
	case ev := <-ch:
		assert.Equal(t, "B", ev.Title)
	case <-time.After(2 * time.Second):
		t.Fatal("no live event for bob's org")
	}
	select {
	case ev := <-ch:
		t.Fatalf("unexpected second event %q", ev.Title)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestDismissAllIsPerUserAndOrgScoped(t *testing.T) {
	app := newNotificationsApp(t)
	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-a", "kind": "cve_match", "level": "info", "title": "A1"})
	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-a", "kind": "cve_match", "level": "info", "title": "A2"})
	_, _ = ingest(t, app, map[string]any{"org_uuid": "org-b", "kind": "cve_match", "level": "info", "title": "B1"})

	status, out := call(t, app, "POST", "/tango/api/product/notifications/dismiss-all", "alice", "", nil)
	require.Equal(t, 200, status)
	assert.EqualValues(t, 2, out["dismissed"])
	assert.Empty(t, titles(t, app, "alice"))
	assert.Equal(t, []string{"B1"}, titles(t, app, "bob"))
	assert.ElementsMatch(t, []string{"A1", "A2", "B1"}, titles(t, app, "root"))
}
