package intelligence

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
)

func TestLocalDayAndScope(t *testing.T) {
	midnight := time.Date(2026, 12, 12, 18, 0, 0, 0, time.UTC)
	require.Equal(t, midnight.Unix(), localDay(midnight))
	require.Equal(t, midnight.Unix()-86400, localDay(midnight.Add(-time.Second)))
	ctx := context.Background()
	db := testDB(t)
	s := NewService(db)
	s.local = true
	start := localDay(time.Now())
	for i, id := range []string{"CVE-2099-1000", "CVE-2099-1001", "CVE-2099-1002"} {
		b := fixture(id, stamp([]int64{start - 1, start, start + 86400}[i]), stamp(start+86401), "PUBLISHED")
		r, e := parseRecord(id, b)
		require.NoError(t, e)
		require.NoError(t, db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error { return publish(ctx, tx, r, b, 1) }))
	}
	a := Account{User: "local-reader", Org: "local"}
	p, e := s.Alerts(ctx, a, Filter{Limit: 10})
	require.NoError(t, e)
	require.Len(t, p.Items, 1)
	require.Equal(t, "CVE-2099-1001", p.Items[0].ID)
	require.Equal(t, 1, p.Counts["all"])
	require.Equal(t, 1, p.Unread)
	p, e = s.Alerts(ctx, a, Filter{Limit: 10, Yesterday: true})
	require.NoError(t, e)
	require.Len(t, p.Items, 1)
	require.Equal(t, "CVE-2099-1000", p.Items[0].ID)
	require.Equal(t, 1, p.Counts["all"])
	s.local = false
	p, e = s.Alerts(ctx, a, Filter{Limit: 10})
	require.NoError(t, e)
	require.Len(t, p.Items, 3)
	require.Empty(t, p.Day)
	require.Nil(t, p.Counts)
	allUnread := p.Unread
	p, e = s.Alerts(ctx, a, Filter{Limit: 1, Summary: true, Status: "REJECTED"})
	require.NoError(t, e)
	require.Empty(t, p.Items)
	require.Equal(t, 3, p.Counts["all"])
	require.Equal(t, allUnread, p.Unread)
}

func TestLocalProviders(t *testing.T) {
	t.Setenv("TANGO_INTEL_DAILY_SEARCH", "12")
	t.Setenv("TANGO_INTEL_SEARCH_STORAGE_ALLOWED", "false")
	s, e := configuredSources(nil, true)
	require.NoError(t, e)
	require.Equal(t, githubAdvisoriesURL, s.SearchURL)
	require.Equal(t, 12, s.DailySearch)
	regular, e := configuredSources(nil, false)
	require.NoError(t, e)
	require.Empty(t, regular.SearchURL)
	t.Setenv("TANGO_INTEL_SEARCH_STORAGE_ALLOWED", "true")
	t.Setenv("TANGO_INTEL_SEARCH_URL", "https://search.example/query")
	t.Setenv("TANGO_INTEL_SEARCH_KEY", "example")
	s, e = configuredSources(nil, true)
	require.NoError(t, e)
	require.Equal(t, "https://search.example/query", s.SearchURL)
}
