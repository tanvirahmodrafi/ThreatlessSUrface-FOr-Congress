package intelligence

import (
	"archive/zip"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestAlertRoutes(t *testing.T) {
	ctx := context.Background()
	s := NewService(testDB(t))
	id := "CVE-2099-1001"
	b := fixture(id, stamp(100), stamp(101), "PUBLISHED")
	r, e := parseRecord(id, b)
	require.NoError(t, e)
	require.NoError(t, s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, b, 99) }))
	app := fiber.New()
	guard := func(scope string) fiber.Handler {
		return func(c *fiber.Ctx) error {
			if c.Get("Scope") != scope {
				return fiber.ErrForbidden
			}
			return c.Next()
		}
	}
	audited := false
	s.Routes(app, guard, func(*fiber.Ctx) Account { return Account{"org", "user", 1} }, func(*fiber.Ctx, string) { audited = true })
	call := func(scope, method, path, body string, want int) string {
		req := httptest.NewRequest(method, "/intelligence"+path, strings.NewReader(body))
		req.Header.Set("Scope", scope)
		resp, err := app.Test(req)
		require.NoError(t, err)
		defer func() { require.NoError(t, resp.Body.Close()) }()
		data, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		require.Equal(t, want, resp.StatusCode, string(data))
		require.Equal(t, "private, no-store", resp.Header.Get("Cache-Control"))
		return string(data)
	}
	require.Contains(t, call("private", "GET", "/alerts/"+id, "", 200), `"revisions":[{"source":"cve"`)
	call("shared", "GET", "/alerts", "", 403)
	call("shared", "GET", "/ops/health", "", 403)
	call("private", "GET", "/alerts?limit=51", "", 400)
	call("private", "PUT", "/preferences", `{"email_on":false,"account":"other"}`, 400)
	call("private", "PUT", "/alerts/"+id+"/read", `{"event_id":"1"}`, 204)
	require.Contains(t, call("private", "GET", "/alerts", "", 200), `"unread":0`)
	require.Contains(t, call("shared", "POST", "/answer", `{"id":"CVE-2099-1001"}`, 200), `"status":"degraded"`)
	call("shared", "POST", "/search", `{"query":"test","user":"x"}`, 400)
	require.Contains(t, call("ops", "GET", "/ops/health", "", 200), `"graph_backlog":1`)
	call("shared", "POST", "/search", `{"query":"MATCH (c:CVE) RETURN c"}`, 400)
	require.Contains(t, call("shared", "POST", "/search", `{"query":"CVE-2099-1001"}`, 200), `"status":"pending"`)
	require.Contains(t, call("private", "GET", "/alerts/"+id, "", 200), `"version":1`)
	require.NoError(t, enqueue(ctx, s.DB, "fetch", "fetch:failed", id, 1))
	require.NoError(t, enqueue(ctx, s.DB, "email", "email:private", "private", 1))
	_, e = s.DB.Exec("UPDATE intel_jobs SET status='failed' WHERE job_key IN ('fetch:failed','email:private')")
	require.NoError(t, e)
	call("ops", "POST", "/ops/replay", `{"keys":["fetch:failed","email:private"],"reason":"test"}`, 400)
	require.Contains(t, call("ops", "POST", "/ops/replay", `{"keys":["fetch:failed"],"reason":"test"}`, 200), `"replayed":1`)
	require.True(t, audited)
	audited = false
	s.Graph = &Graph{}
	call("ops", "POST", "/ops/reindex", `{"ids":["CVE-2099-1001"],"reason":"rebuild"}`, 200)
	require.True(t, audited)
}

