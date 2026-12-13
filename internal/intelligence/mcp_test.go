package intelligence

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
)

func TestMCP(t *testing.T) {
	api := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "test" {
			http.Error(w, "forbidden", 403)
			return
		}
		switch r.URL.RequestURI() {
		case "/tango/api/product/intelligence/cves/CVE-2099-1001":
			w.Write([]byte(`{"id":"CVE-2099-1001","state":"PUBLISHED","updated":"2026-01-01T00:00:00Z","version":1,"evidence":[],"pending":[]}`))
		case "/tango/api/product/intelligence/cves?limit=20":
			w.Write([]byte(`{"items":[],"next":null}`))
		case "/tango/api/product/intelligence/answer":
			w.Write([]byte(`{"status":"insufficient_evidence","answer":"","evidence":[],"version":1,"state":"PUBLISHED","updated":"2026-01-01T00:00:00Z"}`))
		case "/tango/api/product/intelligence/cves/CVE-2099-0002":
			w.Write([]byte(`{"status":"surprise","private":"unexpected response"}`))
		case "/tango/api/product/intelligence/search":
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`{"status":"ok","evidence":[]}`))
		default:
			http.Error(w, "bad", 400)
		}
	}))
	defer api.Close()
	_, err := MCP("http://example.com", "test", api.Client())
	require.Error(t, err)
	srv, err := MCP(api.URL, "test", api.Client())
	require.NoError(t, err)
	a, b := mcp.NewInMemoryTransports()
	ctx := context.Background()
	ss, err := srv.Connect(ctx, a, nil)
	require.NoError(t, err)
	defer ss.Close()
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, b, nil)
	require.NoError(t, err)
	defer cs.Close()
	list, err := cs.ListTools(ctx, nil)
	require.NoError(t, err)
	require.Len(t, list.Tools, 4)
	for name, in := range map[string]any{"get_cve": idInput{"CVE-2099-1001"}, "explain_cve": idInput{"CVE-2099-1001"}, "list_recent_cves": recentInput{}, "search_evidence": searchInput{"fix"}} {
		out, e := cs.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: in})
		require.NoError(t, e)
		require.False(t, out.IsError, name)
	}
	for _, tc := range []struct {
		name string
		args any
	}{
		{"search_evidence", searchInput{"MATCH (n) RETURN n"}},
		{"list_recent_cves", map[string]any{"limit": 0}},
		{"get_cve", idInput{"CVE-2099-0002"}},
	} {
		out, e := cs.CallTool(ctx, &mcp.CallToolParams{Name: tc.name, Arguments: tc.args})
		require.True(t, e != nil || out.IsError, tc.name)
	}
	for _, in := range []map[string]any{{"id": "../users"}, {"id": "CVE-2099-1001", "url": "https://example.com"}} {
		out, e := cs.CallTool(ctx, &mcp.CallToolParams{Name: "get_cve", Arguments: in})
		require.True(t, e != nil || out.IsError)
	}
}
