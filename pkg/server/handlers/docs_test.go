package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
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

func newDocsApp(t *testing.T) *fiber.App {
	t.Helper()
	base := t.TempDir()
	cfg := &config.Config{
		BaseFolder:     base,
		WorkspacesPath: filepath.Join(base, "workspaces"),
		Database:       config.DatabaseConfig{DBEngine: "sqlite", DBPath: filepath.Join(base, "index.sqlite")},
	}
	db, err := database.Connect(cfg)
	require.NoError(t, err)
	require.NoError(t, database.Migrate(context.Background()))
	require.NoError(t, product.MigrateProduct(context.Background(), db))
	t.Cleanup(func() {
		_ = database.Close()
		database.SetDB(nil)
	})

	app := fiber.New()
	routes := func() []fiber.Route { return app.GetRoutes(true) }
	app.Get("/tango/api/docs", GetPublicDocs(cfg, routes))
	app.Get("/tango/api/docs/live", GetPublicDocsLive(cfg, routes))
	// Role guards are covered by the product middleware tests; here the admin
	// handlers run without claims.
	app.Get("/tango/api/docs/admin", GetDocsAdmin(cfg))
	app.Get("/tango/api/docs/admin/preview", PreviewDocs(cfg, routes))
	app.Put("/tango/api/docs/admin/settings", UpdateDocsSettings(cfg))
	app.Put("/tango/api/docs/admin/draft", SaveDocsDraft(cfg))
	app.Post("/tango/api/docs/admin/publish", PublishDocs(cfg))
	app.Get("/tango/api/docs/admin/revisions", ListDocsRevisions(cfg))
	app.Post("/tango/api/docs/admin/revisions/:version/restore", RestoreDocsRevision(cfg))
	return app
}