func TestHistoricalImport(t *testing.T) {
	ctx := context.Background()
	s := NewService(testDB(t))
	_, err := s.checkpoint(ctx, "cve", 100)
	require.NoError(t, err)
	app := fiber.New()
	audits := 0
	s.Routes(app, func(scope string) fiber.Handler {
		return func(c *fiber.Ctx) error {
			if scope != c.Get("Scope") {
				return fiber.ErrForbidden
			}
			return c.Next()
		}
	}, nil, func(*fiber.Ctx, string) { audits++ })
	const oldID, liveID = "CVE-2099-1010", "CVE-2099-1011"
	const data = `{"ids":["CVE-2099-1010","CVE-2099-1011"],"reason":"archive"}`
	for _, tc := range []struct {
		scope, body string
		status      int
	}{
		{"shared", data, 403}, {"ops", `{"ids":["bad"],"reason":"archive"}`, 400},
		{"ops", data, 200}, {"ops", data, 200},
	} {
		req := httptest.NewRequest("POST", "/intelligence/ops/import", strings.NewReader(tc.body))
		req.Header.Set("Scope", tc.scope)
		resp, err := app.Test(req)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		require.Equal(t, tc.status, resp.StatusCode)
	}
	require.Equal(t, 2, audits)
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		id := filepath.Base(req.URL.Path)
		published := int64(50)
		if id == liveID {
			published = 100
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(fixture(id, stamp(published), stamp(200), "PUBLISHED"))))}, nil
	})
	jobs, err := claim(ctx, s.DB, "fetch", time.Now().Unix(), 10)
	require.NoError(t, err)
	require.Len(t, jobs, 2)
	for _, j := range jobs {
		require.NoError(t, s.fetch(ctx, j))
	}
	_, err = Get(ctx, s.DB, oldID)
	require.NoError(t, err)
	_, err = Get(ctx, s.DB, liveID)
	require.ErrorIs(t, err, sql.ErrNoRows)
	var events int
	require.NoError(t, s.DB.NewRaw("SELECT COUNT(*) FROM intel_events").Scan(ctx, &events))
	require.Zero(t, events)
}

func TestCheckpointAndSnapshot(t *testing.T) {
	ctx := context.Background()
	s := NewService(testDB(t))
	now := time.Now().Unix()
	cp := checkpoint{Activated: now - 100, Watermark: stamp(now - 60)}
	log := `[{"fetchTime":"` + stamp(now) + `"}]`
	_, err := recentBatches(strings.NewReader(log), cp)
	require.ErrorIs(t, err, errGap)
	recent := strings.TrimSuffix(log, "]") + `,{"fetchTime":"` + stamp(now-2400) + `"},` + strings.Repeat(" ", 1<<20) + "]"
	stream := strings.NewReader(recent)
	batches, err := recentBatches(stream, cp)
	require.NoError(t, err)
	require.Len(t, batches, 1)
	require.Greater(t, stream.Len(), 900000)
	_, err = s.DB.Exec("INSERT INTO intel_checkpoints(source,activated,watermark) VALUES('cve',?,?)", cp.Activated, cp.Watermark)
	require.NoError(t, err)
	makeZip := func(broken bool) string {
		file := filepath.Join(t.TempDir(), "snapshot.zip")
		f, err := os.Create(file)
		require.NoError(t, err)
		w := zip.NewWriter(f)
		write := func(name string, data []byte) {
			entry, err := w.Create("cvelistV5-main/cves/" + name)
			require.NoError(t, err)
			_, err = entry.Write(data)
			require.NoError(t, err)
		}
		write("deltaLog.json", []byte(log))
		write("2099/1xxx/CVE-2099-1001.json", fixture("CVE-2099-1001", stamp(now-500), stamp(now-50), "PUBLISHED"))
		if broken {
			write("2099/1xxx/CVE-2099-1002.json", []byte("broken"))
		}
		require.NoError(t, w.Close())
		require.NoError(t, f.Close())
		return file
	}
	require.Error(t, s.recoverSnapshot(ctx, makeZip(true)))
	got, err := s.checkpoint(ctx, "cve", now)
	require.NoError(t, err)
	require.Equal(t, cp, got)
	require.NoError(t, s.recoverSnapshot(ctx, makeZip(false)))
	got, err = s.checkpoint(ctx, "cve", now)
	require.NoError(t, err)
	require.Equal(t, stamp(now), got.Watermark)
	page, err := s.Alerts(ctx, Account{"o", "u", 0}, Filter{Limit: 10})
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	require.Zero(t, page.Unread)
}

