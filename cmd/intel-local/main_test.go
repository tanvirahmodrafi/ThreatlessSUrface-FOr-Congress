package main

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ThreatlessHQ/tango/v5/internal/intelligence"
	"github.com/stretchr/testify/require"
)

func TestReaderBoundaries(t *testing.T) {
	dist := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dist, "index.html"), []byte("<head></head>"), 0600))
	key := strings.Repeat("s", 48)
	app, err := readerApp(intelligence.NewService(nil), dist, key)
	require.NoError(t, err)
	resp, err := app.Test(httptest.NewRequest("GET", origin+"/alerts", nil))
	require.NoError(t, err)
	require.Equal(t, 200, resp.StatusCode)
	require.NoError(t, resp.Body.Close())
	require.Len(t, resp.Cookies(), 1)
	cookie := resp.Cookies()[0]
	require.True(t, cookie.HttpOnly)
	for _, tc := range []struct {
		path, auth string
		status     int
	}{
		{"/tango/api/product/me", "", 401},
		{"/tango/api/product/me", "browser", 200},
		{"/tango/api/product/me", "mcp", 401},
		{"/tango/api/product/intelligence/ops/health", "browser", 403},
		{"/tango/api/product/intelligence/alerts", "mcp", 403},
		{"/tango/api/product/intelligence/ops/health", "mcp", 403},
		{"/tango/api/product/me", "other-site", 403},
		{"/alerts", "other-host", 403},
		{"/mcp", "browser", 401},
	} {
		method := "GET"
		if tc.path == "/mcp" {
			method = "POST"
		}
		req := httptest.NewRequest(method, tc.path, nil)
		req.Host = address
		if tc.auth == "mcp" {
			req.Header.Set("X-API-Key", key)
		} else if tc.auth != "" {
			req.AddCookie(cookie)
			req.Header.Set("Authorization", "Bearer local-reader")
		}
		if tc.auth == "other-site" {
			req.Header.Set("Origin", "https://other.invalid")
		}
		if tc.auth == "other-host" {
			req.Host = "other.invalid"
		}
		r, err := app.Test(req)
		require.NoError(t, err)
		require.NoError(t, r.Body.Close())
		require.Equal(t, tc.status, r.StatusCode, tc.path+" "+tc.auth)
	}
}
