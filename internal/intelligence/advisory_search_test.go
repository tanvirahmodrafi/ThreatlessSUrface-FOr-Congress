package intelligence

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSearchGitHubReturnsRankedExactCVEAdvisories(t *testing.T) {
	const id = "CVE-2026-150765"
	s := NewService(nil)
	s.Client.Transport = testTransport(func(req *http.Request) (*http.Response, error) {
		require.Equal(t, "api.github.com", req.URL.Host)
		require.Equal(t, id, req.URL.Query().Get("cve_id"))
		var body strings.Builder
		body.WriteByte('[')
		for i := 0; i < 7; i++ {
			if i > 0 {
				body.WriteByte(',')
			}
			fmt.Fprintf(&body, `{"ghsa_id":"GHSA-%d","cve_id":%q,"summary":"Advisory %d","description":"Details for %s","html_url":"https://github.com/advisories/GHSA-%d","published_at":"2026-12-%02dT00:00:00Z"}`, i, id, i, id, i, 7-i)
		}
		body.WriteString(`,{"ghsa_id":"GHSA-wrong","cve_id":"CVE-2026-150766","summary":"Wrong CVE","description":"Ignore","html_url":"https://github.com/advisories/GHSA-wrong","published_at":"2026-12-01T00:00:00Z"}]`)
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body.String())), Header: make(http.Header)}, nil
	})

	results, err := s.searchGitHub(context.Background(), id)
	require.NoError(t, err)
	require.Len(t, results, 5)
	for i, result := range results {
		require.Equal(t, "search", result.Source)
		require.True(t, result.SnippetOnly)
		require.Equal(t, i+1, result.Rank)
		require.Contains(t, result.Excerpt, id)
		require.NotContains(t, result.Title, "Wrong")
	}
	require.Equal(t, "2026-12-07T00:00:00Z", results[0].Date)
}

func TestSearchGitHubRejectsInvalidCVE(t *testing.T) {
	s := NewService(nil)
	results, err := s.searchGitHub(context.Background(), "not-a-cve")
	require.Error(t, err)
	require.Empty(t, results)
}
