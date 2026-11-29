package handlers

import (
	"context"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/server/middleware"
	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// adminTestApp mounts the admin routes behind a fake auth step that logs the
// request in as username ("" = no claims, like an API-key caller).
func adminTestApp(username string) *fiber.App {
	app := fiber.New()
	app.Use(func(c *fiber.Ctx) error {
		if username != "" {
			c.Locals("user", &middleware.Claims{Username: username})
		}
		return c.Next()
	})
	app.Get("/auth/me", GetCurrentUser(false))
	app.Post("/admin/clear-scan-data", ClearScanData(false))
	return app
}

func postClear(t *testing.T, app *fiber.App, body string) int {
	t.Helper()
	req := httptest.NewRequest("POST", "/admin/clear-scan-data", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	resp, err := app.Test(req, 10000)
	require.NoError(t, err)
	return resp.StatusCode
}

func seedScanData(t *testing.T, runStatus, scanStatus string) {
	t.Helper()
	ctx := context.Background()
	now := time.Now()
	_, err := database.GetDB().NewInsert().Model(&database.Run{
		RunUUID: "run-1", WorkflowName: "ctem", WorkflowKind: "flow",
		Target: "example.com", Status: runStatus, Workspace: "example.com",
		CreatedAt: now, UpdatedAt: now,
	}).Exec(ctx)
	require.NoError(t, err)
	_, err = database.GetDB().NewInsert().Model(&database.Scan{
		ScanUUID: "scan-1", Target: "example.com", Workspace: "example.com",
		Mode: "guided", Status: scanStatus, Phase: "easm", EASMRunUUID: "run-1",
		CreatedAt: now, UpdatedAt: now,
	}).Exec(ctx)
	require.NoError(t, err)
	_, err = database.GetScanDB("example.com").NewInsert().Model(&database.Asset{
		Workspace: "example.com", AssetValue: "www.example.com",
	}).Exec(ctx)
	require.NoError(t, err)
}

func TestClearScanData(t *testing.T) {
	t.Setenv(config.SuperadminUsernameEnv, "root")
	t.Setenv(config.SuperadminPasswordEnv, "secret")

	t.Run("me reports admin only for the superadmin", func(t *testing.T) {
		for user, want := range map[string]string{"root": `"is_admin":true`, "": `"is_admin":false`, "someone": `"is_admin":false`} {
			resp, err := adminTestApp(user).Test(httptest.NewRequest("GET", "/auth/me", nil))
			require.NoError(t, err)
			body, _ := io.ReadAll(resp.Body)
			assert.Contains(t, string(body), want, "user %q", user)
		}
	})

	t.Run("non-admins are refused", func(t *testing.T) {
		_, cleanup := setupAssetDiffTestDB(t)
		defer cleanup()
		assert.Equal(t, fiber.StatusForbidden, postClear(t, adminTestApp(""), `{"confirm":"DELETE"}`))
		assert.Equal(t, fiber.StatusForbidden, postClear(t, adminTestApp("someone"), `{"confirm":"DELETE"}`))
	})

	t.Run("confirmation is required", func(t *testing.T) {
		_, cleanup := setupAssetDiffTestDB(t)
		defer cleanup()
		assert.Equal(t, fiber.StatusBadRequest, postClear(t, adminTestApp("root"), `{}`))
	})

	t.Run("refused while a run is active", func(t *testing.T) {
		_, cleanup := setupAssetDiffTestDB(t)
		defer cleanup()
		seedScanData(t, "running", "running")
		assert.Equal(t, fiber.StatusConflict, postClear(t, adminTestApp("root"), `{"confirm":"DELETE"}`))
		n, err := database.GetDB().NewSelect().Model((*database.Run)(nil)).Count(context.Background())
		require.NoError(t, err)
		assert.Equal(t, 1, n)
	})

	t.Run("an idle scan whose runs finished does not block", func(t *testing.T) {
		_, cleanup := setupAssetDiffTestDB(t)
		defer cleanup()
		// A guided scan waiting on triage, or one left "running" by a restart
		for _, status := range []string{"awaiting_input", "running"} {
			seedScanData(t, "completed", status)
			assert.Equal(t, fiber.StatusOK, postClear(t, adminTestApp("root"), `{"confirm":"DELETE"}`), status)
		}
	})

	t.Run("deletes scans, runs and assets but keeps orgs", func(t *testing.T) {
		_, cleanup := setupAssetDiffTestDB(t)
		defer cleanup()
		seedScanData(t, "completed", "completed")
		ctx := context.Background()
		orgsBefore, err := database.GetDB().NewSelect().Model((*database.Org)(nil)).Count(ctx)
		require.NoError(t, err)

		assert.Equal(t, fiber.StatusOK, postClear(t, adminTestApp("root"), `{"confirm":"DELETE"}`))

		for name, model := range map[string]interface{}{"runs": (*database.Run)(nil), "scans": (*database.Scan)(nil)} {
			n, err := database.GetDB().NewSelect().Model(model).Count(ctx)
			require.NoError(t, err)
			assert.Zero(t, n, name)
		}
		n, err := database.GetScanDB("example.com").NewSelect().Model((*database.Asset)(nil)).Count(ctx)
		require.NoError(t, err)
		assert.Zero(t, n, "assets")
		orgsAfter, err := database.GetDB().NewSelect().Model((*database.Org)(nil)).Count(ctx)
		require.NoError(t, err)
		assert.Equal(t, orgsBefore, orgsAfter)
	})
}