func sendJSON(t *testing.T, app *fiber.App, method, url string, body any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	req := httptest.NewRequest(method, url, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	resp, err := app.Test(req)
	require.NoError(t, err)
	raw, _ := io.ReadAll(resp.Body)
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	return resp.StatusCode, out
}

func setDocsWindow(t *testing.T, app *fiber.App, enabled bool, start, end *time.Time, stats bool) {
	t.Helper()
	code, body := sendJSON(t, app, "PUT", "/tango/api/docs/admin/settings", map[string]any{
		"enabled": enabled, "start_at": start, "end_at": end, "show_live_stats": stats,
	})
	require.Equal(t, 200, code, body)
}

func TestDocsDefaultWindowIsSeeded(t *testing.T) {
	app := newDocsApp(t)

	code, body := getJSON(t, app, "/tango/api/docs/admin")
	require.Equal(t, 200, code)
	settings := body["settings"].(map[string]any)
	assert.Equal(t, true, settings["enabled"])
	start, err := time.Parse(time.RFC3339, settings["start_at"].(string))
	require.NoError(t, err)
	assert.Equal(t, time.June, start.Month())
	assert.Equal(t, 10, start.Day())
	assert.Equal(t, true, body["is_default"])
}

func TestDocsVisibilityGate(t *testing.T) {
	app := newDocsApp(t)
	now := time.Now().UTC()
	past, future := now.Add(-time.Hour), now.Add(time.Hour)

	setDocsWindow(t, app, false, nil, nil, false)
	code, body := getJSON(t, app, "/tango/api/docs")
	assert.Equal(t, 403, code)
	assert.Equal(t, product.DocsReasonDisabled, body["reason"])
	assert.NotContains(t, body, "document", "a closed page leaks no content")

	setDocsWindow(t, app, true, &future, nil, false)
	code, body = getJSON(t, app, "/tango/api/docs")
	assert.Equal(t, 403, code)
	assert.Equal(t, product.DocsReasonScheduled, body["reason"])

	setDocsWindow(t, app, true, nil, &past, false)
	code, body = getJSON(t, app, "/tango/api/docs/live")
	assert.Equal(t, 403, code)
	assert.Equal(t, product.DocsReasonEnded, body["reason"])

	// Admin preview works whatever the window.
	code, body = getJSON(t, app, "/tango/api/docs/admin/preview")
	assert.Equal(t, 200, code)
	assert.Equal(t, false, body["available"])
	assert.NotNil(t, body["live"].(map[string]any)["stats"], "previews always carry stats")
	assert.NotEmpty(t, body["live"].(map[string]any)["api_groups"], "previews carry the route list")

	setDocsWindow(t, app, true, &past, &future, false)
	code, body = getJSON(t, app, "/tango/api/docs")
	assert.Equal(t, 200, code)
	assert.Equal(t, true, body["available"])
	live := body["live"].(map[string]any)
	assert.Nil(t, live["stats"], "stats stay hidden until an admin enables them")
	assert.NotZero(t, live["api_total"])
	assert.NotContains(t, live, "api_groups", "the public page never gets the route list")

	setDocsWindow(t, app, true, &past, &future, true)
	_, body = getJSON(t, app, "/tango/api/docs")
	assert.NotNil(t, body["live"].(map[string]any)["stats"])

	_, live = getJSON(t, app, "/tango/api/docs/live")
	assert.NotContains(t, live, "api_groups")

	code, _ = sendJSON(t, app, "PUT", "/tango/api/docs/admin/settings", map[string]any{
		"enabled": true, "start_at": future, "end_at": past,
	})
	assert.Equal(t, 400, code, "an inverted window is refused")
}

func TestDocsDraftPublishRestore(t *testing.T) {
	app := newDocsApp(t)
	now := time.Now().UTC()
	past, future := now.Add(-time.Hour), now.Add(time.Hour)
	setDocsWindow(t, app, true, &past, &future, false)

	content := product.DefaultDocsContent()
	content.Product.Name = "Draft Name"
	code, body := sendJSON(t, app, "PUT", "/tango/api/docs/admin/draft", map[string]any{"content": content})
	require.Equal(t, 200, code, body)

	// A draft is not public.
	_, body = getJSON(t, app, "/tango/api/docs")
	doc := body["document"].(map[string]any)
	assert.Equal(t, "Threatless Surface", doc["content"].(map[string]any)["product"].(map[string]any)["name"])
	assert.EqualValues(t, 0, doc["version"])

	// Publishing with no content body uses the saved draft.
	code, body = sendJSON(t, app, "POST", "/tango/api/docs/admin/publish", map[string]any{"note": "first"})
	require.Equal(t, 200, code, body)
	_, body = getJSON(t, app, "/tango/api/docs")
	doc = body["document"].(map[string]any)
	assert.Equal(t, "Draft Name", doc["content"].(map[string]any)["product"].(map[string]any)["name"])
	assert.EqualValues(t, 1, doc["version"])
	changelog := body["changelog"].([]any)
	require.Len(t, changelog, 1)
	assert.Equal(t, "first", changelog[0].(map[string]any)["note"])

	// Nothing left to publish once the draft is consumed.
	code, _ = sendJSON(t, app, "POST", "/tango/api/docs/admin/publish", map[string]any{})
	assert.Equal(t, 400, code)

	content.Product.Name = "Second"
	code, _ = sendJSON(t, app, "POST", "/tango/api/docs/admin/publish", map[string]any{"content": content})
	require.Equal(t, 200, code)

	code, body = getJSON(t, app, "/tango/api/docs/admin/revisions")
	require.Equal(t, 200, code)
	assert.Len(t, body["revisions"].([]any), 2)

	code, body = sendJSON(t, app, "POST", "/tango/api/docs/admin/revisions/1/restore", nil)
	require.Equal(t, 200, code, body)
	_, body = getJSON(t, app, "/tango/api/docs/admin")
	assert.Equal(t, true, body["has_draft"])
	assert.Equal(t, "Draft Name", body["content"].(map[string]any)["product"].(map[string]any)["name"])

	// Restoring does not change what is live.
	_, body = getJSON(t, app, "/tango/api/docs")
	assert.EqualValues(t, 2, body["document"].(map[string]any)["version"])

	bad := product.DefaultDocsContent()
	bad.Team.Members = []product.DocsTeamMember{{ID: "x", Name: "X", Photo: "javascript:alert(1)"}}
	code, _ = sendJSON(t, app, "PUT", "/tango/api/docs/admin/draft", map[string]any{"content": bad})
	assert.Equal(t, 400, code)
}
