package intelligence

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/uptrace/bun"
)

const nvdURL = "https://services.nvd.nist.gov/rest/json/cves/2.0"

func nvdBatches(ids []string) [][]string {
	var batches [][]string
	for len(ids) > 0 {
		n := min(len(ids), 100)
		batches = append(batches, ids[:n])
		ids = ids[n:]
	}
	return batches
}

func missingOffset(attempt int) time.Duration {
	switch {
	case attempt == 0:
		return time.Hour
	case attempt == 1:
		return 6 * time.Hour
	case attempt >= 2 && attempt <= 8:
		return time.Duration(attempt-1) * 24 * time.Hour
	default:
		return 0
	}
}

type nvdRecord struct {
	raw                                 json.RawMessage
	Descriptions                        []localized
	Published, SourceIdentifier         string
	ID, LastModified, VulnStatus        string
	Metrics, Weaknesses, Configurations json.RawMessage
	References                          []struct{ URL string }
}

// Preserve the original source object, including fields we do not normalize.
func (v *nvdRecord) UnmarshalJSON(data []byte) error {
	type fields nvdRecord
	if err := json.Unmarshal(data, (*fields)(v)); err != nil {
		return err
	}
	v.raw = slices.Clone(data)
	return nil
}

type nvdPage struct {
	TotalResults    *int
	StartIndex      int
	Vulnerabilities []struct{ CVE nvdRecord }
}

