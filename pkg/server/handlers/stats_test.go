package handlers

import (
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"testing"

	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The subdomain count comes from distinct domain assets, never from the
// workspace's total_subdomains counter, which workflows inflate with raw line
// counts of their output files.
func TestGetSystemStats_CountsSubdomainsFromAssets(t *testing.T) {
	cfg, cleanup := setupAssetDiffTestDB(t)
	defer cleanup()
	ctx := context.Background()

	_, err := database.GetDB().NewInsert().Model(&database.Workspace{
		Name: "example.com", TotalSubdomains: 8473,
	}).Exec(ctx)
	require.NoError(t, err)
	for _, a := range []database.Asset{
		{Workspace: "example.com", AssetValue: "example.com", AssetType: "domain"},
		{Workspace: "example.com", AssetValue: "Example.com", AssetType: "domain"},
		{Workspace: "example.com", AssetValue: "www.example.com", AssetType: "domain"},
		{Workspace: "example.com", AssetValue: "https://www.example.com", AssetType: "http"},
		{Workspace: "example.com", AssetValue: "https://example.com/login", AssetType: "url"},
	} {
		_, err := database.GetScanDB("example.com").NewInsert().Model(&a).Exec(ctx)
		require.NoError(t, err)
	}

	app := fiber.New()
	app.Get("/stats", GetSystemStats(cfg))
	resp, err := app.Test(httptest.NewRequest("GET", "/stats", nil))
	require.NoError(t, err)
	body, _ := io.ReadAll(resp.Body)

	var stats database.SystemStats
	require.NoError(t, json.Unmarshal(body, &stats))
	assert.Equal(t, 5, stats.Assets.Total)
	assert.Equal(t, 2, stats.Assets.Subdomains)
	assert.Equal(t, 1, stats.Assets.HTTP)
}
