package intelligence

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestNVDValidationQueuesSinglesWithoutRetryingInline(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	calls := 0
	s.Client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: http.StatusBadRequest, Body: io.NopCloser(strings.NewReader(`{"message":"Invalid cveIds value"}`)), Header: make(http.Header)}, nil
	})
	now := time.Now().Unix()
	for _, id := range []string{"CVE-2099-1001", "CVE-2099-1002"} {
		require.NoError(t, enqueue(ctx, db, "nvd", "nvd:"+id, id, now))
	}
	jobs, err := claim(ctx, db, "nvd", now, 2)
	require.NoError(t, err)
	require.Len(t, jobs, 2)
	require.NoError(t, s.nvd(ctx, jobs))
	require.Equal(t, 1, calls)
	var singles int
	require.NoError(t, db.NewRaw("SELECT COUNT(*) FROM intel_jobs WHERE stage='nvd-single' AND status='ready'").Scan(ctx, &singles))
	require.Equal(t, 2, singles)

	queued, err := claim(ctx, db, "nvd-single", now+1, 1)
	require.NoError(t, err)
	require.Len(t, queued, 1)
	require.ErrorAs(t, s.nvd(ctx, queued), new(deferred))
	require.Equal(t, 1, calls, "shared cooldown should defer the single-ID job without another HTTP call")
}

func TestSearchPriorityPrefersGovernmentAndVendor(t *testing.T) {
	affected := []string{"Widgetco Widget 1.0 to <2.0"}
	require.Equal(t, 2, searchPriority("notwidgetco.example", affected))
	if searchPriority("security.example.gov", affected) != 0 {
		t.Fatal("government source should rank first")
	}
	if searchPriority("advisories.example.com", affected) != 2 {
		t.Fatal("unmatched source should rank last")
	}
	if searchPriority("security.widgetco.com", []string{"Widgetco Widget"}) != 1 {
		t.Fatal("vendor source should rank above general sources")
	}
}

func TestReservedFetchFinishesWithoutFailure(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	id := "CVE-2099-1001"
	s.Client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		body := `{"dataVersion":"5.2","cveMetadata":{"cveId":"` + id + `","state":"RESERVED"},"containers":{"cna":{}}}`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	now := time.Now().Unix()
	require.NoError(t, enqueue(ctx, db, "fetch", "fetch:reserved", id, now))
	jobs, err := claim(ctx, db, "fetch", now, 1)
	require.NoError(t, err)
	require.NoError(t, s.fetch(ctx, jobs[0]))
	var status string
	require.NoError(t, db.NewRaw("SELECT status FROM intel_jobs WHERE job_key='fetch:reserved'").Scan(ctx, &status))
	require.Equal(t, "done", status)
}

func TestMetadataEditKeepsSparseSearchRetry(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	const id = "CVE-2099-1001"
	first := fixture(id, stamp(10), stamp(20), "PUBLISHED")
	r, err := parseRecord(id, first)
	require.NoError(t, err)
	require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, first, 1) }))
	r, err = Get(ctx, db, id)
	require.NoError(t, err)
	removeSource(&r, "search")
	data, err := json.Marshal(r)
	require.NoError(t, err)
	_, err = db.ExecContext(ctx, "UPDATE intel_cves SET data=? WHERE id=?", string(data), id)
	require.NoError(t, err)
	due := time.Now().Unix() + 86400
	oldKey := "retry:" + searchFingerprint(r) + r.Updated
	require.NoError(t, enqueue(ctx, db, "search", oldKey, id, due))

	second := fixture(id, stamp(10), stamp(21), "PUBLISHED")
	r, err = parseRecord(id, second)
	require.NoError(t, err)
	require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, second, 1) }))
	var dueAfterEdit int64
	require.NoError(t, db.NewRaw("SELECT due FROM intel_jobs WHERE job_key=? AND status='ready'", oldKey).Scan(ctx, &dueAfterEdit))
	require.Equal(t, due, dueAfterEdit)
}

