package intelligence

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/uptrace/bun"
)

var idPattern = regexp.MustCompile("^CVE-[0-9]{4}-[0-9]{4,}$")
var errReserved = errors.New("reserved CVE record")

func ValidID(id string) bool { return len(id) <= 40 && idPattern.MatchString(id) }
func Transition(old, next string, live, firstFix bool) string {
	if !live {
		return ""
	}
	if old == "PUBLISHED" && next == "REJECTED" {
		return "withdrawn"
	}
	if next != "PUBLISHED" {
		return ""
	}
	if old == "" || old == "RESERVED" {
		return "new"
	}
	if old == "PUBLISHED" && firstFix {
		return "fix"
	}
	return ""
}
func digest(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
func safeURL(s string) bool {
	u, e := url.Parse(s)
	return e == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && len(s) <= 2048
}
func stamp(n int64) string { return time.Unix(n, 0).UTC().Format(time.RFC3339) }
func clean(s string, max int) string {
	s = strings.Join(strings.Fields(s), " ")
	r := []rune(s)
	return string(r[:min(len(r), max)])
}

type Evidence struct {
	Key         string `json:"key"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	Source      string `json:"source"`
	Rank        int    `json:"rank,omitempty"`
	Date        string `json:"date"`
	Excerpt     string `json:"excerpt"`
	SnippetOnly bool   `json:"snippet_only,omitempty"`
}

func evidence(source, title, link, excerpt, date string) Evidence {
	title = clean(title, 300)
	excerpt = clean(excerpt, 2500)
	return Evidence{Key: digest([]byte(link + "\x00" + title + "\x00" + excerpt)), Source: source, Title: title, URL: link, Excerpt: excerpt, Date: date, SnippetOnly: source == "search"}
}

type Record struct {
	ID               string            `json:"id"`
	State            string            `json:"state"`
	Published        int64             `json:"published"`
	Updated          string            `json:"updated"`
	Version          int64             `json:"version"`
	Summary          string            `json:"summary"`
	Severity         string            `json:"severity"`
	OfficialSeverity string            `json:"cve_severity,omitempty"`
	Affected         []string          `json:"affected"`
	Remediation      []string          `json:"remediation"`
	Evidence         []Evidence        `json:"evidence"`
	Pending          []string          `json:"pending"`
	Metrics          json.RawMessage   `json:"metrics,omitempty"`
	NVD              *NVDInfo          `json:"nvd,omitempty"`
	Fixes            map[string]string `json:"fixes,omitempty"`
}
type NVDInfo struct {
	Published      string          `json:"published,omitempty"`
	Source         string          `json:"source,omitempty"`
	Description    string          `json:"description,omitempty"`
	Modified       string          `json:"modified"`
	Metrics        json.RawMessage `json:"metrics,omitempty"`
	Weaknesses     json.RawMessage `json:"weaknesses,omitempty"`
	Configurations json.RawMessage `json:"configurations,omitempty"`
	Status         string          `json:"status"`
	Severity       string          `json:"severity"`
}
type localized struct{ Lang, Value string }
type container struct {
	Title                                    string
	Descriptions, Solutions, RejectedReasons []localized
	Affected                                 []struct {
		Vendor, Product string
		Versions        []struct{ Version, Status, LessThan, LessThanOrEqual string }
	}
	References []struct{ URL, Name string }
	Metrics    json.RawMessage
}

func english(a []localized) string {
	for _, d := range a {
		if strings.HasPrefix(d.Lang, "en") {
			return clean(d.Value, 4000)
		}
	}
	if len(a) > 0 {
		return clean(a[0].Value, 4000)
	}
	return ""
}
func severity(raw json.RawMessage) string {
	var x any
	if json.Unmarshal(raw, &x) != nil {
		return "unknown"
	}
	ranks := []string{"unknown", "Low", "Medium", "High", "Critical"}
	best := 0
	var read func(any)
	read = func(v any) {
		switch obj := v.(type) {
		case []any:
			for _, a := range obj {
				read(a)
			}
		case map[string]any:
			for k, a := range obj {
				if k == "baseSeverity" {
					for i, r := range ranks {
						if strings.EqualFold(fmt.Sprint(a), r) {
							best = max(best, i)
						}
					}
				} else {
					read(a)
				}
			}
		}
	}
	read(x)
	return ranks[best]
}

// Older CVE records and NVD sometimes omit the UTC suffix.
func sourceTime(value string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Parse("2006-01-02T15:04:05", value)
	}
	return t, nil
}

func parseRecord(id string, raw []byte) (Record, error) {
	var x struct {
		DataVersion string
		CVEMetadata struct{ CVEID, State, DatePublished, DateUpdated string }
		Containers  struct {
			CNA container
			ADP []container
		}
	}
	var r Record
	if json.Unmarshal(raw, &x) != nil || !ValidID(id) || x.CVEMetadata.CVEID != id || !strings.HasPrefix(x.DataVersion, "5.") {
		return r, errInvalid
	}
	m := x.CVEMetadata
	if m.State == "RESERVED" {
		return r, errReserved
	}
	if m.State != "PUBLISHED" && m.State != "REJECTED" {
		return r, errInvalid
	}
	updated, err := sourceTime(m.DateUpdated)
	if err != nil {
		return r, errInvalid
	}
	published, err := sourceTime(m.DatePublished)
	if err != nil && m.State == "PUBLISHED" {
		return r, errInvalid
	}
	c := x.Containers.CNA
	r = Record{ID: id, State: m.State, Updated: updated.UTC().Format(time.RFC3339Nano), Summary: english(c.Descriptions), Severity: severity(c.Metrics), Metrics: c.Metrics, Affected: []string{}, Remediation: []string{}, Pending: []string{}, Fixes: map[string]string{}}
	if err == nil {
		r.Published = published.Unix()
	}
	if r.State == "REJECTED" {
		r.Summary = english(c.RejectedReasons)
	} else {
		r.Pending = []string{"nvd", "search"}
	}
	if r.Summary == "" {
		r.Summary = clean(c.Title, 500)
	}
	if r.State == "PUBLISHED" && r.Summary == "" {
		return Record{}, errInvalid
	}
	r.Evidence = []Evidence{evidence("cve", id, "https://www.cve.org/CVERecord?id="+id, r.Summary, r.Updated)}
	if r.State == "REJECTED" {
		return r, nil
	}
	seen := map[string]bool{}
	for _, source := range append([]container{c}, x.Containers.ADP...) {
		if r.Severity == "unknown" {
			r.Severity = severity(source.Metrics)
		}
		for _, a := range source.Affected {
			name := clean(a.Vendor+" "+a.Product, 160)
			if name == "" {
				continue
			}
			var versions []string
			for _, v := range a.Versions {
				if v.Status != "affected" {
					continue
				}
				s := v.Version
				if v.LessThan != "" {
					s += " to <" + v.LessThan
				}
				if v.LessThanOrEqual != "" {
					s += " to <=" + v.LessThanOrEqual
				}
				versions = append(versions, s)
			}
			label := clean(name+" "+strings.Join(versions, ", "), 500)
			if !slices.Contains(r.Affected, label) && len(r.Affected) < 60 {
				r.Affected = append(r.Affected, label)
			}
		}
		for _, s := range source.Solutions {
			text := clean(s.Value, 1200)
			if text != "" && !slices.Contains(r.Remediation, text) && len(r.Remediation) < 10 {
				r.Remediation = append(r.Remediation, text)
			}
		}
		for _, ref := range source.References {
			if !safeURL(ref.URL) || seen[ref.URL] || len(r.Evidence) >= 20 {
				continue
			}
			seen[ref.URL] = true
			r.Evidence = append(r.Evidence, evidence("cve", ref.Name, ref.URL, "", r.Updated))
		}
	}
	// A version range or search excerpt cannot establish a fix.
	for _, a := range c.Affected {
		if len(a.Product) < 3 || strings.EqualFold(a.Product, "n/a") {
			continue
		}
		productMention := regexp.MustCompile(`(?i)(^|[^[:alnum:]])` + regexp.QuoteMeta(a.Product) + `([^[:alnum:]]|$)`)
		for _, s := range c.Solutions {
			if productMention.MatchString(s.Value) && fixedRelease.MatchString(s.Value) {
				r.Fixes[clean(a.Vendor+" "+a.Product, 160)] = clean(s.Value, 1200)
			}
		}
	}
	// Include bounded product and remediation context in the content-addressed
	// document so a fix-only change also refreshes the searchable chunk.
	excerpt := clean(r.Summary, 1400)
	if len(r.Affected) > 0 {
		excerpt += " Affected: " + clean(strings.Join(r.Affected, ", "), 500)
	}
	if len(r.Remediation) > 0 {
		excerpt += " Remediation: " + clean(strings.Join(r.Remediation, " "), 550)
	}
	r.Evidence[0] = evidence("cve", id, r.Evidence[0].URL, excerpt, r.Updated)
	r.OfficialSeverity = r.Severity
	return r, nil
}

var fixedRelease = regexp.MustCompile(`(?i)\b(?:fixed in|upgrade to|update to) (?:version )?v?[0-9]+\.[0-9]+`)

func Get(ctx context.Context, db bun.IDB, id string) (Record, error) {
	var data string
	var r Record
	if err := db.NewRaw("SELECT data FROM intel_cves WHERE id=?", id).Scan(ctx, &data); err != nil {
		return r, err
	}
	err := json.Unmarshal([]byte(data), &r)
	return r, err
}
func save(ctx context.Context, tx bun.Tx, r *Record, source, sourceVersion string, raw []byte, live bool) error {
	now := time.Now().Unix()
	prior := r.Version
	r.Version++
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	dt, err := time.Parse(time.RFC3339Nano, r.Updated)
	if err != nil {
		return errInvalid
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO intel_cves(id,state,published,updated,version,summary,severity,live,data)
 VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,published=excluded.published,updated=excluded.updated,
 version=excluded.version,summary=excluded.summary,severity=excluded.severity,data=excluded.data
 WHERE intel_cves.version=?`, r.ID, r.State, r.Published, dt.Unix(), r.Version, r.Summary, r.Severity, bit(live), string(b), prior)
	if err != nil {
		return err
	}
	if n, e := res.RowsAffected(); e != nil || n != 1 {
		return errors.New("catalog write conflict")
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO intel_revisions(cve,source,source_version,hash,observed,payload,aggregate_version) VALUES(?,?,?,?,?,?,?)`, r.ID, source, sourceVersion, digest(raw), now, string(raw), r.Version)
	if err != nil {
		return err
	}
	return enqueue(ctx, tx, "graph", fmt.Sprintf("graph:%s:%d", r.ID, r.Version), r.ID, now)
}
func bit(b bool) int {
	if b {
		return 1
	}
	return 0
}
func publish(ctx context.Context, tx bun.Tx, r Record, raw []byte, activation int64) error {
	old, err := Get(ctx, tx, r.ID)
	fresh := errors.Is(err, sql.ErrNoRows)
	if err != nil && !fresh {
		return err
	}
	live := r.Published >= activation && r.Published > 0
	if !fresh {
		prev, _ := time.Parse(time.RFC3339Nano, old.Updated)
		next, _ := time.Parse(time.RFC3339Nano, r.Updated)
		if next.Before(prev) {
			return nil
		}
		if next.Equal(prev) {
			var hash string
			if err := tx.NewRaw("SELECT hash FROM intel_revisions WHERE cve=? AND source='cve' AND source_version=? ORDER BY aggregate_version DESC LIMIT 1", r.ID, old.Updated).Scan(ctx, &hash); err != nil {
				return err
			}
			if hash != digest(raw) {
				return enqueue(ctx, tx, "fetch", "recheck:"+r.ID+":"+r.Updated, r.ID, time.Now().Unix()+60)
			}
			return nil
		}
		if old.State == "REJECTED" && r.State != "REJECTED" {
			return errInvalid
		}
		r.Version = old.Version
		if r.Published == 0 {
			r.Published = old.Published
		}
		var flag int
		if err := tx.NewRaw("SELECT live FROM intel_cves WHERE id=?", r.ID).Scan(ctx, &flag); err != nil {
			return err
		}
		live = flag == 1
	}
	if !fresh && r.State == "PUBLISHED" {
		// Preserve independent enrichment. A metadata edit must not lose NVD data
		// or spend another search request unless the advisory materially changed.
		r.NVD = old.NVD
		if r.NVD != nil {
			removeSource(&r, "nvd")
			if r.OfficialSeverity == "unknown" {
				r.Severity = r.NVD.Severity
			}
		}
		if searchFingerprint(old) == searchFingerprint(r) && !slices.Contains(old.Pending, "search") {
			removeSource(&r, "search")
		}
		for _, ev := range old.Evidence {
			if ev.Source == "nvd" || ev.Source == "search" {
				r.Evidence = append(r.Evidence, ev)
			}
		}
	}
	if err := save(ctx, tx, &r, "cve", r.Updated, raw, live); err != nil {
		return err
	}
	now := time.Now().Unix()
	event := func(kind, product string) error {
		if !live {
			return nil
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO intel_events(cve,kind,product,occurred) VALUES(?,?,?,?) ON CONFLICT DO NOTHING`, r.ID, kind, product, now)
		return err
	}
	if kind := Transition(old.State, r.State, live, false); kind == "withdrawn" {
		return event(kind, "")
	}
	if fresh {
		if kind := Transition("", r.State, live, false); kind != "" {
			if err := event(kind, ""); err != nil {
				return err
			}
		}
	} else {
		for product := range r.Fixes {
			if kind := Transition(old.State, r.State, live, old.Fixes[product] == ""); kind == "fix" {
				if err := event(kind, product); err != nil {
					return err
				}
			}
		}
	}
	for _, stage := range r.Pending {
		key := stage + ":" + r.ID + ":" + r.Updated
		if stage == "search" {
			if !fresh && searchFingerprint(old) == searchFingerprint(r) {
				continue
			}
			key = searchFingerprint(r) + r.Updated
		}
		if err := enqueue(ctx, tx, stage, key, r.ID, now); err != nil {
			return err
		}
	}
	return nil
}