func (s *Service) nvdPage(ctx context.Context, params url.Values) (nvdPage, error) {
	var page nvdPage
	now := time.Now().Unix()
	// The same cooldown applies to every replica and both NVD request types.
	if _, err := s.checkpoint(ctx, "nvd-rate", now); err != nil {
		return page, err
	}
	result, err := s.DB.ExecContext(ctx, `UPDATE intel_checkpoints SET generation=? WHERE source='nvd-rate' AND generation<=?`, now+7, now)
	if err != nil {
		return page, err
	}
	if n, e := result.RowsAffected(); e != nil || n != 1 {
		return page, deferred{now + 7}
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", nvdURL+"?"+params.Encode(), nil)
	if s.NVDKey != "" {
		req.Header.Set("apiKey", s.NVDKey)
	}
	data, _, err := s.request(req, 32<<20)
	if err != nil {
		var d deferred
		if errors.As(err, &d) {
			_, _ = s.DB.ExecContext(ctx, `UPDATE intel_checkpoints SET generation=? WHERE source='nvd-rate' AND generation<?`, d.until, d.until)
		}
		return page, err
	}
	if json.Unmarshal(data, &page) != nil || page.TotalResults == nil || *page.TotalResults < 0 {
		return page, errInvalid
	}
	return page, nil
}

func removeSource(r *Record, source string) {
	r.Evidence = slices.DeleteFunc(r.Evidence, func(e Evidence) bool { return e.Source == source })
	r.Pending = slices.DeleteFunc(r.Pending, func(p string) bool { return p == source })
}
func applyNVD(ctx context.Context, tx bun.Tx, v nvdRecord) error {
	if !ValidID(v.ID) {
		return errInvalid
	}
	r, err := Get(ctx, tx, v.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if r.State != "PUBLISHED" {
		return nil
	}
	at, err := sourceTime(v.LastModified)
	if err != nil {
		return errInvalid
	}
	if r.NVD != nil {
		prev, err := sourceTime(r.NVD.Modified)
		if err == nil && !at.After(prev) {
			return nil
		}
	}
	removeSource(&r, "nvd")
	r.NVD = &NVDInfo{Description: english(v.Descriptions), Published: v.Published, Source: v.SourceIdentifier, Modified: v.LastModified, Status: v.VulnStatus, Metrics: v.Metrics, Weaknesses: v.Weaknesses, Configurations: v.Configurations, Severity: severity(v.Metrics)}
	if r.OfficialSeverity == "unknown" || r.Severity == "unknown" {
		r.Severity = r.NVD.Severity
	}
	r.Evidence = append(r.Evidence, evidence("nvd", "NVD "+v.ID, "https://nvd.nist.gov/vuln/detail/"+v.ID, v.VulnStatus+" / "+r.NVD.Severity+" "+r.NVD.Description, v.LastModified))
	for i, ref := range v.References {
		if i >= 10 {
			break
		}
		if safeURL(ref.URL) {
			r.Evidence = append(r.Evidence, evidence("nvd", "Reference", ref.URL, "", v.LastModified))
		}
	}
	raw := v.raw
	if len(raw) == 0 {
		raw, err = json.Marshal(v)
		if err != nil {
			return err
		}
	}
	return save(ctx, tx, &r, "nvd", v.LastModified, raw, false)
}

func (s *Service) nvd(ctx context.Context, jobs []Job) error {
	ids := make([]string, 0, len(jobs))
	for _, j := range jobs {
		if !ValidID(j.Payload) {
			return errInvalid
		}
		if !slices.Contains(ids, j.Payload) {
			ids = append(ids, j.Payload)
		}
	}
	found := map[string]nvdRecord{}
	handled := map[string]bool{}
	for _, batch := range nvdBatches(ids) {
		page, err := s.nvdPage(ctx, url.Values{"cveIds": {strings.Join(batch, ",")}})
		if err != nil {
			var upstream providerError
			if errors.As(err, &upstream) && upstream.status == http.StatusBadRequest &&
				(strings.Contains(upstream.details, "cveids") || strings.Contains(upstream.details, "cve id")) && len(batch) > 1 {
				members := make(map[string]bool, len(batch))
				for _, id := range batch {
					members[id] = true
				}
				if splitErr := s.queueNVDSingles(ctx, jobs, members); splitErr != nil {
					return splitErr
				}
				for _, j := range jobs {
					if members[j.Payload] {
						handled[j.Key] = true
					}
				}
				continue
			}
			return err
		}
		for _, item := range page.Vulnerabilities {
			found[item.CVE.ID] = item.CVE
		}
	}
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
	nextJob:
		for _, j := range jobs {
			if handled[j.Key] {
				continue
			}
			if v, ok := found[j.Payload]; ok {
				if err := applyNVD(ctx, tx, v); err != nil {
					if errors.Is(err, errInvalid) {
						if err := finish(ctx, tx, j, err); err != nil {
							return err
						}
						continue
					}
					return err
				}
			} else {
				// Missing is normal for new records. Stop targeted retries after day seven.
				var first int64
				if err := tx.NewRaw("SELECT MIN(observed) FROM intel_revisions WHERE cve=? AND source='cve'", j.Payload).Scan(ctx, &first); err != nil {
					return err
				}
				now := time.Now().Unix()
				for attempt := 0; ; attempt++ {
					offset := missingOffset(attempt)
					if offset == 0 {
						break
					}
					due := first + int64(offset.Seconds())
					if due > now {
						if err := finish(ctx, tx, j, deferred{due}); err != nil {
							return err
						}
						continue nextJob
					}
				}

			}
			if err := finish(ctx, tx, j, nil); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Service) queueNVDSingles(ctx context.Context, jobs []Job, members map[string]bool) error {
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		for _, j := range jobs {
			if !members[j.Payload] {
				continue
			}
			if err := enqueue(ctx, tx, "nvd-single", "nvd-single:"+j.Payload+":"+j.Key, j.Payload, time.Now().Unix()); err != nil {
				return err
			}
			if err := finish(ctx, tx, j, nil); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Service) changes(ctx context.Context, j Job) error {
	now := time.Now().UTC().Truncate(time.Second)
	// Page progress is resumable. Only a complete window becomes a feed watermark.
	cursor, err := s.checkpoint(ctx, "nvd-page", now.Unix())
	if err != nil {
		return err
	}
	cp, err := s.checkpoint(ctx, "nvd", now.Unix())
	if err != nil {
		return err
	}
	var window struct {
		Start, End time.Time
		Index      int
	}
	if cursor.Watermark != "" {
		if err := json.Unmarshal([]byte(cursor.Watermark), &window); err != nil {
			return errInvalid
		}
	} else if strings.HasPrefix(cp.Watermark, "{") {
		// Resume a checkpoint written before the separate page cursor.
		if err := json.Unmarshal([]byte(cp.Watermark), &window); err != nil {
			return errInvalid
		}
	} else if cp.Watermark != "" {
		window.End, err = time.Parse(time.RFC3339, cp.Watermark)
		if err != nil {
			return errInvalid
		}
	}
	if window.Index == 0 {
		window.Start = now.Add(-24 * time.Hour)
		if !window.End.IsZero() {
			window.Start = window.End.Add(-30 * time.Minute)
		}
		window.End = window.Start.Add(24 * time.Hour)
		if window.End.After(now) {
			window.End = now
		}
	}
	page, err := s.nvdPage(ctx, url.Values{"lastModStartDate": {window.Start.Format(time.RFC3339)}, "lastModEndDate": {window.End.Format(time.RFC3339)}, "startIndex": {strconv.Itoa(window.Index)}, "resultsPerPage": {"250"}})
	if err != nil {
		return err
	}
	if page.StartIndex != window.Index {
		return errInvalid
	}
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		for _, v := range page.Vulnerabilities {
			if err := applyNVD(ctx, tx, v.CVE); err != nil {
				return err
			}
		}
		window.Index += len(page.Vulnerabilities)
		if window.Index < *page.TotalResults && len(page.Vulnerabilities) == 0 {
			return errInvalid
		}
		more := window.Index < *page.TotalResults
		var progress []byte
		if more {
			progress, err = json.Marshal(window)
			if err != nil {
				return err
			}
		} else if err := advance(ctx, tx, "nvd", cp, window.End.Format(time.RFC3339), ""); err != nil {
			return err
		}
		if err := advance(ctx, tx, "nvd-page", cursor, string(progress), ""); err != nil {
			return err
		}
		if more || window.End.Before(now.Add(-time.Minute)) {
			return finish(ctx, tx, j, deferred{now.Unix() + 7})
		}
		return finish(ctx, tx, j, nil)
	})
}

// Locale and query version are part of the cache identity. A new timestamp
// alone must not invalidate a leased request or its sparse-result refresh.
func searchFingerprint(r Record) string {
	data, _ := json.Marshal([]any{r.Summary, r.Affected, r.Remediation})
	return "search:" + r.ID + ":en:v1:" + digest(data) + ":"
}

// Search uses a configured Brave-compatible endpoint or the local advisory adapter.
// Only the public identifier leaves the service. Never dereference result URLs.
func (s *Service) search(ctx context.Context, j Job) error {
	id := j.Payload
	if !ValidID(id) || !safeURL(s.SearchURL) {
		return errInvalid
	}
	r, err := Get(ctx, s.DB, id)
	if err != nil {
		return err
	}
	key := strings.TrimPrefix(j.Key, "retry:")
	if r.State != "PUBLISHED" || !strings.HasPrefix(key, searchFingerprint(r)) && key != "search:"+id+":"+r.Updated {
		return finish(ctx, s.DB, j, nil)
	}
	now := time.Now().UTC()
	if s.local && s.SearchURL == githubAdvisoriesURL {
		// Keep some headroom for other local clients sharing the public GitHub quota.
		if err := s.spend(ctx, "github-"+now.Format("15"), now, 24); err != nil {
			var wait deferred
			if errors.As(err, &wait) {
				return deferred{now.Truncate(time.Hour).Add(time.Hour).Unix()}
			}
			return err
		}
	}
	if err := s.spend(ctx, "search", now, s.DailySearch); err != nil {
		return err
	}
	query := id + " vendor advisory fix mitigation"
	u, _ := url.Parse(s.SearchURL)
	var results []Evidence
	if s.local && s.SearchURL == githubAdvisoriesURL {
		query = "type=unreviewed&cve_id=" + id
		results, err = s.searchGitHub(ctx, id)
	} else {
		results, err = s.searchWeb(ctx, query, r.Affected)
	}
	if err != nil {
		return err
	}
	// An empty refresh must not erase previously cited results.
	if len(results) == 0 && strings.HasPrefix(j.Key, "retry:") {
		return finish(ctx, s.DB, j, nil)
	}
	return s.saveSearch(ctx, j, r, now, query, u.Hostname(), results)
}

func (s *Service) searchWeb(ctx context.Context, query string, affected []string) ([]Evidence, error) {
	now := time.Now().UTC()
	req, err := http.NewRequestWithContext(ctx, "GET", s.SearchURL, nil)
	if err != nil {
		return nil, errInvalid
	}
	q := req.URL.Query()
	q.Set("q", query)
	q.Set("count", "10")
	q.Set("search_lang", "en")
	q.Set("text_decorations", "false")
	req.URL.RawQuery = q.Encode()
	req.Header.Set("X-Subscription-Token", s.SearchKey)
	data, _, err := s.request(req, 2<<20)
	if err != nil {
		return nil, err
	}
	var body struct {
		Web struct {
			Results []struct{ Title, URL, Description string }
		}
	}
	if json.Unmarshal(data, &body) != nil {
		return nil, errInvalid
	}
	type ranked struct {
		evidence Evidence
		priority int
	}
	var rankedResults []ranked
	seen := map[string]bool{}
	for i, v := range body.Web.Results {
		if !safeURL(v.URL) {
			continue
		}
		u, _ := url.Parse(v.URL)
		u.Fragment = ""
		u.Host = strings.ToLower(u.Host)
		params := u.Query()
		for k := range params {
			if strings.HasPrefix(strings.ToLower(k), "utm_") || strings.EqualFold(k, "gclid") || strings.EqualFold(k, "fbclid") {
				params.Del(k)
			}
		}
		u.RawQuery = params.Encode()
		if seen[u.String()] {
			continue
		}
		seen[u.String()] = true
		ev := evidence("search", v.Title, u.String(), v.Description, stamp(now.Unix()))
		ev.Rank = i + 1
		rankedResults = append(rankedResults, ranked{evidence: ev, priority: searchPriority(u.Hostname(), affected)})
	}
	sort.SliceStable(rankedResults, func(i, j int) bool { return rankedResults[i].priority < rankedResults[j].priority })
	var results []Evidence
	for _, item := range rankedResults[:min(len(rankedResults), 5)] {
		results = append(results, item.evidence)
	}
	return results, nil
}

func (s *Service) saveSearch(ctx context.Context, j Job, r Record, now time.Time, query, provider string, results []Evidence) error {
	id := r.ID
	observation, _ := json.Marshal(map[string]any{"query": query, "provider": provider, "retrieved": now.Unix(), "results": results})
	return s.DB.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		latest, err := Get(ctx, tx, id)
		if err != nil {
			return err
		}
		if latest.State == "PUBLISHED" && searchFingerprint(latest) == searchFingerprint(r) {
			removeSource(&latest, "search")
			latest.Evidence = append(latest.Evidence, results...)
			if err := save(ctx, tx, &latest, "search", j.Key, observation, false); err != nil {
				return err
			}
			if len(results) < 2 && !strings.HasPrefix(j.Key, "retry:") {
				if err := enqueue(ctx, tx, "search", "retry:"+j.Key, id, now.Unix()+86400); err != nil {
					return err
				}
			}
		}
		return finish(ctx, tx, j, nil)
	})
}

func searchPriority(host string, affected []string) int {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if strings.HasSuffix(host, ".gov") {
		return 0
	}
	for _, item := range affected {
		fields := strings.Fields(item)
		if len(fields) == 0 {
			continue
		}
		vendor := strings.ToLower(fields[0])
		vendor = strings.Map(func(r rune) rune {
			if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
				return r
			}
			return -1
		}, vendor)
		if len(vendor) >= 3 && slices.Contains(strings.Split(host, "."), vendor) {
			return 1
		}
	}
	return 2
}

func (s *Service) spend(ctx context.Context, provider string, now time.Time, limit int) error {
	key := provider + ":" + now.Format("2006-01-02")
	if _, err := s.checkpoint(ctx, key, now.Unix()); err != nil {
		return err
	}
	result, err := s.DB.ExecContext(ctx, `UPDATE intel_checkpoints SET generation=generation+1 WHERE source=? AND generation<?`, key, limit)
	if err != nil {
		return err
	}
	if n, e := result.RowsAffected(); e != nil || n != 1 {
		return deferred{now.Truncate(24 * time.Hour).Add(24 * time.Hour).Unix()}
	}
	return nil
}
