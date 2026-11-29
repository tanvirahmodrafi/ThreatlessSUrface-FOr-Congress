package handlers

import (
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newStoredWorkspace lays out a workspace the way the screenshot module leaves
// it, syncs it into a fresh SQLite database, then deletes the folder so every
// request has to be answered from the database.
func newStoredWorkspace(t *testing.T) *config.Config {
	t.Helper()
	base := t.TempDir()
	cfg := &config.Config{
		BaseFolder:     base,
		WorkspacesPath: filepath.Join(base, "workspaces"),
		Database:       config.DatabaseConfig{DBEngine: "sqlite", DBPath: filepath.Join(base, "index.sqlite")},
	}
	_, err := database.Connect(cfg)
	require.NoError(t, err)
	require.NoError(t, database.Migrate(context.Background()))
	t.Cleanup(func() {
		_ = database.Close()
		database.SetDB(nil)
	})

	ws := filepath.Join(cfg.WorkspacesPath, "example.com")
	shotDir := filepath.Join(ws, "screenshots", "example.com-screenshots", "screenshot", "www.example.com")
	require.NoError(t, os.MkdirAll(shotDir, 0o755))
	require.NoError(t, os.MkdirAll(filepath.Join(ws, "probing"), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(ws, "probing", "alive.txt"), []byte("https://www.example.com\nhttps://api.example.com\n"), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(shotDir, "abc123.png"), []byte("\x89PNG\r\n\x1a\nfake"), 0o644))
	line, _ := json.Marshal(map[string]any{
		"url": "https://www.example.com/", "host": "93.184.216.34", "title": "Example",
		"status_code": 200, "screenshot_path": "/other/host/screenshot/www.example.com/abc123.png",
	})
	require.NoError(t, os.WriteFile(filepath.Join(ws, "screenshots", "http-fingerprint-example.com.jsonl"), append(line, '\n'), 0o644))

	res, err := database.SyncWorkspaceFiles(context.Background(), "example.com", ws, "")
	require.NoError(t, err)
	assert.Equal(t, 3, res.Stored)
	assert.Zero(t, res.Failed)

	// A second sync finds nothing new
	res, err = database.SyncWorkspaceFiles(context.Background(), "example.com", ws, "")
	require.NoError(t, err)
	assert.Zero(t, res.Stored)
	assert.Equal(t, 3, res.Unchanged)

	// Leave only scan.db so nothing can be served from the folder
	for _, d := range []string{"probing", "screenshots"} {
		require.NoError(t, os.RemoveAll(filepath.Join(ws, d)))
	}
	return cfg
}

func getJSON(t *testing.T, app *fiber.App, url string) (int, map[string]any) {
	t.Helper()
	resp, err := app.Test(httptest.NewRequest("GET", url, nil))
	require.NoError(t, err)
	body, _ := io.ReadAll(resp.Body)
	out := map[string]any{}
	_ = json.Unmarshal(body, &out)
	return resp.StatusCode, out
}

func TestWorkspaceFilesFromDatabase(t *testing.T) {
	cfg := newStoredWorkspace(t)
	app := fiber.New()
	app.Get("/workspaces/:name/files", ListWorkspaceFiles(cfg))
	app.Get("/workspaces/:name/files/content", GetWorkspaceFileContent(cfg))
	app.Get("/workspaces/:name/screenshots", ListWorkspaceScreenshots(cfg))

	code, out := getJSON(t, app, "/workspaces/example.com/files")
	require.Equal(t, fiber.StatusOK, code)
	entries := out["data"].([]any)
	require.Len(t, entries, 2, "probing and screenshots folders")
	first := entries[0].(map[string]any)
	assert.Equal(t, true, first["is_dir"])
	assert.Equal(t, "probing", first["name"])

	code, out = getJSON(t, app, "/workspaces/example.com/files?path=probing")
	require.Equal(t, fiber.StatusOK, code)
	file := out["data"].([]any)[0].(map[string]any)
	assert.Equal(t, "probing/alive.txt", file["path"])
	assert.EqualValues(t, 48, file["size"])

	resp, err := app.Test(httptest.NewRequest("GET", "/workspaces/example.com/files/content?path=probing/alive.txt", nil))
	require.NoError(t, err)
	require.Equal(t, fiber.StatusOK, resp.StatusCode)
	body, _ := io.ReadAll(resp.Body)
	assert.True(t, strings.HasPrefix(string(body), "https://www.example.com\n"))
	assert.Contains(t, resp.Header.Get("Content-Security-Policy"), "sandbox")

	code, _ = getJSON(t, app, "/workspaces/example.com/files?path=../../etc")
	assert.Equal(t, fiber.StatusBadRequest, code)

	code, out = getJSON(t, app, "/workspaces/example.com/screenshots")
	require.Equal(t, fiber.StatusOK, code)
	shots := out["data"].([]any)
	require.Len(t, shots, 1)
	s := shots[0].(map[string]any)
	assert.Equal(t, "screenshots/example.com-screenshots/screenshot/www.example.com/abc123.png", s["path"])
	assert.Equal(t, "https://www.example.com/", s["url"])
	assert.Equal(t, "www.example.com", s["host"], "host comes from the URL, not the IP")
	assert.Equal(t, "Example", s["title"])
	assert.EqualValues(t, 200, s["status_code"])

	_, out = getJSON(t, app, "/workspaces/example.com/screenshots?host=api.example.com")
	assert.Empty(t, out["data"])
}
