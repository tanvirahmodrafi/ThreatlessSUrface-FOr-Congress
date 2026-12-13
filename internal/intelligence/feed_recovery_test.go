package intelligence

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestDiscoveryRecordsFirstAvailableTime(t *testing.T) {
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	fetchTime := time.Now().UTC().Truncate(time.Second)
	updated := fetchTime.Add(-time.Hour)
	id := "CVE-2099-1001"
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		body := `[{"fetchTime":"` + fetchTime.Format(time.RFC3339) + `","new":[{"cveId":"` + id + `","dateUpdated":"` + updated.Format(time.RFC3339) + `"}]},{"fetchTime":"` + stamp(fetchTime.Unix()-86500) + `","new":[],"updated":[]}]`
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	require.NoError(t, enqueue(ctx, db, "discover", "discover:test", "", fetchTime.Unix()))
	jobs, err := claim(ctx, db, "discover", fetchTime.Unix(), 1)
	require.NoError(t, err)
	require.Len(t, jobs, 1)
	require.NoError(t, s.discover(ctx, jobs[0]))
	var available int64
	require.NoError(t, db.NewRaw("SELECT available FROM intel_seen WHERE cve=?", id).Scan(ctx, &available))
	require.Equal(t, fetchTime.Unix(), available)
}

func TestIntelWindow(t *testing.T) {
	if since, gap := Window(10000, 9000, 11000); since != 8200 || gap {
		t.Fatalf("unexpected overlap: since=%d gap=%t", since, gap)
	}
	if _, gap := Window(100, 200, 300); !gap {
		t.Fatal("lost history was not detected")
	}
	if since, _ := Window(0, 0, 100000); since != 13600 {
		t.Fatalf("unexpected activation window: %d", since)
	}
}

func TestIncompleteBaselineAndPrimaryConflict(t *testing.T) {
	now := time.Now().Unix()
	id := "CVE-2099-1001"
	_, err := recentBatches(strings.NewReader(`[{"fetchTime":"`+stamp(now)+`","new":[],"updated":[]}]`), checkpoint{Activated: now})
	require.ErrorIs(t, err, errGap)
	ctx := context.Background()
	db := testDB(t)
	for _, source := range []string{"Synthetic example", "Conflicting summary"} {
		raw := []byte(strings.ReplaceAll(string(fixture(id, stamp(now), stamp(now), "PUBLISHED")), "Synthetic example", source))
		r, err := parseRecord(id, raw)
		require.NoError(t, err)
		require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, raw, now-20) }))
	}
	jobs, err := claim(ctx, db, "fetch", now+120, 2)
	require.NoError(t, err)
	require.Len(t, jobs, 1)
	require.Contains(t, jobs[0].Key, "recheck:")
	page, err := NewService(db).Alerts(ctx, Account{"o", "u", now + 100}, Filter{Limit: 5})
	require.NoError(t, err)
	require.Nil(t, page.Items[0].EventID)
	require.False(t, page.Items[0].Unread)
}

func TestConditionalFeedReplay(t *testing.T) {
	ctx := context.Background()
	s := NewService(testDB(t))
	now := time.Now().Unix()
	run := func(key string) {
		require.NoError(t, enqueue(ctx, s.DB, "discover", key, "", now))
		jobs, e := claim(ctx, s.DB, "discover", now, 1)
		require.NoError(t, e)
		require.Len(t, jobs, 1)
		require.NoError(t, s.discover(ctx, jobs[0]))
	}
	id := "CVE-2099-1234"
	revision := stamp(now - 5)
	log := `[{"fetchTime":"` + stamp(now) + `","new":[{"cveId":"` + id + `","dateUpdated":"` + revision + `"}]},{"fetchTime":"` + stamp(now-86500) + `"}]`
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		h := make(http.Header)
		h.Set("ETag", `"one"`)
		return &http.Response{StatusCode: 200, Header: h, Body: io.NopCloser(strings.NewReader(log))}, nil
	})
	run("first")
	run("repeat")
	before, e := s.checkpoint(ctx, "cve", now)
	require.NoError(t, e)
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		require.Equal(t, `"one"`, req.Header.Get("If-None-Match"))
		return &http.Response{StatusCode: 304, Body: http.NoBody}, nil
	})
	run("unchanged")
	after, e := s.checkpoint(ctx, "cve", now)
	require.NoError(t, e)
	require.Equal(t, before, after)
	jobs, e := claim(ctx, s.DB, "fetch", time.Now().Unix(), 2)
	require.NoError(t, e)
	require.Len(t, jobs, 1)
}

func TestWorkerCancellationDrainsRequests(t *testing.T) {
	t.Setenv("TANGO_INTEL_RECOVERY_ZIP", "")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := NewService(testDB(t))
	require.NoError(t, enqueue(ctx, s.DB, "fetch", "fetch:fixture", "CVE-2099-1001", 1))
	started, done := make(chan struct{}), make(chan struct{})
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host == "cveawg.mitre.org" {
			close(started)
		}
		<-req.Context().Done()
		return nil, req.Context().Err()
	})
	go func() { defer close(done); s.Run(ctx) }()
	select {
	case <-started:
		cancel()
	case <-time.After(8 * time.Second):
		t.Fatal("worker did not start")
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("worker did not drain")
	}
}
