package intelligence

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/adaptor"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestMCPStdio(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if origin := os.Getenv("INTEL_STDIO_FIXTURE"); origin != "" {
		der, err := base64.StdEncoding.DecodeString(os.Getenv("INTEL_STDIO_CERT"))
		require.NoError(t, err)
		cert, err := x509.ParseCertificate(der)
		require.NoError(t, err)
		roots := x509.NewCertPool()
		roots.AddCert(cert)
		client := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}}}
		server, err := MCP(origin, "disposable", client)
		require.NoError(t, err)
		require.NoError(t, server.Run(ctx, &mcp.StdioTransport{}))
		os.Exit(0)
	}
	s := NewService(testDB(t))
	raw := fixture("CVE-2099-1001", stamp(1), stamp(2), "PUBLISHED")
	r, err := parseRecord("CVE-2099-1001", raw)
	require.NoError(t, err)
	require.NoError(t, s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, raw, 1) }))
	app := fiber.New()
	var revoked atomic.Bool
	guard := func(scope string) fiber.Handler {
		return func(c *fiber.Ctx) error {
			if scope != "shared" || c.Get("X-API-Key") != "disposable" || revoked.Load() {
				return fiber.ErrForbidden
			}
			return c.Next()
		}
	}
	s.Routes(app.Group("/tango/api/product"), guard, func(*fiber.Ctx) Account { return Account{"org", "user", 1} }, nil)
	api := httptest.NewTLSServer(adaptor.FiberApp(app))
	defer api.Close()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestMCPStdio$")
	cmd.Env = append(os.Environ(), "INTEL_STDIO_FIXTURE="+api.URL, "INTEL_STDIO_CERT="+base64.StdEncoding.EncodeToString(api.Certificate().Raw))
	client := mcp.NewClient(&mcp.Implementation{Name: "fixture", Version: "1"}, nil)
	session, err := client.Connect(ctx, &mcp.CommandTransport{Command: cmd}, nil)
	require.NoError(t, err)
	defer func() { require.NoError(t, session.Close()) }()
	tools, err := session.ListTools(ctx, nil)
	require.NoError(t, err)
	require.Len(t, tools.Tools, 4)
	for _, off := range []bool{false, true} {
		revoked.Store(off)
		for name, args := range map[string]any{"list_recent_cves": recentInput{}, "get_cve": idInput{r.ID}, "explain_cve": idInput{r.ID}, "search_evidence": searchInput{r.ID}} {
			result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
			require.NoError(t, err)
			require.Equal(t, off, result.IsError, "%s: %v", name, result.Content)
			if !off && name != "list_recent_cves" {
				require.Contains(t, result.Content[0].(*mcp.TextContent).Text, r.Evidence[0].URL)
			}
		}
	}
}