func TestSearchSurvivesConcurrentMetadataEdit(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	s.SearchURL = "https://search.example"
	s.DailySearch = 1
	id := "CVE-2099-3000"
	put := func(at int64) {
		data := fixture(id, stamp(1), stamp(at), "PUBLISHED")
		r, err := parseRecord(id, data)
		require.NoError(t, err)
		require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, data, 0) }))
	}
	put(2)
	s.Client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		put(3)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"web":{"results":[{"title":"Advisory","url":"https://example.com/fix"}]}}`))}, nil
	})
	jobs, err := claim(ctx, db, "search", time.Now().Unix()+1, 1)
	require.NoError(t, err)
	require.Len(t, jobs, 1)
	require.NoError(t, s.search(ctx, jobs[0]))
	r, err := Get(ctx, db, id)
	require.NoError(t, err)
	require.NotContains(t, r.Pending, "search")
	require.Equal(t, stamp(3), r.Updated)
	var remaining int
	require.NoError(t, db.NewRaw("SELECT COUNT(*) FROM intel_jobs WHERE stage='search' AND status='ready'").Scan(ctx, &remaining))
	require.Equal(t, 1, remaining, "only the sparse-result refresh should remain")
}

func TestNVDPageFailurePreservesCutoffAndRawRecord(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	now := time.Now().UTC().Truncate(time.Second)
	last := now.Add(-2 * time.Hour)
	_, err := db.Exec("INSERT INTO intel_checkpoints(source,activated,watermark) VALUES('nvd',?,?)", last.Unix(), last.Format(time.RFC3339))
	require.NoError(t, err)
	id := "CVE-2099-1001"
	raw := fixture(id, stamp(1), stamp(2), "PUBLISHED")
	r, err := parseRecord(id, raw)
	require.NoError(t, err)
	require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, raw, 1) }))
	require.NoError(t, enqueue(ctx, db, "changes", "changes:test", "", now.Unix()))
	var end string
	calls := 0
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		q := req.URL.Query()
		calls++
		require.Equal(t, last.Add(-30*time.Minute).Format(time.RFC3339), q.Get("lastModStartDate"))
		status := 200
		body := `{"totalResults":2,"startIndex":0,"vulnerabilities":[{"cve":{"id":"CVE-2099-1001","lastModified":"2026-01-01T00:00:00.000","vendorComments":[{"comment":"fixture"}]}}]}`
		if calls == 1 {
			end = q.Get("lastModEndDate")
			require.Equal(t, "0", q.Get("startIndex"))
		} else {
			require.Equal(t, end, q.Get("lastModEndDate"))
			require.Equal(t, "1", q.Get("startIndex"))
			if calls == 2 {
				status = 503
			}
			body = `{"totalResults":2,"startIndex":1,"vulnerabilities":[{"cve":{"id":"CVE-2099-1002"}}]}`
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}, nil
	})
	for i := range 3 {
		// Advance only the fixture cooldown and job due time between requests.
		_, err = db.Exec("UPDATE intel_checkpoints SET generation=0 WHERE source='nvd-rate'")
		require.NoError(t, err)
		jobs, e := claim(ctx, db, "changes", time.Now().Unix()+120, 1)
		require.NoError(t, e)
		require.Len(t, jobs, 1)
		e = s.changes(ctx, jobs[0])
		if i == 1 {
			require.ErrorAs(t, e, new(deferred))
			e = finish(ctx, db, jobs[0], e)
		}
		require.NoError(t, e)
		cp, e := s.checkpoint(ctx, "nvd", now.Unix())
		require.NoError(t, e)
		if i < 2 {
			require.Equal(t, last.Format(time.RFC3339), cp.Watermark)
		} else {
			require.Equal(t, end, cp.Watermark)
		}
	}
	var payload string
	require.NoError(t, db.NewRaw("SELECT payload FROM intel_revisions WHERE source='nvd'").Scan(ctx, &payload))
	require.Contains(t, payload, `"vendorComments"`)
}