func TestGrounding(t *testing.T) {
	r := Record{ID: "CVE-2099-1001", State: "PUBLISHED", Summary: "Official", NVD: &NVDInfo{Severity: "High"}, Evidence: []Evidence{
		{Key: "1", Source: "cve"}, {Key: "2", Source: "search", Excerpt: "Unverified fix"}, {Key: "3", Source: "nvd", URL: "https://nvd.nist.gov/vuln/detail/CVE-2099-1001"},
	}}
	status, _, refs := grounded(r, r.Summary, map[string]bool{"search:2": true})
	require.Equal(t, "degraded", status)
	require.Len(t, refs, 1)
	status, answer, refs := grounded(r, r.Summary, map[string]bool{"cve:1": true, "search:2": true, "nvd:3": true})
	require.Equal(t, "ok", status)
	require.Equal(t, "Official\nNVD severity: High", answer)
	require.Len(t, refs, 3)
	r.State = "REJECTED"
	status, answer, refs = NewService(nil).answer(context.Background(), r)
	require.Equal(t, "rejected", status)
	require.NotContains(t, answer, "Official")
	require.Len(t, refs, 1)
}

func testReceipt(t *testing.T, m *Mailer) {
	m.Signing = []byte("synthetic signing key")
	app := fiber.New()
	app.Post("/receipt", m.Webhook)
	at := strconv.FormatInt(time.Now().Unix(), 10)
	data := `{"type":"email.bounced","data":{"email_id":"receipt","bounce":{"type":"Permanent"}}}`
	mac := hmac.New(sha256.New, m.Signing)
	mac.Write([]byte("callback." + at + "." + data))
	sig := "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
	for _, signature := range []string{"invalid", sig, sig} {
		req := httptest.NewRequest("POST", "/receipt", strings.NewReader(data))
		req.Header.Set("svix-id", "callback")
		req.Header.Set("svix-timestamp", at)
		req.Header.Set("svix-signature", signature)
		resp, err := app.Test(req)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		if signature == "invalid" {
			require.Equal(t, 401, resp.StatusCode)
		} else {
			require.Equal(t, 204, resp.StatusCode)
		}
	}
	var count int
	require.NoError(t, m.S.DB.NewRaw("SELECT COUNT(*) FROM intel_preferences WHERE suppressed=1").Scan(context.Background(), &count))
	require.Equal(t, 1, count)
}

func TestOpsWarning(t *testing.T) {
	s := NewService(testDB(t))
	app := fiber.New()
	app.Get("/", s.health)
	read := func() map[string]any {
		resp, e := app.Test(httptest.NewRequest("GET", "/", nil))
		require.NoError(t, e)
		defer func() { require.NoError(t, resp.Body.Close()) }()
		out := map[string]any{}
		require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
		return out
	}
	require.Equal(t, true, read()["warning"])
	now := time.Now().Unix()
	_, e := s.DB.Exec("INSERT INTO intel_jobs(job_key,stage,payload,status,due) VALUES('recent','discover','','done',?)", now)
	require.NoError(t, e)
	require.Equal(t, false, read()["warning"])
	require.NoError(t, enqueue(context.Background(), s.DB, "digest", "digest:due", "", now-901))
	require.Equal(t, true, read()["warning"])
	_, e = s.DB.Exec("UPDATE intel_jobs SET status='failed',error_class='feed_gap' WHERE job_key='digest:due'")
	require.NoError(t, e)
	require.Equal(t, true, read()["gap"])
}
