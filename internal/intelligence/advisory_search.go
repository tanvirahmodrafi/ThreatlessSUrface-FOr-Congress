package intelligence

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

const githubAdvisoriesURL = "https://api.github.com/advisories"

// searchGitHub searches GitHub's public advisory database by CVE identifier.
// It stores only result snippets and never fetches the linked advisory pages.
func (s *Service) searchGitHub(ctx context.Context, id string) ([]Evidence, error) {
	if !ValidID(id) {
		return nil, errInvalid
	}
	u, err := url.Parse(githubAdvisoriesURL)
	if err != nil || !safeURL(u.String()) {
		return nil, errInvalid
	}
	q := u.Query()
	q.Set("cve_id", id)
	q.Set("per_page", "5")
	// Newly published CVEs usually appear in the unreviewed feed first.
	q.Set("type", "unreviewed")
	u.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, errInvalid
	}
	data, _, err := s.request(req, 2<<20)
	if err != nil {
		return nil, err
	}
	var advisories []struct {
		GHSAID      string `json:"ghsa_id"`
		CVEID       string `json:"cve_id"`
		Summary     string `json:"summary"`
		Description string `json:"description"`
		HTMLURL     string `json:"html_url"`
		Published   string `json:"published_at"`
		Updated     string `json:"updated_at"`
	}
	if json.Unmarshal(data, &advisories) != nil {
		return nil, errInvalid
	}
	type candidate struct {
		item Evidence
		when time.Time
	}
	var found []candidate
	seen := make(map[string]bool)
	for _, advisory := range advisories {
		if !strings.EqualFold(advisory.CVEID, id) || !safeURL(advisory.HTMLURL) || seen[advisory.HTMLURL] {
			continue
		}
		title := strings.TrimSpace(advisory.Summary)
		if title == "" {
			title = advisory.GHSAID
		}
		description := strings.TrimSpace(advisory.Description)
		if title == "" || description == "" {
			continue
		}
		date := advisory.Published
		if _, err := time.Parse(time.RFC3339, date); err != nil {
			date = advisory.Updated
		}
		when, _ := time.Parse(time.RFC3339, date)
		seen[advisory.HTMLURL] = true
		found = append(found, candidate{item: evidence("search", title, advisory.HTMLURL, description, date), when: when})
	}
	sort.SliceStable(found, func(i, j int) bool {
		return found[i].when.After(found[j].when)
	})
	results := make([]Evidence, 0, min(5, len(found)))
	for i, item := range found[:min(5, len(found))] {
		item.item.Rank = i + 1
		results = append(results, item.item)
	}
	return results, nil
}
