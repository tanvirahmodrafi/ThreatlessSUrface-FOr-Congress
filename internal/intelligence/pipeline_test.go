package intelligence

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

type testTransport func(*http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }
func fixture(id, published, updated, state string) []byte {
	return []byte(`{"dataVersion":"5.2","cveMetadata":{"cveId":"` + id + `","state":"` + state + `","datePublished":"` + published + `","dateUpdated":"` + updated + `"},"containers":{"cna":{"descriptions":[{"lang":"en","value":"Synthetic example"}],"affected":[{"vendor":"Example","product":"Widget","versions":[{"version":"1.0","status":"affected","lessThan":"2.0"}]}],"references":[{"url":"https://vendor.example/advisory"}]}}}`)
}
func TestPipeline(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	now := time.Now().Unix()
	// Place the publication inside a known live window even on a slow database.
	_, setupErr := s.checkpoint(ctx, "cve", now-60)
	require.NoError(t, setupErr)
	id := "CVE-2099-1001"
	data := fixture(id, stamp(now), stamp(now), "PUBLISHED")
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		var body string
		switch req.URL.Hostname() {
		case "raw.githubusercontent.com":
			body = `[{"fetchTime":"` + stamp(now) + `","new":[{"cveId":"` + id + `","dateUpdated":"` + stamp(now) + `"}]},{"fetchTime":"` + stamp(now-86500) + `","new":[],"updated":[]}]`
		case "cveawg.mitre.org":
			body = string(data)
		case "services.nvd.nist.gov":
			require.Equal(t, id, req.URL.Query().Get("cveIds"))
			body = `{"totalResults":1,"vulnerabilities":[{"cve":{"id":"` + id + `","lastModified":"2026-01-01T00:00:00.000","descriptions":[{"lang":"en","value":"Independent NVD description"}],"metrics":{"cvssMetricV31":[{"cvssData":{"baseSeverity":"HIGH"}}]}}}]}`
		case "search.example":
			require.Equal(t, id+" vendor advisory fix mitigation", req.URL.Query().Get("q"))
			body = `{"web":{"results":[{"url":"https://vendor.example/fix?utm_source=a","description":"Read release notes"},{"url":"https://vendor.example/fix"},{"url":"javascript:fake"}]}}`
		default:
			t.Fatal(req.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}, nil
	})
	require.NoError(t, enqueue(ctx, db, "discover", "discover", "", now))
	take := func(stage string) Job {
		jobs, err := claim(ctx, db, stage, time.Now().Unix()+1, 1)
		require.NoError(t, err)
		require.Len(t, jobs, 1)
		return jobs[0]
	}
	require.NoError(t, s.discover(ctx, take("discover")))
	require.NoError(t, s.fetch(ctx, take("fetch")))
	a := Account{"a", "u", now - 1}
	b := Account{"a", "v", now - 1}
	view := func(a Account) Page {
		p, e := s.Alerts(ctx, a, Filter{Limit: 10})
		require.NoError(t, e)
		require.Len(t, p.Items, 1)
		return p
	}
	first := view(a)
	require.Equal(t, 1, first.Unread)
	require.NotNil(t, first.Items[0].EventID)
	require.NoError(t, s.Read(ctx, a, id, *first.Items[0].EventID))
	require.Zero(t, view(a).Unread)
	require.Equal(t, 1, view(b).Unread)
	require.ErrorIs(t, s.Read(ctx, b, "CVE-2099-0002", *first.Items[0].EventID), sql.ErrNoRows)
	off := false
	v, err := s.Preference(ctx, a, &off)
	require.NoError(t, err)
	require.False(t, v)
	v, err = s.Preference(ctx, b, nil)
	require.NoError(t, err)
	require.True(t, v)
	require.NoError(t, s.nvd(ctx, []Job{take("nvd")}))
	s.SearchURL = "https://search.example/api"
	s.DailySearch = 1
	require.NoError(t, s.search(ctx, take("search")))
	got, err := Get(ctx, db, id)
	require.NoError(t, err)
	require.Equal(t, "High", got.Severity)
	require.Empty(t, got.Pending)
	require.Len(t, got.Evidence, 4)
	require.Contains(t, got.Evidence[0].Excerpt, "Widget 1.0")
	require.Contains(t, got.Evidence[2].Excerpt, "Independent NVD description")
	require.Equal(t, "Independent NVD description", got.NVD.Description)
	require.Equal(t, "https://vendor.example/fix", got.Evidence[3].URL)
	require.Zero(t, view(a).Unread)
	saveFixture := func(body []byte) {
		r, e := parseRecord(id, body)
		require.NoError(t, e)
		require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, body, now-1) }))
	}
	saveFixture(data)
	require.Zero(t, view(a).Unread)
	saveFixture(fixture(id, stamp(now), stamp(now+1), "REJECTED"))
	require.Equal(t, "REJECTED", view(a).Items[0].State)
	require.NoError(t, s.Read(ctx, a, id, *first.Items[0].EventID))
	require.Equal(t, 1, view(a).Unread)
	require.Equal(t, []string{"b", "a", "c"}, Fuse([]string{"a", "b"}, []string{"b", "c"}))
}

func TestBaselineAndCursor(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	for _, id := range []string{"CVE-2099-1001", "CVE-2099-1002"} {
		b := fixture(id, stamp(1), stamp(2), "PUBLISHED")
		r, err := parseRecord(id, b)
		require.NoError(t, err)
		require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, b, 10) }))
	}
	a := Account{"x", "y", 0}
	p, err := s.Alerts(ctx, a, Filter{Limit: 1, Unread: "false"})
	require.NoError(t, err)
	require.Zero(t, p.Unread)
	require.NotNil(t, p.Next)
	q, err := s.Alerts(ctx, a, Filter{Limit: 1, Cursor: *p.Next})
	require.NoError(t, err)
	require.NotEqual(t, p.Items[0].ID, q.Items[0].ID)
	require.Nil(t, q.Next)
	b, _ := json.Marshal(p)
	require.Contains(t, string(b), `"event_id":null`)
	_, err = s.Alerts(ctx, a, Filter{Limit: 51})
	require.ErrorIs(t, err, ErrFilter)
}

func TestDailyBudgetAndMetadata(t *testing.T) {
	ctx := context.Background()
	s := NewService(testDB(t))
	now := time.Now().UTC()
	require.NoError(t, s.spend(ctx, "query-embeddings", now, 1))
	require.ErrorAs(t, s.spend(ctx, "query-embeddings", now, 1), new(deferred))
	require.NoError(t, s.spend(ctx, "search", now, 1))
	require.NoError(t, s.spend(ctx, "query-embeddings", now.Add(24*time.Hour), 1))
	id := "CVE-2099-1001"
	publishAt := func(at int64) {
		b := fixture(id, stamp(5), stamp(at), "PUBLISHED")
		r, err := parseRecord(id, b)
		require.NoError(t, err)
		require.NoError(t, s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, b, 1) }))
	}
	enrich := func(at int64, sev string) {
		require.NoError(t, s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
			return applyNVD(ctx, tx, nvdRecord{ID: id, LastModified: stamp(at), Metrics: json.RawMessage(`{"baseSeverity":"` + sev + `"}`)})
		}))
	}
	publishAt(10)
	enrich(11, "LOW")
	publishAt(12)
	enrich(13, "HIGH")
	enrich(11, "LOW")
	r, err := Get(ctx, s.DB, id)
	require.NoError(t, err)
	require.Equal(t, "High", r.Severity)
	require.NotContains(t, r.Pending, "nvd")
	require.Equal(t, int64(4), r.Version)
}
